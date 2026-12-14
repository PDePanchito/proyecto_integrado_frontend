import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { LoginForm } from "./session-entry";

afterEach(() => vi.unstubAllGlobals());
function showLogin() {
  render(<LoginForm confirm={vi.fn()} />);
  return { user: userEvent.setup(), username: screen.getByLabelText(/Usuario/), password: screen.getByLabelText(/Contraseña/),
    submit: screen.getByRole("button", { name: "Iniciar sesión" }) };
}

it("shows the assisted recovery instructions without sending a login request", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const { user } = showLogin();
  const help = screen.getByText("¿Olvidaste tu contraseña?");
  await user.click(help);
  expect(screen.getByText(/Contacta a Gerencia por el WhatsApp de trabajo/)).toBeVisible();
  expect(fetcher).not.toHaveBeenCalled();
});

it("focuses the first missing field and never posts a blank username", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const { user, username, password, submit } = showLogin();
  await user.type(username, "   ");
  await user.click(submit);
  expect(username).toHaveFocus();
  expect(username).toHaveAccessibleDescription(/Ingresa tu usuario/);
  expect(password).toHaveAccessibleDescription(/Ingresa tu contraseña/);
  expect(fetcher).not.toHaveBeenCalled();
});

it("prevents repeat submissions, clears rejected passwords and permits a keyboard retry", async () => {
  let respond!: (value: Response) => void;
  const pending = new Promise<Response>(resolve => { respond = resolve; });
  const fetcher = vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce(
    Response.json({ code: "VALIDATION_FAILED", details: [{ field: "username", code: "REQUIRED" }] }, { status: 400 }));
  vi.stubGlobal("fetch", fetcher);
  const { user, username, password, submit } = showLogin();
  await user.type(username, "testuser");
  await user.type(password, "x{Enter}");
  expect(submit).toBeDisabled();
  await user.keyboard("{Enter}");
  expect(fetcher).toHaveBeenCalledTimes(1);
  respond(Response.json({ code: "INVALID_CREDENTIALS", privateReason: "locked" }, { status: 401 }));
  expect(await screen.findByRole("alert")).toHaveTextContent("No pudimos iniciar sesión. Revisa tu usuario y contraseña.");
  expect(screen.queryByText(/locked/)).not.toBeInTheDocument();
  expect(password).toHaveValue("");
  expect(password).toHaveFocus();
  expect(username).toHaveValue("testuser");
  await user.type(password, "retry{Enter}");
  await waitFor(() => expect(username).toHaveFocus());
  expect(username).toHaveAccessibleDescription(/Ingresa tu usuario/);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it.each([
  [500, '{"code":"INVALID_CREDENTIALS"}', "El servidor de Omega no pudo completar la solicitud."],
  [502, "<html>gateway error</html>", "El servidor de Omega no pudo completar la solicitud."],
  [503, "", "El servidor de Omega no pudo completar la solicitud."],
  [504, "", "Se agotó el tiempo de espera."],
  [404, '{"code":"NOT_FOUND"}', "El servicio de acceso no está disponible en esta dirección."],
  [401, '{"code":"UNEXPECTED"}', "No pudimos verificar el acceso."],
  [403, '{"code":"REQUEST_ORIGIN_REJECTED"}', "No pudimos verificar el origen"],
  [429, "", "Se recibieron demasiadas solicitudes."],
  [200, "<html>unexpected</html>", "Omega recibió una respuesta inesperada"],
] as const)("shows the appropriate login feedback for HTTP %s and %j", async (status, body, feedback) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body, { status })));
  const { user, username, password } = showLogin();
  await user.type(username, "demo");
  await user.type(password, "x{Enter}");
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent(feedback);
  expect(alert).not.toHaveTextContent(/Revisa tu usuario y contraseña|registro|404/);
});

it.each([
  [false, "Tu dispositivo está sin conexión."],
  [true, "No se pudo conectar con Omega."],
] as const)("reports a transport failure when the browser reports online=%s", async (online, feedback) => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(online);
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
  const { user, username, password } = showLogin();
  await user.type(username, "demo");
  await user.type(password, "x{Enter}");
  expect(await screen.findByRole("alert")).toHaveTextContent(feedback);
});
