import { useContext, useLayoutEffect, useState } from "react";
import { UNSAFE_DataRouterContext, useLocation, useNavigation } from "react-router";
import { AppError } from "../../lib/http/errors";
import { SessionReadContext } from "../auth/session-boundary";

type Read<T, E> =
  | { state: "loading"; slow: boolean }
  | { state: "ready"; result: T }
  | ({ state: "error" } & E);

type Request<T> = (signal: AbortSignal) => Promise<T>;

export function useJobRead<T, E>(
  request: Request<T> | undefined,
  describeError: (error: unknown) => E,
  retryInterruptedRead = false,
) {
  const { router } = useContext(UNSAFE_DataRouterContext)!;
  const session = useContext(SessionReadContext);
  const runtime = session?.runtime;
  const pending = useNavigation().state !== "idle";
  const paused = pending || session?.suspended;
  const locationKey = useLocation().key;
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<{ attempt: number; request: Request<T>; value: Read<T, E> }>();
  const [interruption, setInterruption] = useState<"waiting" | "queued">();
  const waitingForRetry = interruption === "waiting";
  const access = runtime?.snapshot();
  const offline = access?.state === "active" && access.suspended === "offline";
  useLayoutEffect(() => {
    if (paused) {
      setSettled(undefined);
      return;
    }
    if (!request || waitingForRetry) return;
    setInterruption(undefined);
    const controller = new AbortController();
    const { signal } = controller;
    let mayBeOfflineFailure = true;
    const notice = setTimeout(() => setSettled({ attempt, request, value: { state: "loading", slow: true } }), 4_000);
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
        if (retryInterruptedRead && access.suspended === "offline" && mayBeOfflineFailure)
          setInterruption("waiting");
        cancel();
        // Restart even if React batches a fast verification with the suspension.
        setAttempt(n => n + 1);
      }
    });
    void request(signal).then(
      result => {
        mayBeOfflineFailure = false;
        if (!signal.aborted) setSettled({ attempt, request, value: { state: "ready", result } });
      },
      error => {
        if (!signal.aborted) {
          mayBeOfflineFailure = error instanceof AppError && error.code === "NETWORK";
          setSettled({ attempt, request, value: { state: "error", ...describeError(error) } });
        }
      },
    ).finally(() => clearTimeout(notice));
    return () => {
      unsubscribe();
      unsubscribeSession?.();
      cancel();
    };
  }, [attempt, request, describeError, paused, runtime, router, locationKey, retryInterruptedRead, waitingForRetry]);
  // Keep the settled read tied to the request that produced it so a changed query (q, isActive, page or id)
  // shows loading instead of the previous answer while the new read is pending.
  const read: Read<T, E> = !paused && settled?.attempt === attempt && settled.request === request
    ? settled.value : { state: "loading", slow: false };
  return {
    read, pending, offline, interrupted: interruption !== undefined,
    retry: () => {
      if (waitingForRetry) setInterruption("queued");
      setAttempt(n => n + 1);
    },
  };
}
