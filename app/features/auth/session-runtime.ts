import { flushSync } from "react-dom";
import { AppError } from "../../lib/http/errors";
import { logout, readSession, recordActivity, type SessionView } from "./session";
import { sessionErrorMessage } from "./session-errors";

const pendingKey = "omega.logoutPending";
const activityKey = "omega.lastActivityRequest";
const ended = "Tu sesión terminó. Inicia sesión de nuevo para continuar.";
const checking = { state: "checking" } as const;

type SessionLookup = "verification" | "refresh" | "activity";

type Access = typeof checking
  | { state: "anonymous"; message?: string }
  | { state: "active"; session: SessionView; suspended: false | "checking" | "offline"; reconnection?: number }
  | { state: "offline" }
  | { state: "unavailable"; message: string }
  | { state: "logout"; busy: boolean; message: string };

export function sessionIdentity(session: SessionView) {
  return [session.user.id, session.user.role, session.expiresAt].join(":");
}

function deadline(session: SessionView) {
  return Math.min(Date.parse(session.idleExpiresAt), Date.parse(session.expiresAt));
}

// Web Locks serialize mutations between tabs sharing the same host-only cookie.
function exclusive<T>(name: string, action: () => Promise<T>) {
  return navigator.locks ? navigator.locks.request(name, action) : action();
}

export class SessionRuntime {
  private access: Access = checking;
  private listeners = new Set<() => void>();
  private request?: { controller: AbortController; kind: SessionLookup };
  private timer?: ReturnType<typeof setTimeout>;
  private channel?: BroadcastChannel;
  private loggingOut = false;
  private storageReady = false;
  private wasActive = false;
  private disconnectedSession?: SessionView;
  private reconnectionCount = 0;

  snapshot = () => this.access;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private show(access: Access) {
    clearTimeout(this.timer);
    if (access.state === "active") {
      this.wasActive = true;
      const remaining = deadline(access.session) - Date.now();
      if (remaining <= 0) return this.expire();
      this.timer = setTimeout(() => this.expire(), remaining);
      if (access.suspended === "offline" && this.access.state === "active" &&
          sessionIdentity(this.access.session) === sessionIdentity(access.session)) {
        this.disconnectedSession ??= this.access.session;
      }
    } else {
      this.disconnectedSession = undefined;
    }
    this.access = access;
    this.listeners.forEach(listener => listener());
  }

  private expire(): void {
    this.request?.controller.abort();
    this.show({ state: "anonymous", message: ended });
  }

  private pendingLogout() {
    // Only the intent is durable. Cookies, profiles, drafts and deadlines are never copied to storage.
    return localStorage.getItem(pendingKey) !== null;
  }

  private suspend = (reason: "checking" | "offline" = "checking") => {
    this.request?.controller.abort();
    if (this.access.state === "active") this.show({ state: "active", session: this.access.session, suspended: reason });
  };

  private async lookup(kind: SessionLookup) {
    this.request?.controller.abort();
    const controller = new AbortController();
    const request = { controller, kind };
    this.request = request;
    const activity = kind === "activity";
    try {
      const session = await (activity ? recordActivity : readSession)(controller.signal);
      if (controller.signal.aborted || this.pendingLogout()) return;
      const suspended = !navigator.onLine ? "offline" : document.hidden ? "checking" : false;
      const disconnected = this.disconnectedSession;
      const sameSession = disconnected && sessionIdentity(disconnected) === sessionIdentity(session)
        && deadline(disconnected) > Date.now();
      const reconnection = !suspended && !activity && sameSession ? ++this.reconnectionCount : undefined;
      if (!sameSession || !suspended) this.disconnectedSession = undefined;
      this.show({ state: "active", session, suspended, ...(reconnection === undefined ? {} : { reconnection }) });
      if (activity) this.channel?.postMessage("changed");
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof AppError && error.code === "SESSION_REQUIRED") {
        this.show({ state: "anonymous", message: this.wasActive ? ended : undefined });
      } else {
        this.show({ state: "unavailable", message: sessionErrorMessage(error, "browser") });
      }
    } finally {
      if (this.request === request) this.request = undefined;
    }
  }

  verify = () => this.verifySession();

  private async verifySession(reusePending = false) {
    // Opening a private workspace requires reliable logout coordination, even after a reload.
    if (!this.storageReady) {
      try {
        localStorage.setItem("omega.storageCheck", "1");
        localStorage.removeItem("omega.storageCheck");
        this.storageReady = true;
      } catch {
        this.show({ state: "unavailable", message: "Permite el almacenamiento de Omega en tu navegador y vuelve a intentarlo." });
        return;
      }
    }
    if (this.pendingLogout()) return this.finishLogout();
    if (!navigator.onLine) return this.offline();
    if (document.hidden) return this.suspend();
    // Multiple browser events can describe the same return to the foreground.
    if (reusePending && this.request?.kind === "verification" && !this.request.controller.signal.aborted &&
        (this.access.state !== "active" || Date.now() < deadline(this.access.session))) return;
    if (this.access.state === "offline") this.show(checking);
    this.suspend();
    await this.lookup("verification");
  }

  confirmLogin = async () => {
    await this.verify();
    if (this.access.state === "active") this.channel?.postMessage("login");
  };

  private offline = () => {
    this.suspend("offline");
    if (this.access.state === "checking" || this.access.state === "unavailable") this.show({ state: "offline" });
  };

  onNavigation() {
    if (this.access.state === "active" && !this.request) void this.verify();
  }

  private interaction = (event: Event) => {
    if (!event.isTrusted || this.access.state !== "active" || this.access.suspended ||
        document.hidden || !navigator.onLine || this.request || this.pendingLogout()) return;
    if (deadline(this.access.session) <= Date.now()) return this.expire();
    if (event.target instanceof Element && event.target.closest("[data-logout]")) return;
    const recent = () => Date.now() - Number(localStorage.getItem(activityKey)) < 60_000;
    if (recent()) return;
    void exclusive(activityKey, async () => {
      if (recent() || this.access.state !== "active" || this.access.suspended || document.hidden || this.pendingLogout()) return;
      if (deadline(this.access.session) <= Date.now()) return this.expire();
      localStorage.setItem(activityKey, String(Date.now()));
      await this.lookup("activity");
    });
  };

  signOut = () => {
    if (!this.storageReady) return this.verify();
    localStorage.setItem(pendingKey, "1");
    return this.finishLogout();
  };

  private holdLogout(busy: boolean) {
    this.request?.controller.abort();
    this.show({ state: "logout", busy, message: busy ? "Cerrando sesión…" :
      "No se ha confirmado el cierre de sesión. Vuelve a intentarlo. Si estás sin conexión, Omega lo intentará al reconectarse." });
  }

  private async finishLogout() {
    if (this.loggingOut) return;
    this.loggingOut = true;
    this.holdLogout(true);
    try {
      await exclusive(pendingKey, async () => {
        if (this.pendingLogout()) {
          await logout(new AbortController().signal);
          localStorage.removeItem(pendingKey);
        }
        this.wasActive = false;
        this.show({ state: "anonymous", message: "Cerraste sesión." });
      });
    } catch {
      this.holdLogout(false);
    } finally {
      this.loggingOut = false;
    }
  }

  start() {
    const events = new AbortController();
    const options = { signal: events.signal };
    const resume = () => { void this.verifySession(true); };
    if (typeof BroadcastChannel !== "undefined") {
      this.channel = new BroadcastChannel("omega.session");
      this.channel.onmessage = event => {
        if (!this.storageReady || this.pendingLogout()) return;
        if (event.data === "login") void this.verify();
        else if (event.data === "changed" && !document.hidden && navigator.onLine && this.access.state === "active")
          void this.lookup("refresh");
      };
    }
    window.addEventListener("storage", event => {
      if (event.key !== pendingKey) return;
      if (this.pendingLogout()) this.holdLogout(false);
      else {
        this.wasActive = false;
        this.request?.controller.abort();
        this.show({ state: "anonymous", message: "Cerraste sesión." });
      }
    }, options);
    for (const event of ["pointerdown", "keydown", "input", "popstate"])
      window.addEventListener(event, this.interaction, options);
    window.addEventListener("omega:session-required", () => this.expire(), options);
    window.addEventListener("offline", this.offline, options);
    window.addEventListener("online", resume, options);
    const maskBeforeSnapshot = () => flushSync(() => navigator.onLine ? this.suspend() : this.offline());
    window.addEventListener("pagehide", maskBeforeSnapshot, options);
    window.addEventListener("pageshow", event => { if (event.persisted) resume(); }, options);
    window.addEventListener("focus", resume, options);
    document.addEventListener("visibilitychange", () => document.hidden ? maskBeforeSnapshot() : resume(), options);
    queueMicrotask(() => { if (!events.signal.aborted) resume(); });
    return () => {
      events.abort();
      this.channel?.close();
      this.request?.controller.abort();
      clearTimeout(this.timer);
    };
  }
}
