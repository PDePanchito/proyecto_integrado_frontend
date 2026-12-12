import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { createMemoryRouter, Link, RouterProvider } from "react-router";
import { expect, it } from "vitest";
import { useCorrectionNavigationGuard } from "./correction-navigation";

it("keeps an unconfirmed operation in place on navigation and warns about unloading the tab", async () => {
  function Correction() {
    const [pending, setPending] = useState(true);
    const blocker = useCorrectionNavigationGuard(pending);
    return <>
      <Link to="/other">Salir</Link>
      {blocker.state === "blocked" && <button onClick={() => blocker.reset()}>Seguir aquí</button>}
      <button onClick={() => setPending(false)}>Confirmar recibo</button>
    </>;
  }
  const router = createMemoryRouter([
    { path: "/", Component: Correction }, { path: "/other", element: <h1>Otra pantalla</h1> },
  ]);
  render(<RouterProvider router={router} />);
  const user = userEvent.setup();
  const attemptedUnload = new Event("beforeunload", { cancelable: true });
  act(() => { window.dispatchEvent(attemptedUnload); });
  expect(attemptedUnload.defaultPrevented).toBe(true);
  await user.click(screen.getByRole("link", { name: "Salir" }));
  expect(router.state.location.pathname).toBe("/");
  await user.click(screen.getByRole("button", { name: "Seguir aquí" }));
  await user.click(screen.getByRole("button", { name: "Confirmar recibo" }));
  const allowedUnload = new Event("beforeunload", { cancelable: true });
  act(() => { window.dispatchEvent(allowedUnload); });
  expect(allowedUnload.defaultPrevented).toBe(false);
  await user.click(screen.getByRole("link", { name: "Salir" }));
  expect(await screen.findByRole("heading", { name: "Otra pantalla" })).toBeVisible();
});
