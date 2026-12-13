import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { AccountDirectory } from "./account-directory";

afterEach(() => vi.unstubAllGlobals());

it("lists accounts and refreshes status after the confirmed deactivation and reactivation", async () => {
  const user = userEvent.setup();
  const accounts = [
    { id: 1, displayName: "Gerencia QA", role: "management", isActive: true },
    { id: 2, displayName: "Técnico QA", role: "technician", isActive: true },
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

  const deactivate = await screen.findByRole("button", { name: "Desactivar cuenta de Técnico QA" });
  expect(screen.getByText("Tu cuenta")).toBeVisible();
  await user.click(deactivate);
  const confirmDeactivate = await screen.findByRole("alertdialog", { name: "Desactivar cuenta" });
  await user.click(within(confirmDeactivate).getByRole("button", { name: "Cancelar" }));
  expect(fetcher).toHaveBeenCalledTimes(1);

  await user.click(screen.getByRole("button", { name: "Desactivar cuenta de Técnico QA" }));
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Desactivar cuenta" }));
  const reactivate = await screen.findByRole("button", { name: "Reactivar cuenta de Técnico QA" });
  expect(screen.getByText("Inactiva")).toBeVisible();

  await user.click(reactivate);
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Reactivar cuenta" }));
  expect(await screen.findByRole("button", { name: "Desactivar cuenta de Técnico QA" })).toBeVisible();
  expect(screen.getByText("Se reactivó la cuenta de Técnico QA.")).toBeVisible();
});
