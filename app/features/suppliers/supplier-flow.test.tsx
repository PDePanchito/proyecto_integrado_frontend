import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, type LoaderFunction, Outlet, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { shouldRevalidate as shouldRevalidateRoot } from "../../root";
import { SessionBoundary } from "../auth/session-boundary";
import SupplierRoute from "./supplier-route";
import { supplierFixture as supplier, supplierWithoutBankFixture as readOnly } from "./supplier.fixtures";

const session = (role: string) => ({ user: { id: 1, role, displayName: "Persona ficticia" },
  idleExpiresAt: new Date(Date.now() + 1800000).toISOString(), expiresAt: new Date(Date.now() + 28800000).toISOString() });
function open(path: string, role = "finance", withBoundary = false, rootLoader?: LoaderFunction) {
  const router = createMemoryRouter([{ path: "/", element: withBoundary ? <SessionBoundary /> : <Outlet context={session(role)} />,
    loader: rootLoader, shouldRevalidate: rootLoader && shouldRevalidateRoot, HydrateFallback: () => null,
    children: [{ path: "suppliers/:supplierId?/:action?", Component: SupplierRoute }] }], { initialEntries: [path] });
  render(<RouterProvider router={router} />); return router;
}
const body = (fetcher: ReturnType<typeof vi.fn>, method: string) => JSON.parse(fetcher.mock.calls.find(call => call[1]?.method === method)![1].body);
// Answers session checks with one active Finance session and every supplier request with `reply`.
function serve(reply: (method: string, path: string) => Response | Promise<Response>) {
  const active = session("finance");
  const fetcher = vi.fn((url: URL, init?: RequestInit) => {
    const { pathname, search } = new URL(url);
    return pathname.startsWith("/api/auth/session") ? Promise.resolve(Response.json(active))
      : Promise.resolve(reply(init?.method ?? "GET", pathname + search));
  });
  vi.stubGlobal("fetch", fetcher); return fetcher;
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); localStorage.clear(); });

it("lets Finance create a supplier with a bank account and shows the saved ficha", async () => {
  const user = userEvent.setup();
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(supplier, { status: 201 })).mockResolvedValue(Response.json(supplier));
  vi.stubGlobal("fetch", fetcher); const router = open("/suppliers/new");
  await user.type(screen.getByRole("textbox", { name: "Código del proveedor" }), "prv-01");
  await user.type(screen.getByRole("textbox", { name: "RUT" }), "66.666.666-6");
  await user.type(screen.getByRole("textbox", { name: "Razón social" }), supplier.legalName);
  await user.type(screen.getByRole("textbox", { name: "Giro comercial" }), supplier.businessLine);
  await user.type(screen.getByRole("textbox", { name: "Plazo de pago (días)" }), "30");
  await user.type(screen.getByRole("textbox", { name: "Nombre del contacto" }), supplier.contact.name);
  await user.type(screen.getByRole("textbox", { name: "Correo electrónico" }), supplier.contact.email!);
  await user.type(screen.getByRole("textbox", { name: "Teléfono" }), "+56 9 0000 0001");
  await user.click(screen.getByRole("button", { name: "Agregar cuenta bancaria" }));
  await user.type(screen.getByRole("textbox", { name: "Banco" }), "Banco Demo");
  await user.click(screen.getByRole("button", { name: /Tipo de cuenta/ }));
  await user.click(await screen.findByRole("option", { name: "Cuenta corriente" }));
  await user.type(screen.getByRole("textbox", { name: "Número de cuenta" }), "demo-0000-0001");
  await user.click(screen.getByRole("button", { name: "Guardar proveedor" }));
  await screen.findByRole("heading", { name: "Ficha del proveedor" });
  expect(router.state.location.pathname).toBe("/suppliers/21");
  expect(body(fetcher, "POST")).toEqual({ supplierCode: "PRV-01", rut: "66666666-6", legalName: supplier.legalName, businessLine: supplier.businessLine,
    contact: supplier.contact, paymentDays: 30, paymentTerms: null, bankAccount: supplier.bankAccount });
  expect(await screen.findByText("DEMO-0000-0001")).toBeVisible(); expect(screen.getByText("Cuenta corriente")).toBeVisible();
});
it("keeps the draft and shows duplicate RUT and code errors beside their fields", async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ code: "VALIDATION_FAILED", details: [
    { field: "rut", code: "DUPLICATE" }, { field: "supplierCode", code: "DUPLICATE" }] }, { status: 400 }));
  vi.stubGlobal("fetch", fetcher); open("/suppliers/new");
  const fill: [string, string][] = [["Código del proveedor", "PRV-01"], ["RUT", "66666666-6"], ["Razón social", "Otro nombre"],
    ["Giro comercial", "Giro"], ["Plazo de pago (días)", "0"], ["Nombre del contacto", "Contacto"], ["Teléfono", "+56900000001"]];
  for (const [label, value] of fill) await userEvent.type(screen.getByRole("textbox", { name: label }), value);
  await userEvent.click(screen.getByRole("button", { name: "Guardar proveedor" }));
  const code = screen.getByRole("textbox", { name: "Código del proveedor" });
  expect(await screen.findByText("Este código ya está asignado a otro proveedor.")).toBeVisible();
  expect(screen.getByText(/Este RUT ya está registrado como proveedor/)).toBeVisible();
  expect(code).toHaveValue("PRV-01"); expect(code).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByRole("textbox", { name: "Razón social" })).toHaveValue("Otro nombre");
  expect(body(fetcher, "POST")).toMatchObject({ bankAccount: null, paymentDays: 0, contact: { email: null } });
});
it("shows the neutral duplicate RUT message when editing an existing supplier", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(supplier))
    .mockResolvedValue(Response.json({ code: "VALIDATION_FAILED", details: [{ field: "rut", code: "DUPLICATE" }] }, { status: 400 }));
  vi.stubGlobal("fetch", fetcher); open("/suppliers/21/edit");
  await userEvent.click(await screen.findByRole("button", { name: "Guardar proveedor" }));
  expect(await screen.findByText("Este RUT pertenece a otro registro. Revisa el RUT antes de guardar.")).toBeVisible();
  expect(screen.queryByText(/ya está registrado como proveedor/)).toBeNull();
  expect(fetcher.mock.calls[1][1].method).toBe("PATCH");
});
it("validates before sending and focuses the first invalid field", async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json(supplier)); vi.stubGlobal("fetch", fetcher); open("/suppliers/21/edit");
  const days = await screen.findByRole("textbox", { name: "Plazo de pago (días)" });
  await userEvent.clear(days); await userEvent.type(days, "400");
  await userEvent.click(screen.getByRole("button", { name: "Guardar proveedor" }));
  expect(days).toHaveFocus(); expect(screen.getByText("Ingresa un número entero de días entre 0 y 365.")).toBeVisible();
  expect(screen.queryByRole("textbox", { name: "Código del proveedor" })).toBeNull(); expect(screen.getByText("PRV-01")).toBeVisible();
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it("edits the same supplier, removes the account and returns to the updated ficha", async () => {
  const saved = { ...supplier, bankAccount: null, paymentDays: 45, version: 2 };
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(supplier)).mockImplementation(() => Promise.resolve(Response.json(saved)));
  vi.stubGlobal("fetch", fetcher); const router = open("/suppliers/21/edit");
  const days = await screen.findByRole("textbox", { name: "Plazo de pago (días)" });
  await userEvent.clear(days); await userEvent.type(days, "45");
  await userEvent.click(screen.getByRole("button", { name: "Quitar cuenta bancaria" }));
  await userEvent.click(screen.getByRole("button", { name: "Guardar proveedor" }));
  expect(await screen.findByText("Sin cuenta bancaria registrada.")).toBeVisible();
  expect(router.state.location.pathname).toBe("/suppliers/21"); expect(screen.getByText("45 días")).toBeVisible();
  expect(fetcher.mock.calls[1][0].href).toMatch(/\/api\/suppliers\/21$/);
  expect(body(fetcher, "PATCH")).toMatchObject({ version: 1, paymentDays: 45, bankAccount: null });
});
it("blocks a second save after a version conflict and links to the current ficha", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(supplier)).mockResolvedValueOnce(Response.json({ code: "VERSION_CONFLICT" }, { status: 409 }));
  vi.stubGlobal("fetch", fetcher); open("/suppliers/21/edit");
  await userEvent.click(await screen.findByRole("button", { name: "Guardar proveedor" }));
  expect(await screen.findByRole("link", { name: /Abrir versión actual/ })).toHaveAttribute("href", "/suppliers/21");
  expect(screen.getByRole("button", { name: "Guardar proveedor" })).toBeDisabled(); expect(fetcher).toHaveBeenCalledTimes(2);
});
it("lets Management edit only the contact and never shows bank data", async () => {
  const fetcher = vi.fn().mockImplementation(() => Promise.resolve(Response.json(readOnly)));
  vi.stubGlobal("fetch", fetcher); const router = open("/suppliers/21", "management");
  await screen.findByText(supplier.legalName);
  expect(screen.queryByRole("heading", { name: "Datos bancarios" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Desactivar proveedor" })).toBeNull();
  await userEvent.click(screen.getByRole("link", { name: "Editar contacto" }));
  const phone = await screen.findByRole("textbox", { name: "Teléfono" });
  expect(screen.queryByRole("textbox", { name: "RUT" })).toBeNull(); expect(screen.queryByText(/Datos bancarios/)).toBeNull();
  await userEvent.clear(phone);
  await userEvent.click(screen.getByRole("button", { name: "Guardar proveedor" }));
  await screen.findByRole("heading", { name: "Ficha del proveedor" });
  expect(body(fetcher, "PATCH")).toEqual({ version: 1, contact: { ...supplier.contact, phone: null } });
  await act(() => router.navigate("/suppliers/new")); expect(screen.getByRole("alert")).toHaveTextContent(/no tiene permiso para crear/);
});
it("lets Warehouse read suppliers without editing or creating", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ items: [{ ...readOnly, isActive: false }], total: 1, limit: 20, offset: 0 }))
    .mockResolvedValue(Response.json(readOnly));
  vi.stubGlobal("fetch", fetcher); const router = open("/suppliers", "warehouse");
  const row = (await screen.findByRole("link", { name: supplier.legalName })).closest("tr")!;
  expect(within(row).getByText("Inactivo")).toBeVisible(); expect(within(row).getByText("30 días")).toBeVisible();
  expect(screen.queryByRole("link", { name: "Nuevo proveedor" })).toBeNull();
  await userEvent.click(screen.getByRole("link", { name: supplier.legalName }));
  await screen.findByText(supplier.contact.name);
  expect(screen.queryByRole("link", { name: /Editar/ })).toBeNull(); expect(screen.queryByText("Datos bancarios")).toBeNull();
  for (const path of ["/suppliers/new", "/suppliers/21/edit"]) {
    await act(() => router.navigate(path)); expect(screen.getByRole("alert")).toHaveTextContent(/no tiene permiso/);
  }
  expect(fetcher).toHaveBeenCalledTimes(2);
});
it.each(["supervisor", "technician", "reader"])("denies %s every supplier route before fetching", async role => {
  const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher); const router = open("/suppliers", role);
  for (const path of ["/suppliers", "/suppliers/new", "/suppliers/21", "/suppliers/21/edit"]) {
    await act(() => router.navigate(path)); expect(screen.getByRole("alert")).toHaveTextContent(/no tiene permiso/);
  }
  expect(fetcher).not.toHaveBeenCalled();
});
it.each(["/suppliers/0", "/suppliers/021", "/suppliers/2147483648", "/suppliers/new/edit", "/suppliers/21/delete", "/suppliers?page=0", "/suppliers?page=1&page=2",
  "/suppliers?isActive=maybe", "/suppliers?isActive=true&isActive=false", "/suppliers?q=a&q=b", `/suppliers?q=${"a".repeat(101)}`, "/suppliers?q=a%00b"])(
  "rejects invalid path or pagination %s before transport", path => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher); open(path);
    expect(screen.getByRole("alert")).toHaveTextContent(/no es válida/); expect(fetcher).not.toHaveBeenCalled();
  },
);
it("deactivates only after confirmation and can reactivate", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(supplier))
    .mockResolvedValueOnce(Response.json({ ...supplier, isActive: false, version: 2 }))
    .mockResolvedValueOnce(Response.json({ ...supplier, isActive: true, version: 3 }));
  vi.stubGlobal("fetch", fetcher); open("/suppliers/21");
  await userEvent.click(await screen.findByRole("button", { name: "Desactivar proveedor" }));
  await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancelar" }));
  expect(fetcher).toHaveBeenCalledTimes(1);
  await userEvent.click(screen.getByRole("button", { name: "Desactivar proveedor" }));
  await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Sí, desactivar proveedor" }));
  expect(await screen.findByText("Inactivo")).toBeVisible();
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ isActive: false, version: 1 });
  await userEvent.click(screen.getByRole("button", { name: "Reactivar proveedor" }));
  expect(await screen.findByText("Activo")).toBeVisible();
  expect(JSON.parse(fetcher.mock.calls[2][1].body)).toEqual({ isActive: true, version: 2 });
});
it("keeps the ficha and asks to reread it when deactivation fails", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(supplier)).mockResolvedValueOnce(Response.json({ code: "VERSION_CONFLICT" }, { status: 409 }));
  vi.stubGlobal("fetch", fetcher); open("/suppliers/21");
  await userEvent.click(await screen.findByRole("button", { name: "Desactivar proveedor" }));
  await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Sí, desactivar proveedor" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/cambió mientras lo editabas/);
  expect(screen.queryByRole("button", { name: "Desactivar proveedor" })).toBeNull();
  expect(screen.getByRole("link", { name: "Consultar ficha actual" })).toHaveAttribute("href", "/suppliers/21");
});
const unauthorized = {
  complete: () => Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }),
  // Headers arrive but the body never ends: only the shared deadline can settle the request.
  stalled: () => new Response(new ReadableStream(), { status: 401 }),
};
it.each(["complete", "stalled"] as const)("ends the session when the ficha read gets a %s 401", async kind => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const fetcher = serve(() => unauthorized[kind]());
  open("/suppliers/21", "finance", true);
  await waitFor(() => expect(fetcher.mock.calls.some(([url]) => new URL(url).pathname === "/api/suppliers/21")).toBe(true));
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
  expect(screen.queryByText(supplier.legalName)).toBeNull();
});
it.each([
  ["complete", "save"], ["stalled", "save"], ["complete", "status change"], ["stalled", "status change"],
] as const)("removes the visible ficha and bank data when a %s 401 answers the %s", async (kind, operation) => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const fetcher = serve(method => method === "PATCH" ? unauthorized[kind]() : Response.json(supplier));
  open(operation === "save" ? "/suppliers/21/edit" : "/suppliers/21", "finance", true);
  if (operation === "save") {
    expect(await screen.findByDisplayValue("DEMO-0000-0001")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Guardar proveedor" }));
  } else {
    expect(await screen.findByText("DEMO-0000-0001")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Desactivar proveedor" }));
    await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Sí, desactivar proveedor" }));
  }
  await waitFor(() => expect(fetcher.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(true));
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
  expect(screen.queryByText("DEMO-0000-0001")).toBeNull(); expect(screen.queryByDisplayValue("DEMO-0000-0001")).toBeNull();
  expect(screen.queryByText(supplier.legalName)).toBeNull(); expect(screen.queryByDisplayValue(supplier.legalName)).toBeNull();
});
const listOf = (items: unknown[], total = items.length, offset = 0) => Response.json({ items, total, limit: 20, offset });
const otherSupplier = { ...supplier, id: 22, supplierCode: "PRV-02", rut: "77777777-7", legalName: "Climatización Norte Demo SpA" };
function deferred() {
  let resolve!: (response: Response) => void;
  return { promise: new Promise<Response>(done => { resolve = done; }), resolve };
}
const supplierCalls = (fetcher: ReturnType<typeof vi.fn>) => fetcher.mock.calls.filter(([url]) => new URL(url).pathname.startsWith("/api/suppliers"));
it.each([
  ["/suppliers", "fetch", "Cargando proveedores…"], ["/suppliers", "response body", "Cargando proveedores…"],
  ["/suppliers/21", "fetch", "Cargando la ficha del proveedor…"], ["/suppliers/21", "response body", "Cargando la ficha del proveedor…"],
] as const)("announces a slow %s read (%s) at 4 s, times out at 15 s and recovers with Reintentar", async (path, phase, loading) => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const cancel = vi.fn();
  const fetcher = vi.fn()
    .mockReturnValueOnce(phase === "fetch" ? new Promise<Response>(() => {}) : Promise.resolve(new Response(new ReadableStream({ cancel }))))
    .mockImplementation(() => Promise.resolve(path === "/suppliers" ? listOf([supplier]) : Response.json(supplier)));
  vi.stubGlobal("fetch", fetcher); open(path);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(screen.getByRole("status")).toHaveTextContent(loading);
  await act(async () => { await vi.advanceTimersByTimeAsync(3_999); });
  expect(screen.getByRole("status")).toHaveTextContent(loading);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.getByRole("status")).toHaveTextContent("Omega está tardando en responder…");
  await act(async () => { await vi.advanceTimersByTimeAsync(10_999); });
  expect(screen.queryByRole("alert")).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.getByRole("alert")).toHaveTextContent("Omega tardó demasiado en responder. Vuelve a intentarlo.");
  expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
  expect(cancel).toHaveBeenCalledTimes(Number(phase === "response body"));
  await act(async () => { screen.getByRole("button", { name: "Reintentar" }).click(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(screen.getAllByText(supplier.legalName)[0]).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull(); expect(fetcher).toHaveBeenCalledTimes(2);
});
it("explains a lost connection on read without suggesting a repeated change", async () => {
  const fetcher = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockImplementation(() => Promise.resolve(listOf([supplier])));
  vi.stubGlobal("fetch", fetcher); open("/suppliers");
  expect(await screen.findByRole("alert")).toHaveTextContent("No pudimos conectar con Omega. Revisa tu conexión y vuelve a intentarlo.");
  await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByRole("link", { name: supplier.legalName })).toBeVisible();
});
it("aborts a page read when the page changes and never shows its late response", async () => {
  const first = deferred();
  const fetcher = serve((_, path) => path.includes("offset=0") ? first.promise : listOf([otherSupplier], 25, 20));
  const router = open("/suppliers");
  await waitFor(() => expect(supplierCalls(fetcher)).toHaveLength(1));
  await act(() => router.navigate("/suppliers?page=2"));
  expect(await screen.findByRole("link", { name: otherSupplier.legalName })).toBeVisible();
  expect(supplierCalls(fetcher)[0][1].signal.aborted).toBe(true);
  await act(async () => { first.resolve(listOf([supplier], 25)); });
  expect(screen.queryByText(supplier.legalName)).toBeNull();
  expect(screen.getByText("Página 2 · 25 proveedores")).toBeVisible();
});
it("replaces an in-flight list with the refreshed one and ignores the older answer", async () => {
  const first = deferred();
  const fetcher = vi.fn().mockReturnValueOnce(first.promise).mockImplementation(() => Promise.resolve(listOf([otherSupplier])));
  vi.stubGlobal("fetch", fetcher); open("/suppliers");
  await userEvent.click(screen.getByRole("button", { name: "Actualizar listado" }));
  expect(await screen.findByRole("link", { name: otherSupplier.legalName })).toBeVisible();
  expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => { first.resolve(listOf([supplier])); });
  expect(screen.queryByText(supplier.legalName)).toBeNull(); expect(fetcher).toHaveBeenCalledTimes(2);
});
it("discards a late ficha after returning to the list", async () => {
  const ficha = deferred();
  const fetcher = serve((_, path) => path === "/api/suppliers/21" ? ficha.promise : listOf([otherSupplier]));
  open("/suppliers/21");
  await waitFor(() => expect(supplierCalls(fetcher)).toHaveLength(1));
  await userEvent.click(screen.getByRole("link", { name: "Volver a proveedores" }));
  expect(await screen.findByRole("link", { name: otherSupplier.legalName })).toBeVisible();
  await act(async () => { ficha.resolve(Response.json(supplier)); });
  expect(screen.queryByText(supplier.legalName)).toBeNull();
  expect(screen.getByRole("heading", { name: "Proveedores", level: 1 })).toBeVisible();
});
it("keeps an edit draft through offline session suspension without rereading the ficha", async () => {
  const fetcher = serve(() => Response.json(supplier));
  open("/suppliers/21/edit", "finance", true);
  const name = await screen.findByRole("textbox", { name: "Razón social" });
  await userEvent.clear(name); await userEvent.type(name, "Borrador sin conexión");
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  await act(async () => { window.dispatchEvent(new Event("offline")); });
  expect(screen.queryByRole("button", { name: "Guardar proveedor" })).toBeNull();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  await act(async () => { window.dispatchEvent(new Event("online")); });
  expect(await screen.findByRole("textbox", { name: "Razón social" })).toHaveValue("Borrador sin conexión");
  expect(supplierCalls(fetcher)).toHaveLength(1);
});
it("rereads the ficha after an offline session suspension", async () => {
  const fetcher = serve(() => Response.json(supplier));
  open("/suppliers/21", "finance", true);
  expect(await screen.findByText(supplier.contact.name)).toBeVisible();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  await act(async () => { window.dispatchEvent(new Event("offline")); });
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  await act(async () => { window.dispatchEvent(new Event("online")); });
  expect(await screen.findByText(supplier.contact.name)).toBeVisible();
  expect(supplierCalls(fetcher)).toHaveLength(2);
});
const sidebarLink = (name: string) => within(screen.getByRole("navigation", { name: /^Navegación de / })).getByRole("link", { name });
it.each(["finance", "management", "warehouse"])("keeps the current read when %s reselects Proveedores in the menu", async role => {
  const rootLoader = vi.fn<LoaderFunction>().mockResolvedValue(null);
  const fetcher = vi.fn().mockImplementation(() => Promise.resolve(listOf([readOnly])));
  vi.stubGlobal("fetch", fetcher); const router = open("/suppliers", role, false, rootLoader);
  await screen.findByRole("link", { name: supplier.legalName });
  const location = router.state.location;
  await userEvent.click(sidebarLink("Proveedores"));
  expect(router.state.location).toBe(location); expect(router.state.navigation.state).toBe("idle");
  expect(rootLoader).toHaveBeenCalledOnce(); expect(fetcher).toHaveBeenCalledOnce();
});
it("returns to page one from the menu without rerunning the root loader", async () => {
  const rootLoader = vi.fn<LoaderFunction>().mockResolvedValue(null);
  const fetcher = serve((_, path) => path.includes("offset=20") ? listOf([otherSupplier], 25, 20) : listOf([supplier], 25));
  const router = open("/suppliers?page=2", "finance", false, rootLoader);
  await screen.findByRole("link", { name: otherSupplier.legalName });
  await userEvent.click(sidebarLink("Proveedores"));
  expect(await screen.findByRole("link", { name: supplier.legalName })).toBeVisible();
  expect(router.state.location.search).toBe(""); expect(rootLoader).toHaveBeenCalledOnce();
  expect(supplierCalls(fetcher).map(([url]) => new URL(url).search)).toEqual(["?limit=20&offset=20", "?limit=20&offset=0"]);
});
it("commits the next page and starts its read while a root revalidation is pending", async () => {
  const rootLoader = vi.fn<LoaderFunction>().mockResolvedValueOnce(null).mockReturnValue(new Promise(() => {}));
  const fetcher = serve((_, path) => path.includes("offset=20") ? listOf([otherSupplier], 25, 20) : listOf([supplier], 25));
  const router = open("/suppliers", "finance", false, rootLoader);
  await screen.findByRole("link", { name: supplier.legalName });
  act(() => { void router.revalidate(); });
  expect(router.state.revalidation).toBe("loading");
  await userEvent.click(screen.getByRole("button", { name: "Siguiente" }));
  expect(router.state.location.search).toBe("?page=2");
  expect(await screen.findByRole("link", { name: otherSupplier.legalName })).toBeVisible();
  expect(rootLoader).toHaveBeenCalledTimes(2); expect(supplierCalls(fetcher)).toHaveLength(2);
});
const searchBox = () => screen.getByRole("textbox", { name: "Buscar por razón social, RUT o código" });
const statusFilter = () => screen.getByRole("button", { name: /Estado$/ });
async function chooseStatus(label: string) {
  await userEvent.click(statusFilter());
  await userEvent.click(await screen.findByRole("option", { name: label }));
}
const lastSearch = (fetcher: ReturnType<typeof vi.fn>) => Object.fromEntries(new URL(supplierCalls(fetcher).at(-1)![0]).searchParams);
it("searches and filters by status, keeps both while paging and leaves the root loader alone", async () => {
  const rootLoader = vi.fn<LoaderFunction>().mockResolvedValue(null);
  const fetcher = serve((_, path) => {
    const offset = Number(new URL(path, window.location.origin).searchParams.get("offset"));
    return listOf([offset ? otherSupplier : supplier], 25, offset);
  });
  const router = open("/suppliers", "finance", false, rootLoader);
  await screen.findByRole("link", { name: supplier.legalName });
  await userEvent.type(searchBox(), "  66.666.666-6 ");
  await userEvent.click(screen.getByRole("button", { name: "Buscar" }));
  await waitFor(() => expect(lastSearch(fetcher)).toEqual({ limit: "20", offset: "0", q: "66.666.666-6" }));
  expect(router.state.location.search).toBe("?q=66.666.666-6");
  await chooseStatus("Inactivos");
  await waitFor(() => expect(lastSearch(fetcher)).toEqual({ limit: "20", offset: "0", q: "66.666.666-6", isActive: "false" }));
  await userEvent.click(await screen.findByRole("button", { name: "Siguiente" }));
  expect(await screen.findByRole("link", { name: otherSupplier.legalName })).toBeVisible();
  expect(router.state.location.search).toBe("?q=66.666.666-6&isActive=false&page=2");
  expect(lastSearch(fetcher)).toEqual({ limit: "20", offset: "20", q: "66.666.666-6", isActive: "false" });
  expect(searchBox()).toHaveValue("66.666.666-6"); expect(statusFilter()).toHaveTextContent("Inactivos");
  await userEvent.click(screen.getByRole("button", { name: "Anterior" }));
  expect(router.state.location.search).toBe("?q=66.666.666-6&isActive=false");
  await chooseStatus("Todos");
  expect(router.state.location.search).toBe("?q=66.666.666-6");
  expect(rootLoader).toHaveBeenCalledOnce();
});
it("applies typed text when the status changes and restores the field on history navigation", async () => {
  const fetcher = serve(() => listOf([supplier]));
  const router = open("/suppliers?q=Refri");
  await screen.findByRole("link", { name: supplier.legalName });
  expect(searchBox()).toHaveValue("Refri");
  await userEvent.clear(searchBox()); await userEvent.type(searchBox(), "PRV");
  await chooseStatus("Activos");
  await waitFor(() => expect(lastSearch(fetcher)).toEqual({ limit: "20", offset: "0", q: "PRV", isActive: "true" }));
  expect(router.state.location.search).toBe("?q=PRV&isActive=true");
  await act(() => router.navigate(-1));
  expect(searchBox()).toHaveValue("Refri"); expect(statusFilter()).toHaveTextContent("Todos");
  await waitFor(() => expect(lastSearch(fetcher)).toEqual({ limit: "20", offset: "0", q: "Refri" }));
});
it("hides active suppliers under the Inactivos filter while its read is pending", async () => {
  const inactive = { ...supplier, id: 30, supplierCode: "PRV-30", rut: "55555555-5", legalName: "Bodega Inactiva Demo SpA", isActive: false };
  const pending = deferred();
  const fetcher = serve((_, path) => path.includes("isActive=false") ? pending.promise : listOf([supplier]));
  open("/suppliers");
  expect(await screen.findByRole("link", { name: supplier.legalName })).toBeVisible();
  await chooseStatus("Inactivos");
  await waitFor(() => expect(lastSearch(fetcher)).toEqual({ limit: "20", offset: "0", isActive: "false" }));
  expect(screen.queryByRole("link", { name: supplier.legalName })).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent("Cargando proveedores…");
  await act(async () => { pending.resolve(listOf([inactive])); });
  expect(await screen.findByRole("link", { name: inactive.legalName })).toBeVisible();
  expect(screen.queryByRole("link", { name: supplier.legalName })).toBeNull();
});
it("hides the current page while the next page read is pending", async () => {
  const pending = deferred();
  const fetcher = serve((_, path) => path.includes("offset=20") ? pending.promise : listOf([supplier], 25));
  open("/suppliers");
  expect(await screen.findByRole("link", { name: supplier.legalName })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Siguiente" }));
  await waitFor(() => expect(lastSearch(fetcher)).toEqual({ limit: "20", offset: "20" }));
  expect(screen.queryByRole("link", { name: supplier.legalName })).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent("Cargando proveedores…");
  await act(async () => { pending.resolve(listOf([otherSupplier], 25, 20)); });
  expect(await screen.findByRole("link", { name: otherSupplier.legalName })).toBeVisible();
  expect(screen.queryByRole("link", { name: supplier.legalName })).toBeNull();
});
it("explains an empty filtered result", async () => {
  serve(() => listOf([]));
  open("/suppliers?q=Inexistente&isActive=true");
  expect(await screen.findByText("Sin proveedores que coincidan")).toBeVisible();
  expect(screen.getByText("Prueba con otro texto o cambia el estado.")).toBeVisible();
});
it("rejects an over-long search beside the field without sending it", async () => {
  const fetcher = serve(() => listOf([supplier]));
  const router = open("/suppliers");
  await screen.findByRole("link", { name: supplier.legalName });
  await userEvent.click(searchBox()); await userEvent.paste("a".repeat(101));
  await userEvent.click(screen.getByRole("button", { name: "Buscar" }));
  expect(screen.getByText("Usa un texto de búsqueda de hasta 100 caracteres.")).toBeVisible();
  expect(searchBox()).toHaveAttribute("aria-invalid", "true");
  expect(router.state.location.search).toBe(""); expect(supplierCalls(fetcher)).toHaveLength(1);
});
it("shows the search only on the list", async () => {
  vi.stubGlobal("fetch", vi.fn().mockImplementation(() => Promise.resolve(Response.json(supplier))));
  open("/suppliers/21");
  await screen.findByText(supplier.contact.name);
  expect(screen.queryByRole("search")).toBeNull();
});
