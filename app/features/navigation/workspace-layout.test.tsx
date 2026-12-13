import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import type { SessionView } from "../auth/session";
import { WorkspaceLayout } from "./workspace-layout";

const session: SessionView = {
  user: { id: 1, displayName: "Persona de prueba", role: "warehouse" },
  idleExpiresAt: "2030-01-01T01:00:00Z",
  expiresAt: "2030-01-01T08:00:00Z",
};

function layout(label?: string) {
  return <MemoryRouter>
    <WorkspaceLayout session={session} focusKey="/" screen={label ? { label, description: "Descripción" } : undefined} />
  </MemoryRouter>;
}

it.each([
  ["Obra", "Obra", true],
  ["Clientes", "Clientes", true],
  [undefined, "Acceso restringido", true],
  ["Movimientos", "Movimientos", false],
  ["Correcciones", "Correcciones", false],
  ["Registros autorizados", "Registros autorizados", false],
] as const)("sets the width cap for %s (rendered heading %s)", (label, title, fits) => {
  render(layout(label));
  const heading = screen.getByRole("heading", { level: 1, name: title });
  const estimatedEm = Number(heading.style.getPropertyValue("--longest-word-em"));
  expect(estimatedEm).toBeGreaterThan(0);
  expect(estimatedEm * 60 <= 283).toBe(fits);
  expect(heading).toHaveClass(
    "hyphens-manual",
    "break-normal",
    "text-[length:min(1.875rem,calc(100cqi/var(--longest-word-em)))]",
  );
});

it("keeps the initial estimate when the browser cannot observe or measure the probe", () => {
  vi.stubGlobal("ResizeObserver", undefined);
  try {
    render(layout("Obra"));
    const heading = screen.getByRole("heading", { name: "Obra" });
    expect(Number(heading.style.getPropertyValue("--longest-word-em"))).toBeCloseTo(2.09);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("uses the browser's intrinsic width and remeasures when the probe resizes", () => {
  const observe = vi.fn();
  const disconnect = vi.fn();
  let onResize: () => void = () => {};
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { onResize = callback; }
    observe = observe;
    disconnect = disconnect;
  });
  let width = 276;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 0, width, 100));
  const font = document.createElement("style");
  font.textContent = "span { font-size: 60px; }";
  document.head.append(font);
  try {
    const { container, unmount } = render(layout());
    const heading = screen.getByRole("heading", { name: "Acceso restringido" });
    const probe = container.querySelector('[aria-hidden="true"] > span');
    expect(probe).toHaveTextContent("Acceso restringido");
    expect(observe).toHaveBeenCalledWith(probe);
    expect(heading.style.getPropertyValue("--longest-word-em")).toBe("4.6");

    width = 294;
    onResize();
    expect(heading.style.getPropertyValue("--longest-word-em")).toBe("4.9");
    unmount();
    expect(disconnect).toHaveBeenCalledOnce();
  } finally {
    font.remove();
    vi.unstubAllGlobals();
  }
});

it("restores heading focus without scrolling when the same screen resumes", () => {
  const focus = vi.spyOn(HTMLElement.prototype, "focus");
  const workspace = (focusKey: string, focusHeading: boolean) => <MemoryRouter>
    <WorkspaceLayout session={session} focusKey={focusKey} focusHeading={focusHeading}
      screen={{ label: "Obra", description: "Descripción" }} />
  </MemoryRouter>;
  const { rerender } = render(workspace("/jobs/1", true));
  expect(focus).toHaveBeenLastCalledWith({ preventScroll: false });
  expect(screen.getByRole("heading", { level: 1, name: "Obra" })).toHaveFocus();

  focus.mockClear();
  rerender(workspace("/jobs/1", false));
  expect(focus).not.toHaveBeenCalled();
  rerender(workspace("/jobs/1", true));
  expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });

  rerender(workspace("/jobs/2", true));
  expect(focus).toHaveBeenLastCalledWith({ preventScroll: false });
});
