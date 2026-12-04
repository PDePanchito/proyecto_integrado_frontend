import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import ClientRoute from "./client-route";
import { clientFixture as client } from "./client.fixtures";
import { SessionBoundary } from "../auth/session-boundary";

const page = { items: [client], total: 1, limit: 20, offset: 0 };
const legacyClient = { ...client, legalName: "x".repeat(201), address: { ...client.address, line: "" }, paymentTerms: "30 días" };
const session = (role: string) => ({ user: { id: 1, role, displayName: "Persona ficticia" },
  idleExpiresAt: new Date(Date.now() + 1800000).toISOString(), expiresAt: new Date(Date.now() + 28800000).toISOString() });
function open(path: string, role = "finance", withBoundary = false) {
  const router = createMemoryRouter([{ path: "/", element: withBoundary ? <SessionBoundary /> : <Outlet context={session(role)} />,
    children: [{ path: "clients/:clientId?/:action?", Component: ClientRoute }, { index: true, element: <p>Inicio</p> }] }], { initialEntries: [path] });
  render(<RouterProvider router={router} />); return router;
}
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });
it("preserves duplicate edits and displays the RUT error without inventing an existing-client link", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(client)).mockResolvedValueOnce(Response.json({
    code: "VALIDATION_FAILED", details: [{ field: "rut", code: "DUPLICATE" }],
  }, { status: 400 })); vi.stubGlobal("fetch", fetcher); open("/clients/8/edit");
  const name = await screen.findByRole("textbox", { name: "Razón social" });
  await userEvent.clear(name); await userEvent.type(name, "Nombre cambiado");
  await userEvent.click(screen.getByRole("button", { name: "Guardar cliente" }));
  await screen.findByText(/Este RUT ya está registrado/);
  expect(name).toHaveValue("Nombre cambiado"); expect(screen.queryByRole("link", { name: "Ver cliente existente" })).toBeNull();
  expect(fetcher.mock.calls[1][1].method).toBe("PATCH");
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({ version: 2, legalName: "Nombre cambiado" });
});
it("preserves the stale draft and blocks a second save until the current version is reviewed", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(client)).mockResolvedValueOnce(Response.json({ code: "VERSION_CONFLICT" }, { status: 409 }));
  vi.stubGlobal("fetch", fetcher); open("/clients/8/edit");
  await userEvent.click(await screen.findByRole("button", { name: "Guardar cliente" }));
  expect(await screen.findByRole("link", { name: /Abrir versión actual/ })).toHaveAttribute("href", "/clients/8");
  const save = screen.getByRole("button", { name: "Guardar cliente" }); expect(save).toBeDisabled();
  await userEvent.click(save); expect(fetcher).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("textbox", { name: "Razón social" })).toHaveValue(client.legalName);
});
it("opens the legacy client record from the directory", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ ...page, items: [legacyClient] }))
    .mockResolvedValueOnce(Response.json(legacyClient));
  vi.stubGlobal("fetch", fetcher);
  const router = open("/clients", "management");
  await userEvent.click(await screen.findByRole("link", { name: legacyClient.legalName }));
  expect(await screen.findByRole("heading", { name: "Ficha del cliente" })).toBeVisible();
  expect(screen.getByText(legacyClient.legalName)).toBeVisible();
  expect(router.state.location.pathname).toBe("/clients/8");
  expect(fetcher.mock.calls.map(([url]) => url.pathname + url.search)).toEqual(["/api/clients?limit=20&offset=0", "/api/clients/8"]);
});
it("allows Management contact-only editing without validating or submitting readonly fields", async () => {
  const fetcher = vi.fn().mockImplementation(() => Promise.resolve(Response.json(legacyClient)));
  vi.stubGlobal("fetch", fetcher); const router = open("/clients/8", "management");
  await screen.findByText("30 días"); expect(screen.queryByRole("button", { name: "Eliminar cliente" })).toBeNull();
  await userEvent.click(screen.getByRole("link", { name: "Editar contacto" }));
  expect(await screen.findByRole("textbox", { name: "Nombre del contacto" })).toBeVisible();
  expect(screen.queryByRole("textbox", { name: "Razón social" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Guardar cliente" }));
  await screen.findByRole("heading", { name: "Ficha del cliente" });
  expect(JSON.parse(fetcher.mock.calls.find(call => call[1].method === "PATCH")![1].body)).toEqual({ version: 2, contact: client.contact });
  await act(() => router.navigate("/clients/new")); expect(await screen.findByRole("alert")).toHaveTextContent(/no tiene permiso para crear/);
});
it.each(["warehouse", "supervisor", "technician", "reader"])("denies %s all directory routes before fetching", async role => {
  const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher); const router = open("/clients", role);
  for (const path of ["/clients", "/clients/new", "/clients/8", "/clients/8/edit"]) {
    await act(() => router.navigate(path)); expect(screen.getByRole("alert")).toHaveTextContent(/no tiene permiso/);
  }
  expect(fetcher).not.toHaveBeenCalled();
});
it("removes old search, refreshes the current page and ignores an aborted older page response", async () => {
  let release!: (response: Response) => void;
  const late = new Promise<Response>(resolve => { release = resolve; });
  const fetcher = vi.fn().mockReturnValueOnce(late)
    .mockResolvedValueOnce(Response.json({ ...page, offset: 20, total: 21, items: [{ ...client, legalName: "Segunda página" }] }))
    .mockResolvedValueOnce(Response.json({ ...page, offset: 20, total: 21, items: [{ ...client, legalName: "Ficha actualizada" }] }));
  vi.stubGlobal("fetch", fetcher); const router = open("/clients?q=antigua");
  expect(screen.queryByRole("textbox")).toBeNull(); await waitFor(() => expect(router.state.location.search).not.toContain("q="));
  await act(() => router.navigate("/clients?page=2")); await screen.findByRole("link", { name: "Segunda página" });
  await act(async () => { release(Response.json(page)); }); expect(screen.queryByText(client.legalName)).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Actualizar listado" }));
  await screen.findByRole("link", { name: "Ficha actualizada" });
  expect(fetcher.mock.calls[2][0].search).toBe("?limit=20&offset=20"); expect(fetcher).toHaveBeenCalledTimes(3);
});
it.each(["/clients/0", "/clients/01", "/clients/-1", "/clients/2147483648", "/clients/new/edit", "/clients?page=107374184", "/clients?page=1&page=2"])(
  "rejects invalid path or pagination %s before transport", path => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher); open(path);
    expect(screen.getByRole("alert")).toHaveTextContent(/no es válida/); expect(fetcher).not.toHaveBeenCalled();
  },
);
it("requires a contact channel, focuses it and sends a phone-only correction", async () => {
  const existing = { ...client, contact: { ...client.contact, email: null }, representative: { name: "Representante ficticio", rut: null } };
  const fetcher = vi.fn().mockImplementation(() => Promise.resolve(Response.json(existing)));
  vi.stubGlobal("fetch", fetcher); open("/clients/8/edit");
  await userEvent.click(await screen.findByRole("button", { name: "Guardar cliente" }));
  expect(screen.getByRole("textbox", { name: "Correo electrónico" })).toHaveFocus(); expect(fetcher).toHaveBeenCalledTimes(1);
  await userEvent.type(screen.getByRole("textbox", { name: "Teléfono" }), "+56 9 0000 0001");
  await userEvent.click(screen.getByRole("button", { name: "Guardar cliente" })); await screen.findByRole("heading", { name: "Ficha del cliente" });
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({ contact: { email: null, phone: "+56900000001" }, representative: { rut: null } });
});
it("prevents repeated submit and retains values after a network failure", async () => {
  let reject!: (reason: unknown) => void;
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(client)).mockReturnValueOnce(new Promise<Response>((_, fail) => { reject = fail; }));
  vi.stubGlobal("fetch", fetcher); open("/clients/8/edit"); const save = await screen.findByRole("button", { name: "Guardar cliente" });
  await userEvent.click(save); await userEvent.click(save); expect(fetcher).toHaveBeenCalledTimes(2);
  await act(async () => { reject(new TypeError("offline")); });
  expect(await screen.findByRole("alert")).toHaveTextContent(/no pudimos confirmar/i);
  expect(screen.getByRole("textbox", { name: "Razón social" })).toHaveValue(client.legalName);
});
async function confirmDelete() {
  await userEvent.click(await screen.findByRole("button", { name: "Eliminar cliente" }));
  await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Sí, eliminar cliente" }));
}
it("requires explicit confirmation and waits for 204 before leaving the detail", async () => {
  let release!: (response: Response) => void;
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(client)).mockReturnValueOnce(new Promise<Response>(resolve => { release = resolve; }))
    .mockResolvedValueOnce(Response.json({ ...page, items: [], total: 0 }));
  vi.stubGlobal("fetch", fetcher); open("/clients/8");
  await userEvent.click(await screen.findByRole("button", { name: "Eliminar cliente" }));
  await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancelar" }));
  expect(fetcher).toHaveBeenCalledTimes(1); await confirmDelete();
  expect(await screen.findByText("Eliminando cliente…")).toBeVisible(); expect(screen.getByText(client.legalName)).toBeVisible();
  await act(async () => { release(new Response(null, { status: 204 })); }); await screen.findByText("Sin clientes en esta página");
});
it.each([[409, "CLIENT_IN_USE", "asociados"], [409, "VERSION_CONFLICT", "actualizó"], [500, "INTERNAL_ERROR", "servidor"], [404, "NOT_FOUND", "no está disponible"]])(
  "preserves detail on DELETE %s/%s and requires rereading before another deletion", async (status, code, message) => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(client)).mockResolvedValueOnce(Response.json({ code }, { status: Number(status) }));
    vi.stubGlobal("fetch", fetcher); open("/clients/8"); await confirmDelete();
    expect(await screen.findByRole("alert")).toHaveTextContent(message); expect(screen.getByText(client.legalName)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Eliminar cliente" })).toBeNull(); expect(fetcher).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("link", { name: "Consultar ficha actual" })).toHaveAttribute("href", "/clients/8");
  },
);
it.each(["read", "save", "delete"])("clears protected state after a %s request returns 401", async operation => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(session("finance")));
  if (operation !== "read") fetcher.mockResolvedValueOnce(Response.json(client));
  fetcher.mockResolvedValue(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 })); vi.stubGlobal("fetch", fetcher);
  open(operation === "save" ? "/clients/8/edit" : "/clients/8", "finance", true);
  if (operation === "save") {
    await userEvent.type(await screen.findByRole("textbox", { name: "Razón social" }), " sin guardar");
    await userEvent.click(screen.getByRole("button", { name: "Guardar cliente" }));
  } else if (operation === "delete") await confirmDelete();
  expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
  expect(screen.queryByText(client.legalName)).toBeNull(); expect(screen.queryByRole("button", { name: "Guardar cliente" })).toBeNull();
});

it("does not navigate on a late save response after the user leaves the form", async () => {
  let release!: (response: Response) => void;
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(client))
    .mockReturnValueOnce(new Promise<Response>(resolve => { release = resolve; })).mockResolvedValueOnce(Response.json(page));
  vi.stubGlobal("fetch", fetcher); const router = open("/clients/8/edit");
  await userEvent.click(await screen.findByRole("button", { name: "Guardar cliente" }));
  await act(() => router.navigate("/clients")); await screen.findByRole("link", { name: client.legalName });
  await act(async () => { release(Response.json(client)); });
  expect(router.state.location.pathname).toBe("/clients"); expect(fetcher.mock.calls[1][1].signal.aborted).toBe(true);
});
