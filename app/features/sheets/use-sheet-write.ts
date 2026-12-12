import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { SessionReadContext } from "../auth/session-boundary";

export function useSheetWrite() {
  const access = useContext(SessionReadContext);
  const pending = useRef<{ controller: AbortController; interrupted: () => void } | null>(null);
  const [busy, setBusy] = useState(false);
  const cancel = useCallback(() => { pending.current?.controller.abort(); pending.current = null; setBusy(false); }, []);
  useEffect(() => {
    const unsubscribe = access?.runtime.subscribe(() => {
      const state = access.runtime.snapshot();
      if (state.state !== "active" || state.suspended) {
        const previous = pending.current; pending.current = null;
        previous?.controller.abort(); setBusy(false);
        if (state.state === "active") previous?.interrupted();
      }
    });
    return () => { unsubscribe?.(); pending.current?.controller.abort(); pending.current = null; };
  }, [access?.runtime]);
  async function run<T>(operation: (signal: AbortSignal) => Promise<T>, success: (value: T) => void,
    failure: (error: unknown) => void, interrupted: () => void) {
    const state = access?.runtime.snapshot();
    if (pending.current || access?.suspended || (state && (state.state !== "active" || state.suspended))) return;
    const controller = new AbortController(); pending.current = { controller, interrupted }; setBusy(true);
    try { const result = await operation(controller.signal); if (!controller.signal.aborted) success(result); }
    catch (error) { if (!controller.signal.aborted) failure(error); }
    finally { if (pending.current?.controller === controller) { pending.current = null; setBusy(false); } }
  }
  return { run, cancel, busy, suspended: Boolean(access?.suspended), disabled: busy || Boolean(access?.suspended) };
}
