import { afterEach, expect, it, vi } from "vitest";
import { SessionRuntime } from "./session-runtime";
import { readSession, type SessionView } from "./session";

vi.mock("./session", () => ({
  logout: vi.fn(),
  readSession: vi.fn(),
  recordActivity: vi.fn(),
}));

const read = vi.mocked(readSession);
const resumed = () => new PageTransitionEvent("pageshow", { persisted: true });

function start() {
  const runtime = new SessionRuntime();
  const stop = runtime.start();
  return { runtime, stop };
}

function view(displayName: string): SessionView {
  return {
    user: { id: 1, displayName, role: "technician" },
    idleExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    expiresAt: new Date(Date.now() + 120_000).toISOString(),
  };
}

function deferredRead() {
  let resolve!: (session: SessionView) => void;
  const promise = new Promise<SessionView>(release => { resolve = release; });
  read.mockReturnValueOnce(promise);
  return { promise, resolve };
}

afterEach(() => {
  read.mockReset();
  localStorage.clear();
});

it("shares a pending foreground verification across resume events and checks again on the next return", async () => {
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const initial = view("Initial user");
  read.mockResolvedValueOnce(initial);
  const { runtime, stop } = start();

  try {
    await vi.waitFor(() => expect(runtime.snapshot()).toMatchObject({ state: "active", suspended: false }));

    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(runtime.snapshot()).toMatchObject({ state: "active", suspended: "checking" });
    expect(read).toHaveBeenCalledTimes(1);

    const pending = deferredRead();
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(resumed());
    window.dispatchEvent(new Event("online"));

    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls[1][0].aborted).toBe(false);
    expect(runtime.snapshot()).toMatchObject({ state: "active", suspended: "checking" });
    const verified = view("Verified user");
    pending.resolve(verified);
    await pending.promise;
    expect(runtime.snapshot()).toEqual({ state: "active", session: verified, suspended: false });

    const next = view("User on next return");
    read.mockResolvedValueOnce(next);
    window.dispatchEvent(new Event("focus"));
    expect(read).toHaveBeenCalledTimes(3);
    await vi.waitFor(() => expect(runtime.snapshot()).toEqual({ state: "active", session: next, suspended: false }));
  } finally {
    stop();
  }
});

it("aborts verification on disconnect and ignores its result after a fresh read starts", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  const initial = view("Initial user");
  read.mockResolvedValueOnce(initial);
  const { runtime, stop } = start();

  try {
    await vi.waitFor(() => expect(runtime.snapshot()).toMatchObject({ state: "active", suspended: false }));
    const interrupted = deferredRead();
    window.dispatchEvent(new Event("focus"));

    online.mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    expect(read.mock.calls[1][0].aborted).toBe(true);
    expect(runtime.snapshot()).toMatchObject({ state: "active", suspended: "offline" });

    const reconnected = deferredRead();
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    window.dispatchEvent(new Event("focus"));

    expect(read).toHaveBeenCalledTimes(3);
    expect(read.mock.calls[2][0].aborted).toBe(false);
    interrupted.resolve(view("Stale result"));
    await interrupted.promise;
    expect(runtime.snapshot()).toMatchObject({ state: "active", suspended: "checking" });

    const verified = { ...initial, user: { ...initial.user, displayName: "Verified after reconnect" } };
    reconnected.resolve(verified);
    await reconnected.promise;
    expect(runtime.snapshot()).toEqual({ state: "active", session: verified, suspended: false, reconnection: 1 });
  } finally {
    stop();
  }
});
