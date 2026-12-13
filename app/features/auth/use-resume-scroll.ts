import { useEffect, useLayoutEffect, useRef } from "react";
import type { SessionRuntime } from "./session-runtime";

// Keep only scroll measurements in memory, scoped to this history entry and session.
export function useResumeScroll(runtime: SessionRuntime, scope: string | undefined, suspended: boolean) {
  const workspace = useRef<HTMLDivElement>(null);
  const position = useRef<{ scope: string; top: number; height: number } | undefined>(undefined);

  useEffect(() => {
    if (!scope) return;
    const unsubscribe = runtime.subscribe(() => {
      const next = runtime.snapshot();
      if (next.state === "active" && next.suspended && !position.current && window.scrollY > 0) {
        position.current = { scope, top: window.scrollY, height: document.documentElement.scrollHeight };
      }
    });
    return () => { unsubscribe(); position.current = undefined; };
  }, [runtime, scope]);

  useLayoutEffect(() => {
    const saved = position.current;
    if (suspended || !workspace.current || !saved || saved.scope !== scope) return;
    position.current = undefined;
    const { top } = saved;
    const restore = () => {
      // The browser rounds scrollHeight to whole pixels, but scrollY can be fractional.
      const height = document.documentElement.scrollHeight;
      if (height < window.innerHeight + Math.floor(top)) return false;
      window.scrollTo({ top, behavior: "instant" });
      return height >= saved.height;
    };
    // Job and sheet data may come back after the session. Stop if the user takes over.
    if (restore() || typeof ResizeObserver === "undefined") return;
    const events = new AbortController();
    const observer = new ResizeObserver(() => { if (restore()) stop(); });
    const timer = window.setTimeout(stop, 8000);
    function stop() {
      events.abort();
      observer.disconnect();
      window.clearTimeout(timer);
    }
    for (const event of ["pointerdown", "touchstart", "wheel", "keydown"]) {
      window.addEventListener(event, stop, { passive: true, signal: events.signal });
    }
    observer.observe(workspace.current);
    return stop;
  }, [scope, suspended]);

  return workspace;
}
