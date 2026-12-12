import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { SessionReadContext } from "../auth/session-boundary";
import { AppError } from "../../lib/http/errors";

export function fileMessage(error: unknown) {
  return error instanceof AppError ? error.message : "No pudimos completar la operación. Revisa tu conexión y vuelve a intentarlo.";
}

// Mutations are explicit; suspension cancels them and never starts an automatic retry.
export function useFileAction() {
  const access = useContext(SessionReadContext);
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const cancel = useCallback(() => { pending.current?.abort(); pending.current = null; setBusy(false); }, []);
  useEffect(() => {
    const unsubscribe = access?.runtime.subscribe(() => {
      const state = access.runtime.snapshot();
      if (state.state !== "active" || state.suspended) cancel();
    });
    return () => { unsubscribe?.(); pending.current?.abort(); pending.current = null; };
  }, [access?.runtime, cancel]);
  async function run<T>(operation: (signal: AbortSignal) => Promise<T>, success: (value: T) => void, failure: (error: unknown) => void) {
    const state = access?.runtime.snapshot();
    if (pending.current || access?.suspended || (state && (state.state !== "active" || state.suspended))) return;
    const controller = new AbortController();
    pending.current = controller; setBusy(true);
    try {
      const result = await operation(controller.signal);
      if (!controller.signal.aborted) success(result);
    } catch (error) {
      if (!controller.signal.aborted) failure(error);
    } finally {
      if (pending.current === controller) { pending.current = null; setBusy(false); }
    }
  }
  return { run, cancel, busy, suspended: Boolean(access?.suspended), disabled: busy || Boolean(access?.suspended) };
}
