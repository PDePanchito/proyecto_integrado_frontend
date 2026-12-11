import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import ItemSearchRoute from "./item-search-route";
import { balanceFixture, itemFixture, warehouseFixture, warehouseItemFixture } from "./item.fixtures";

const session = (role: string) => ({
  user: { id: 1, role, displayName: "Persona ficticia" },
  idleExpiresAt: new Date(Date.now() + 1_800_000).toISOString(),
  expiresAt: new Date(Date.now() + 28_800_000).toISOString(),
});

function openSearch(role = "warehouse") {
  const router = createMemoryRouter([
    {
      path: "/",
      element: <Outlet context={session(role)} />,
      children: [
        { path: "search", Component: ItemSearchRoute },
        { path: "items/:itemId?/:action?", element: <p>Detalle artículo</p> },
      ],
    },
  ], { initialEntries: ["/search"] });
  render(<RouterProvider router={router} />);
  return router;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("falls back to manual entry when camera permission is denied or unavailable", async () => {
  const getUserMedia = vi.fn().mockRejectedValueOnce(new DOMException("Permission denied", "NotAllowedError"));
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });

  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [warehouseFixture], total: 1, limit: 100, offset: 0 }))
    .mockResolvedValueOnce(Response.json({ items: [{ ...balanceFixture, quantity: "7.000" }], total: 1, limit: 1, offset: 0 }))
    .mockResolvedValueOnce(Response.json(warehouseItemFixture));
  vi.stubGlobal("fetch", fetcher);

  openSearch("warehouse");

  await screen.findByText(/Bodega Central Demo Chillán/);
  await userEvent.click(screen.getByRole("button", { name: "Activar cámara" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/Permiso de cámara denegado/);

  await userEvent.type(screen.getByRole("textbox", { name: /Código del artículo/ }), " art-001 ");
  await userEvent.click(screen.getByRole("button", { name: "Buscar artículo" }));

  expect(await screen.findByText("7.000 UN")).toBeVisible();
  expect(screen.getByText("Bajo")).toBeVisible();
  expect(screen.queryByText(/Precio de lista/)).toBeNull();
  expect(screen.queryByRole("link", { name: "Editar artículo" })).toBeNull();

  // Verify exact itemCode balance endpoint + GET /api/items/:id, and zero mutations.
  expect(fetcher.mock.calls[1][0].pathname).toBe("/api/inventory/balances");
  expect(fetcher.mock.calls[1][0].search).toBe("?warehouseId=7&itemCode=ART-001&limit=1&offset=0");
  expect(fetcher.mock.calls[2][0].pathname).toBe("/api/items/101");
  expect(fetcher.mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
});

it("handles unavailable navigator.mediaDevices cleanly", async () => {
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: undefined });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ items: [warehouseFixture], total: 1, limit: 100, offset: 0 })));

  openSearch("management");

  await screen.findByText(/Bodega Central Demo Chillán/);
  await userEvent.click(screen.getByRole("button", { name: "Activar cámara" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/cámara no está disponible/);
});

it("scans a real QR via camera, updates alert on refresh after D4 outflow, and never creates mutations", async () => {
  const stopTrack = vi.fn();
  const stream = { getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream;
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: vi.fn().mockResolvedValue(stream) },
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  Object.defineProperty(HTMLVideoElement.prototype, "readyState", { configurable: true, value: 4 });
  Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { configurable: true, value: 320 });
  Object.defineProperty(HTMLVideoElement.prototype, "videoHeight", { configurable: true, value: 240 });

  class FakeBarcodeDetector {
    async detect() {
      return [{ rawValue: "ART-002" }];
    }
  }
  vi.stubGlobal("BarcodeDetector", FakeBarcodeDetector);

  const item2 = {
    ...itemFixture,
    id: 102,
    itemCode: "ART-002",
    name: "Filtro secador 3/8 pulgada",
    minimumStock: "5.000",
    criticalStock: "2.000",
  };
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [warehouseFixture], total: 1, limit: 100, offset: 0 }))
    // First scan: stock 6.000 -> Normal
    .mockResolvedValueOnce(Response.json({ items: [{ ...balanceFixture, itemId: 102, itemCode: "ART-002", quantity: "6.000" }], total: 1, limit: 1, offset: 0 }))
    .mockResolvedValueOnce(Response.json(item2))
    // After M14 outflow: stock 4.000 -> Bajo
    .mockResolvedValueOnce(Response.json({ items: [{ ...balanceFixture, itemId: 102, itemCode: "ART-002", quantity: "4.000" }], total: 1, limit: 1, offset: 0 }))
    .mockResolvedValueOnce(Response.json(item2))
    // After M15 outflow: stock 1.000 -> Crítico
    .mockResolvedValueOnce(Response.json({ items: [{ ...balanceFixture, itemId: 102, itemCode: "ART-002", quantity: "1.000" }], total: 1, limit: 1, offset: 0 }))
    .mockResolvedValueOnce(Response.json(item2));
  vi.stubGlobal("fetch", fetcher);

  openSearch("management");
  await screen.findByText(/Bodega Central Demo Chillán/);

  await userEvent.click(screen.getByRole("button", { name: "Activar cámara" }));

  expect(await screen.findByText("6.000 UN")).toBeVisible();
  expect(screen.getByText("Normal")).toBeVisible();
  expect(screen.getByText("85000.00 CLP")).toBeVisible();
  expect(screen.getByRole("link", { name: "Editar artículo" })).toHaveAttribute("href", "/items/102/edit");
  expect(stopTrack).toHaveBeenCalled();

  await userEvent.click(screen.getByRole("button", { name: "Actualizar consulta" }));
  expect(await screen.findByText("4.000 UN")).toBeVisible();
  expect(screen.getByText("Bajo")).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Actualizar consulta" }));
  expect(await screen.findByText("1.000 UN")).toBeVisible();
  expect(screen.getByText("Crítico")).toBeVisible();

  expect(fetcher.mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
});

it("shows clear message on unknown code ART-999 and rejects API errors without falling back to zero stock", async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [warehouseFixture], total: 1, limit: 100, offset: 0 }))
    .mockResolvedValueOnce(Response.json({ code: "NOT_FOUND" }, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ code: "INTERNAL_ERROR" }, { status: 500 }))
    .mockResolvedValueOnce(Response.json({ items: [{ ...balanceFixture, quantity: "23.000" }], total: 1, limit: 1, offset: 0 }))
    .mockResolvedValueOnce(Response.json(warehouseItemFixture));
  vi.stubGlobal("fetch", fetcher);

  openSearch("warehouse");
  await screen.findByText(/Bodega Central Demo Chillán/);

  const input = screen.getByRole("textbox", { name: /Código del artículo/ });
  await userEvent.type(input, "ART-999");
  await userEvent.click(screen.getByRole("button", { name: "Buscar artículo" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(/No encontramos ningún artículo con el código ART-999/);
  expect(screen.queryByText("0.000 UN")).toBeNull();
  expect(screen.queryByText("Crítico / sin stock")).toBeNull();

  await userEvent.clear(input);
  await userEvent.type(input, "ART-001");
  await userEvent.click(screen.getByRole("button", { name: "Buscar artículo" }));

  await screen.findByText(/El servidor no pudo completar la solicitud/);
  expect(screen.queryByText("0.000 UN")).toBeNull();
  expect(screen.queryByText("Crítico")).toBeNull();

  await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByText("23.000 UN")).toBeVisible();
  expect(screen.getByText("Normal")).toBeVisible();
});

it("discards out-of-order lookup responses and clears result when switching warehouses", async () => {
  let releaseFirst!: (res: Response) => void;
  const lateFirst = new Promise<Response>(resolve => { releaseFirst = resolve; });
  const secondWarehouse = { id: 8, name: "Bodega Norte Demo" };

  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [warehouseFixture, secondWarehouse], total: 2, limit: 100, offset: 0 }))
    .mockReturnValueOnce(lateFirst)
    .mockResolvedValueOnce(Response.json({ items: [{ ...balanceFixture, itemId: 102, itemCode: "ART-002", warehouseId: 8, quantity: "3.000" }], total: 1, limit: 1, offset: 0 }))
    .mockResolvedValueOnce(Response.json({ ...warehouseItemFixture, id: 102, itemCode: "ART-002", name: "Filtro Norte" }));
  vi.stubGlobal("fetch", fetcher);

  openSearch("warehouse");
  const select = await screen.findByLabelText("Bodega para consultar existencias");
  await userEvent.selectOptions(select, "7");

  const input = screen.getByRole("textbox", { name: /Código del artículo/ });
  await userEvent.type(input, "ART-001");
  await userEvent.click(screen.getByRole("button", { name: "Buscar artículo" }));

  // Switch warehouse while ART-001 request is still pending.
  await userEvent.selectOptions(select, "8");
  expect(screen.queryByText("ART-001")).toBeNull();

  await userEvent.clear(input);
  await userEvent.type(input, "ART-002");
  await userEvent.click(screen.getByRole("button", { name: "Buscar artículo" }));

  expect(await screen.findByText("3.000 UN")).toBeVisible();

  await act(async () => {
    releaseFirst(Response.json({ items: [balanceFixture], total: 1, limit: 1, offset: 0 }));
  });
  await waitFor(() => expect(screen.queryByText(/Gas refrigerante/)).toBeNull());
});

it.each(["finance", "supervisor", "technician", "reader"])("denies %s access to /search before fetching", role => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  openSearch(role);
  expect(screen.getByRole("alert")).toHaveTextContent(/no tiene permiso para consultar la búsqueda por QR/);
  expect(fetcher).not.toHaveBeenCalled();
});

it("stops tracks and does not start scanning when camera permission resolves after leaving /search", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let resolveMedia!: (stream: MediaStream) => void;
  const pendingMedia = new Promise<MediaStream>(resolve => { resolveMedia = resolve; });
  const getUserMedia = vi.fn().mockReturnValueOnce(pendingMedia);
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });

  const stopTrack = vi.fn();
  const detect = vi.fn().mockResolvedValue([{ rawValue: "ART-002" }]);
  class FakeBarcodeDetector {
    detect = detect;
  }
  vi.stubGlobal("BarcodeDetector", FakeBarcodeDetector);

  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [warehouseFixture], total: 1, limit: 100, offset: 0 }));
  vi.stubGlobal("fetch", fetcher);

  const router = openSearch("warehouse");
  await screen.findByText(/Bodega Central Demo Chillán/);

  await userEvent.click(screen.getByRole("button", { name: "Activar cámara" }));
  expect(getUserMedia).toHaveBeenCalledTimes(1);

  await act(() => router.navigate("/items/101"));
  expect(screen.getByText("Detalle artículo")).toBeVisible();

  await act(async () => {
    resolveMedia({ getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream);
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(600);
  });

  expect(stopTrack).toHaveBeenCalledTimes(1);
  expect(detect).not.toHaveBeenCalled();
  expect(fetcher).toHaveBeenCalledTimes(1);
  vi.useRealTimers();
});

it("cancels active camera scan on warehouse change so it neither queries the previous warehouse nor replaces a new search", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const stopTrack = vi.fn();
  const stream = { getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream;
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: vi.fn().mockResolvedValue(stream) },
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  Object.defineProperty(HTMLVideoElement.prototype, "readyState", { configurable: true, value: 4 });
  Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { configurable: true, value: 320 });
  Object.defineProperty(HTMLVideoElement.prototype, "videoHeight", { configurable: true, value: 240 });

  let resolveDetection!: (codes: Array<{ rawValue?: string }>) => void;
  const detect = vi.fn().mockReturnValueOnce(new Promise<Array<{ rawValue?: string }>>(resolve => {
    resolveDetection = resolve;
  }));
  class FakeBarcodeDetector {
    detect = detect;
  }
  vi.stubGlobal("BarcodeDetector", FakeBarcodeDetector);

  const secondWarehouse = { id: 8, name: "Bodega Norte Demo" };
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), window.location.origin);
    if (url.pathname === "/api/inventory/lookups") {
      return Response.json({ items: [warehouseFixture, secondWarehouse], total: 2, limit: 100, offset: 0 });
    }
    if (url.pathname === "/api/inventory/balances" && url.searchParams.get("warehouseId") === "8") {
      return Response.json({
        items: [{ ...balanceFixture, itemId: 102, itemCode: "ART-002", warehouseId: 8, quantity: "14.000" }],
        total: 1,
        limit: 1,
        offset: 0,
      });
    }
    if (url.pathname === "/api/items/102") {
      return Response.json({ ...warehouseItemFixture, id: 102, itemCode: "ART-002", name: "Filtro Norte" });
    }
    throw new Error(`Unexpected fetch: ${url.pathname}${url.search}`);
  });
  vi.stubGlobal("fetch", fetcher);

  openSearch("warehouse");
  const select = await screen.findByLabelText("Bodega para consultar existencias");
  await userEvent.selectOptions(select, "7");

  await userEvent.click(screen.getByRole("button", { name: "Activar cámara" }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
  expect(detect).toHaveBeenCalledTimes(1);

  await userEvent.selectOptions(select, "8");
  expect(stopTrack).toHaveBeenCalledTimes(1);

  await userEvent.type(screen.getByRole("textbox", { name: /Código del artículo/ }), "ART-002");
  await userEvent.click(screen.getByRole("button", { name: "Buscar artículo" }));

  expect(await screen.findByText("14.000 UN")).toBeVisible();
  expect(screen.getByText(/ART-002 · Filtro Norte/)).toBeVisible();

  await act(async () => {
    resolveDetection([{ rawValue: "ART-001" }]);
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(500);
  });

  expect(screen.getByText("14.000 UN")).toBeVisible();
  expect(screen.getByText(/ART-002 · Filtro Norte/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Activar cámara" })).toBeVisible();
  expect(fetcher.mock.calls.some(([input]) => String(input).includes("warehouseId=7"))).toBe(false);
  vi.useRealTimers();
});
