import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { LaborRatesPanel } from "./labor-rates-panel";

const rate = {
  id: 4, hourlyRate: "9999999999999999.99", reason: "Tarifa autorizada", createdBy: 13,
  effectiveFrom: "2026-12-12T15:00:00.123456Z", createdAt: "2026-12-12T15:00:00.123456Z",
};
const page = (items = [rate], total = items.length, offset = 0) => Response.json({ items, total, limit: 20, offset });
const empty = () => page([]);
const submit = () => fireEvent.submit(screen.getByRole("form", { name: "Registrar tarifa global" }));
const submitButton = () => screen.getByRole("button", { name: "Registrar tarifa" });

function delayed() {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  return { promise, resolve };
}

function open(fetcher: ReturnType<typeof vi.fn<typeof fetch>>) {
  vi.stubGlobal("fetch", fetcher);
  render(<RouterProvider router={createMemoryRouter([{ path: "/", element: <LaborRatesPanel /> }])} />);
  expect(fetcher).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Tarifas de mano de obra" }));
}

function fill(hourlyRate = rate.hourlyRate, reason = ` ${rate.reason} `) {
  fireEvent.change(screen.getByRole("textbox", { name: "Tarifa por hora (CLP)" }), { target: { value: hourlyRate } });
  fireEvent.change(screen.getByRole("textbox", { name: "Motivo" }), { target: { value: reason } });
}

afterEach(() => vi.unstubAllGlobals());

it("loads the independent global history on demand and paginates in descending effective order", async () => {
  const recent = Array.from({ length: 20 }, (_, index) => {
    const instant = `2026-12-12T15:00:00.${123_500 - index}Z`;
    return { ...rate, id: index + 5, effectiveFrom: instant, createdAt: instant };
  });
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(page(recent, 21)).mockResolvedValueOnce(page([rate], 21, 20));
  open(fetcher);
  expect(await screen.findByText("Página 1 de 2")).toBeVisible();
  expect(screen.getByText(/Aplica a todas las obras/)).toBeVisible();
  expect(screen.getByText(/sin retroactividad/)).toBeVisible();
  expect(screen.getByRole("textbox", { name: "Tarifa por hora (CLP)" })).toHaveValue("");
  fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
  expect(await screen.findByText("Página 2 de 2")).toBeVisible();
  expect(screen.getByText("9.999.999.999.999.999,99 CLP")).toBeVisible();
  expect(screen.getByTitle(rate.effectiveFrom)).toHaveAttribute("datetime", rate.effectiveFrom);
  expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).search)).toEqual(["?limit=20&offset=0", "?limit=20&offset=20"]);
  const [url, request] = fetcher.mock.calls[0];
  expect(new URL(String(url)).pathname).toBe("/api/costing/labor-rates");
  expect(request).toMatchObject({ method: "GET", credentials: "same-origin", cache: "no-store" });
  expect(request?.body).toBeUndefined();
});

it("validates exact decimal amounts and requires a reason before sending", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(empty());
  open(fetcher);
  expect(await screen.findByText("Sin tarifas registradas")).toBeVisible();
  for (const value of ["0.00", "1e4", "1.001", "10000000000000000.01"]) {
    fill(value, " ");
    submit();
    expect(screen.getByRole("textbox", { name: "Tarifa por hora (CLP)" })).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("textbox", { name: "Motivo" })).toHaveAttribute("aria-invalid", "true");
  }
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("sends one immediate creation, then refreshes and displays the confirmed rate", async () => {
  const response = delayed();
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(empty()).mockReturnValueOnce(response.promise).mockResolvedValueOnce(page());
  open(fetcher);
  expect(await screen.findByText("Sin tarifas registradas")).toBeVisible();
  fill();
  act(() => { submit(); submit(); });
  expect(screen.getByRole("button", { name: "Registrando tarifa…" })).toBeDisabled();
  expect(fetcher).toHaveBeenCalledTimes(2);
  const [url, request] = fetcher.mock.calls[1];
  expect(new URL(String(url)).pathname + new URL(String(url)).search).toBe("/api/costing/labor-rates");
  expect(request).toMatchObject({
    method: "POST", credentials: "same-origin", cache: "no-store",
    headers: { "X-Omega-Request": "1", "Content-Type": "application/json" },
    body: JSON.stringify({ hourlyRate: rate.hourlyRate, reason: rate.reason }),
  });
  expect(new Headers(request?.headers).has("Idempotency-Key")).toBe(false);
  await act(async () => response.resolve(Response.json(rate, { status: 201 })));
  expect(await screen.findByText("Tarifa de 9.999.999.999.999.999,99 CLP por hora registrada.")).toBeVisible();
  expect(await screen.findByText(rate.reason)).toBeVisible();
  expect(fetcher.mock.calls.map(([, init]) => init?.method)).toEqual(["GET", "POST", "GET"]);
});

it("refreshes before another creation and preserves the draft when the POST outcome is uncertain", async () => {
  const refreshed = delayed();
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(empty())
    .mockResolvedValueOnce(Response.json({ code: "UPSTREAM_TIMEOUT", message: "private" }, { status: 504 }))
    .mockReturnValueOnce(refreshed.promise);
  open(fetcher);
  expect(await screen.findByText("Sin tarifas registradas")).toBeVisible();
  fill();
  submit();
  expect(await screen.findByRole("alert")).toHaveTextContent("No pudimos confirmar el registro");
  expect(submitButton()).toBeDisabled();
  expect(screen.queryByRole("button", { name: /La tarifa no aparece/ })).not.toBeInTheDocument();
  await act(async () => refreshed.resolve(empty()));
  expect(submitButton()).toBeDisabled();
  expect(screen.getByRole("textbox", { name: "Tarifa por hora (CLP)" })).toHaveValue(rate.hourlyRate);
  fireEvent.click(screen.getByRole("button", { name: /La tarifa no aparece/ }));
  await waitFor(() => expect(submitButton()).toBeEnabled());
  expect(fetcher.mock.calls.map(([, init]) => init?.method)).toEqual(["GET", "POST", "GET"]);
});
