import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ConnectionNotice } from "../app/features/connectivity/connection-notice";

afterEach(() => vi.restoreAllMocks());

it("shows a recovery step when the browser loses its connection and clears it after reconnecting", () => {
  const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(true);
  render(<ConnectionNotice />);
  expect(screen.queryByRole("alert")).toBeNull();
  online.mockReturnValue(false);
  act(() => window.dispatchEvent(new Event("offline")));
  expect(screen.getByRole("alert")).toHaveTextContent("Sin conexión a internet");
  expect(screen.getByRole("alert")).toHaveTextContent("Conéctate a internet para continuar.");
  online.mockReturnValue(true);
  act(() => window.dispatchEvent(new Event("online")));
  expect(screen.queryByRole("alert")).toBeNull();
});

it("shows the notice when the app mounts offline", () => {
  vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  render(<ConnectionNotice />);
  expect(screen.getByRole("alert")).toBeVisible();
});
