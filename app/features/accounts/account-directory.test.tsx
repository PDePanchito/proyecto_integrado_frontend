import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { AccountDirectory } from "./account-directory";

afterEach(() => vi.unstubAllGlobals());

it("identifies accounts with the same display name and refreshes status after each confirmed change", async () => {
  const user = userEvent.setup();
  const accounts = [
    { id: 1, username: "gerencia.qa", displayName: "Gerencia QA", role: "management", isActive: true },
    { id: 2, username: "tecnico.1", displayName: "Técnico QA", role: "technician", isActive: true },
    { id: 3, username: "tecnico.2", displayName: "Técnico QA", role: "technician", isActive: true },
  ];
  const fetcher = vi.fn(async (input: RequestInfo | URL, request?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/auth/accounts") {
      expect(url.search).toBe("?limit=20&offset=0");
      return Response.json({ items: accounts, total: accounts.length, limit: 20, offset: 0 });
    }
    expect(request?.method).toBe("POST");
    expect(request?.headers).toEqual({ "X-Omega-Request": "1" });
    const account = accounts[1];
    expect(url.pathname).toBe(`/api/auth/accounts/2/${account.isActive ? "deactivate" : "reactivate"}`);
    account.isActive = !account.isActive;
    return new Response(null, { status: 204 });
  });
  vi.stubGlobal("fetch", fetcher);
  render(<AccountDirectory actorId={1} />);

  const deactivateName = "Desactivar cuenta de Técnico QA (tecnico.1)";
  const deactivate = await screen.findByRole("button", { name: deactivateName });
  expect(screen.getByText("Tu cuenta")).toBeVisible();
  await user.click(deactivate);
  const confirmDeactivate = await screen.findByRole("alertdialog", { name: "Desactivar cuenta" });
  expect(within(confirmDeactivate).getByText("Técnico QA (tecnico.1)")).toBeVisible();
  for (const name of ["Cancelar", "Desactivar cuenta"]) {
    expect(within(confirmDeactivate).getByRole("button", { name })).toHaveClass("min-h-11");
  }
  await user.click(within(confirmDeactivate).getByRole("button", { name: "Cancelar" }));
  expect(fetcher).toHaveBeenCalledTimes(1);

  await user.click(screen.getByRole("button", { name: deactivateName }));
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Desactivar cuenta" }));
  const reactivate = await screen.findByRole("button", { name: "Reactivar cuenta de Técnico QA (tecnico.1)" });
  expect(screen.getByText("Inactiva")).toBeVisible();

  await user.click(reactivate);
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Reactivar cuenta" }));
  expect(await screen.findByRole("button", { name: deactivateName })).toBeVisible();
  expect(screen.getByRole("button", { name: "Desactivar cuenta de Técnico QA (tecnico.2)" })).toBeVisible();
  expect(screen.getByText("Se reactivó la cuenta de Técnico QA (tecnico.1).")).toBeVisible();
});

it("issues the link for the selected account and opens the verified WhatsApp without adding the link to its URL", async () => {
  const user = userEvent.setup();
  const token = "A".repeat(43);
  const fetcher = vi.fn(async (input: RequestInfo | URL, request?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/auth/accounts") return Response.json({
      items: [{ id: 2, username: "tecnico.1", displayName: "Técnico QA", role: "technician",
        isActive: true, recoveryAvailable: true }], total: 1, limit: 20, offset: 0,
    });
    expect(url.pathname).toBe("/api/auth/accounts/2/password-recovery");
    expect(request?.method).toBe("POST");
    return Response.json({ token, workPhone: "+56955550123", expiresAt: "2030-01-01T10:00:00Z" }, { status: 201 });
  });
  vi.stubGlobal("fetch", fetcher);
  render(<AccountDirectory actorId={1} />);
  await user.click(await screen.findByRole("button", { name: "Recuperar contraseña de Técnico QA (tecnico.1)" }));
  expect(fetcher).toHaveBeenCalledTimes(1);
  const dialog = screen.getByRole("alertdialog", { name: "Recuperar contraseña" });
  expect(dialog).not.toHaveClass("max-w-full");
  for (const name of ["Cancelar", "Generar enlace"]) expect(within(dialog).getByRole("button", { name })).toHaveClass("min-h-11");
  await user.click(screen.getByRole("button", { name: "Generar enlace" }));
  const whatsapp = await screen.findByRole("link", { name: "Abrir WhatsApp" });
  expect(within(dialog).getByText(/Vence a las/)).toHaveTextContent(/Vence a las 07:00\.$/);
  for (const name of ["Copiar enlace", "Cerrar"]) expect(within(dialog).getByRole("button", { name })).toHaveClass("min-h-11");
  expect(whatsapp).toHaveAttribute("href", "https://wa.me/56955550123");
  expect(screen.getByLabelText("Enlace de un solo uso")).toHaveValue(
    new URL(`/recuperar-contrasena#${token}`, window.location.origin).href,
  );
});
