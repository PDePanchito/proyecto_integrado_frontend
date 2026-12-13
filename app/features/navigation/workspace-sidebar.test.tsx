import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { DefaultLayout } from "../../../components/default-layout";
import { SessionReadContext } from "../auth/session-boundary";
import { SessionRuntime } from "../auth/session-runtime";
import type { SessionView } from "../auth/session";
import { WorkspaceSidebar } from "./workspace-sidebar";

const userProfile: SessionView["user"] = { id: 1, displayName: "Persona de prueba", role: "technician" };
const menuButton = () => screen.getByRole("button", { name: "Menú" });
const openNavigation = () => screen.findByRole("navigation", { name: "Navegación de Técnico" });
const queryNavigation = () => screen.queryByRole("navigation", { name: "Navegación de Técnico" });

function mobileViewport() {
  const desktop = Object.assign(new EventTarget(), { matches: false });
  const darkTheme = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal("matchMedia", (query: string) => query === "(min-width: 48rem)" ? desktop : darkTheme);
  return (matches: boolean) => act(() => {
    desktop.matches = matches;
    desktop.dispatchEvent(new Event("change"));
  });
}

afterEach(() => vi.unstubAllGlobals());

it("overlays one role menu outside the header and closes with Escape, the close button or a destination", async () => {
  mobileViewport();
  const router = createMemoryRouter([{
    path: "*",
    element: <DefaultLayout><WorkspaceSidebar user={userProfile} showDesktopProfile /></DefaultLayout>,
  }], { initialEntries: ["/agenda"] });
  render(<RouterProvider router={router} />);
  const user = userEvent.setup();
  const header = within(screen.getByRole("banner"));
  expect(menuButton()).toAppearBefore(header.getByRole("link", { name: "Omega FYAG, inicio" }));
  expect(header.getByRole("button", { name: "Elegir tema" })).toBeInTheDocument();
  expect(header.getByRole("button", { name: "Menú" })).toBe(menuButton());
  expect(menuButton()).toHaveAttribute("aria-haspopup", "dialog");
  expect(menuButton()).toHaveAttribute("aria-expanded", "false");
  expect(menuButton()).toHaveTextContent(/^$/);
  expect(header.queryByText("Menú")).not.toBeInTheDocument();
  expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  expect(screen.queryByText(userProfile.displayName)).not.toBeInTheDocument();

  const trigger = menuButton();
  await user.click(trigger);
  const drawer = await screen.findByRole("dialog", { name: "Menú" });
  expect(drawer).toHaveAttribute("data-placement", "left");
  const navigation = within(drawer).getByRole("navigation", { name: "Navegación de Técnico" });
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  expect(header.queryByText(userProfile.displayName)).not.toBeInTheDocument();
  expect(within(drawer).queryByText("Menú")).not.toBeInTheDocument();
  expect(within(drawer).getByText(userProfile.displayName)).toBeInTheDocument();
  expect(within(drawer).getByText("Técnico")).toBeInTheDocument();
  expect(drawer.contains(document.activeElement)).toBe(true);
  expect(within(navigation).getByRole("link", { name: "Mi jornada" })).toHaveAttribute("aria-current", "page");
  expect(within(navigation).queryByRole("link", { name: "Clientes" })).not.toBeInTheDocument();

  await user.tab();
  expect(drawer.contains(document.activeElement)).toBe(true);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(menuButton()).toHaveFocus());
  expect(queryNavigation()).not.toBeInTheDocument();

  await user.click(menuButton());
  await user.click(screen.getByRole("button", { name: "Cerrar menú" }));
  await waitFor(() => expect(menuButton()).toHaveFocus());

  await user.click(menuButton());
  const current = router.state.location.key;
  await user.click(within(await openNavigation()).getByRole("link", { name: "Mi jornada" }));
  await waitFor(() => expect(queryNavigation()).not.toBeInTheDocument());
  expect(router.state.location.key).toBe(current);

  await user.click(menuButton());
  await user.click(within(await openNavigation()).getByRole("link", { name: "Mis obras" }));
  await waitFor(() => expect(queryNavigation()).not.toBeInTheDocument());
  expect(router.state.location.pathname).toBe("/jobs");
  expect(router.state.location.search).toBe("?status=en_proceso");
});

it("closes the mobile menu when resizing or navigating outside it, and keeps the desktop sidebar", async () => {
  const setDesktop = mobileViewport();
  const router = createMemoryRouter([{
    path: "*",
    element: <WorkspaceSidebar user={userProfile} showDesktopProfile />,
  }], { initialEntries: ["/agenda"] });
  render(<RouterProvider router={router} />);
  const user = userEvent.setup();
  await user.click(menuButton());
  await openNavigation();

  setDesktop(true);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getAllByRole("navigation")).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "Menú" })).not.toBeInTheDocument();
  const sidebar = within(screen.getByRole("complementary"));
  expect(sidebar.getByText(userProfile.displayName)).toBeInTheDocument();
  expect(sidebar.getByRole("link", { name: "Mis obras" })).toBeInTheDocument();

  setDesktop(false);
  expect(queryNavigation()).not.toBeInTheDocument();
  await user.click(menuButton());
  await openNavigation();

  await act(() => router.navigate("/panel/sheets"));
  await waitFor(() => expect(queryNavigation()).not.toBeInTheDocument());
});

it("removes the header trigger and the mobile menu when the protected outlet is suspended", async () => {
  mobileViewport();
  const runtime = new SessionRuntime();
  const tree = (suspended: boolean) => <MemoryRouter>
    <DefaultLayout>
      <div hidden={suspended}>
        <SessionReadContext.Provider value={{ runtime, suspended }}>
          <WorkspaceSidebar user={userProfile} />
        </SessionReadContext.Provider>
      </div>
    </DefaultLayout>
  </MemoryRouter>;
  const { rerender } = render(tree(false));
  await userEvent.click(menuButton());
  await openNavigation();
  rerender(tree(true));

  expect(screen.queryByRole("button", { name: "Menú", hidden: true })).not.toBeInTheDocument();
  expect(screen.queryByRole("dialog", { hidden: true })).not.toBeInTheDocument();
  expect(screen.queryByRole("navigation", { hidden: true })).not.toBeInTheDocument();
  expect(screen.queryByText(userProfile.displayName)).not.toBeInTheDocument();

  rerender(tree(false));
  expect(menuButton()).toBeInTheDocument();
  expect(queryNavigation()).not.toBeInTheDocument();
});
