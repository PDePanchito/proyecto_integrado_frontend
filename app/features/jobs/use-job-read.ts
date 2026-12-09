import { useContext, useLayoutEffect, useState } from "react";
import { UNSAFE_DataRouterContext, useLocation, useNavigation } from "react-router";
import { SessionReadContext } from "../auth/session-boundary";

type Read<T, E> =
  | { state: "loading"; slow: boolean }
  | { state: "ready"; result: T }
  | ({ state: "error" } & E);

export function useJobRead<T, E>(request: ((signal: AbortSignal) => Promise<T>) | undefined, describeError: (error: unknown) => E) {
  const { router } = useContext(UNSAFE_DataRouterContext)!;
  const session = useContext(SessionReadContext);
  const runtime = session?.runtime;
  const pending = useNavigation().state !== "idle";
  const paused = pending || session?.suspended;
  const locationKey = useLocation().key;
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<{ attempt: number; value: Read<T, E> }>();
  useLayoutEffect(() => {
    if (paused) {
      setSettled(undefined);
      return;
    }
    if (!request) return;
    const controller = new AbortController();
    const { signal } = controller;
    const notice = setTimeout(() => setSettled({ attempt, value: { state: "loading", slow: true } }), 4_000);
    const cancel = () => {
      controller.abort();
      clearTimeout(notice);
    };
    // Router and session notifications can invalidate a request before React commits.
    const unsubscribe = router.subscribe(({ location, navigation }) => {
      if (navigation.state !== "idle" || location.key !== locationKey) cancel();
    });
    const unsubscribeSession = runtime?.subscribe(() => {
      const access = runtime.snapshot();
      if (access.state !== "active") cancel();
      else if (access.suspended) {
        cancel();
        // Restart even if React batches a fast verification with the suspension.
        setAttempt(n => n + 1);
      }
    });
    void request(signal).then(
      result => {
        if (!signal.aborted) setSettled({ attempt, value: { state: "ready", result } });
      },
      error => {
        if (!signal.aborted) setSettled({ attempt, value: { state: "error", ...describeError(error) } });
      },
    ).finally(() => clearTimeout(notice));
    return () => {
      unsubscribe();
      unsubscribeSession?.();
      cancel();
    };
  }, [attempt, request, describeError, paused, runtime, router, locationKey]);
  const read: Read<T, E> = !paused && settled?.attempt === attempt ? settled.value : { state: "loading", slow: false };
  return { read, pending, retry: () => setAttempt(n => n + 1) };
}
