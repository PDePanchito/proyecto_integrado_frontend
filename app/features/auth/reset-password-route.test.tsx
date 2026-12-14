import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import ResetPasswordRoute from "./reset-password-route";
import { passwordRecoveryPath } from "./password-recovery-link";

afterEach(() => {
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

it("takes the token out of the address and submits the confirmed password to the same-origin API", async () => {
  const user = userEvent.setup();
  const token = "A".repeat(43);
  const password = "contraseña de recuperación de prueba";
  window.history.replaceState(null, "", `${passwordRecoveryPath}#${token}`);
  const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetcher);
  render(<MemoryRouter><ResetPasswordRoute /></MemoryRouter>);
  const first = await screen.findByLabelText(/Nueva contraseña/);
  const second = screen.getByLabelText(/Confirma tu contraseña/);
  expect(window.location.hash).toBe("");
  await user.type(first, password);
  await user.type(second, "otro valor");
  await user.click(screen.getByRole("button", { name: "Guardar contraseña" }));
  expect(fetcher).not.toHaveBeenCalled();
  await user.clear(second);
  await user.type(second, password);
  await user.click(screen.getByRole("button", { name: "Guardar contraseña" }));
  expect(await screen.findByText(/Tu contraseña se actualizó/)).toBeVisible();
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [[url, request]] = fetcher.mock.calls;
  expect(String(url)).toBe(new URL("/api/auth/password-recovery/complete", window.location.origin).href);
  expect(request.method).toBe("POST");
  expect(JSON.parse(request.body)).toEqual({ token, newPassword: password });
});

it("switches to a fresh link opened in the same tab and clears the old form", async () => {
  const user = userEvent.setup();
  const firstToken = "A".repeat(43);
  const freshToken = "B".repeat(43);
  const password = "contraseña nueva para la prueba";
  const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetcher);
  window.history.replaceState(null, "", `${passwordRecoveryPath}#${firstToken}`);
  render(<MemoryRouter><ResetPasswordRoute /></MemoryRouter>);
  const first = await screen.findByLabelText(/Nueva contraseña/);
  await user.type(first, "borrador anterior");

  function openFragment(fragment: string) {
    act(() => {
      window.history.replaceState(null, "", `${passwordRecoveryPath}#${fragment}`);
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
  }

  openFragment("contenido");
  expect(first).toHaveValue("borrador anterior");
  openFragment(freshToken);
  expect(first).toHaveValue("");
  expect(window.location.hash).toBe("");
  await user.type(first, password);
  await user.type(screen.getByLabelText(/Confirma tu contraseña/), password);
  await user.click(screen.getByRole("button", { name: "Guardar contraseña" }));
  expect(await screen.findByText(/Tu contraseña se actualizó/)).toBeVisible();
  const [[, request]] = fetcher.mock.calls;
  expect(JSON.parse(request.body).token).toBe(freshToken);
});
