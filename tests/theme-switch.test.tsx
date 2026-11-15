import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { ThemeSwitch } from "../components/theme-switch";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  document.documentElement.removeAttribute("class");
  document.documentElement.removeAttribute("data-theme");
});

it("follows a dark device preference and remembers an explicit light choice", async () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: true, addEventListener() {}, removeEventListener() {},
  }));
  const user = userEvent.setup();
  const first = render(<ThemeSwitch />);
  expect(document.documentElement).toHaveAttribute("data-theme", "dark");
  await user.click(screen.getByRole("button", { name: "Elegir tema" }));
  await user.click(screen.getByText("Tema claro"));
  expect(document.documentElement).toHaveAttribute("data-theme", "light");
  first.unmount();
  render(<ThemeSwitch />);
  expect(document.documentElement).toHaveAttribute("data-theme", "light");
  await user.click(screen.getByRole("button", { name: "Elegir tema" }));
  await user.click(screen.getByText("Usar tema del dispositivo"));
  expect(document.documentElement).toHaveAttribute("data-theme", "dark");
});
