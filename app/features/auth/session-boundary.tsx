import { Button, Spinner } from "@heroui/react";
import { createContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Navigate, Outlet, useLocation } from "react-router";
import { ActionAlert, ActionFeedback, useNotify } from "../../components/action-feedback";
import { ConnectionNotice, OfflineRetryNoticeContext } from "../connectivity/connection-notice";
import { LoginForm } from "./session-entry";
import { SessionRuntime, sessionIdentity } from "./session-runtime";
import { useResumeScroll } from "./use-resume-scroll";

export const SessionReadContext = createContext<{ runtime: SessionRuntime; suspended: boolean } | null>(null);

function SessionLoading({ checking = false }: { checking?: boolean }) {
  return <div role="status" className="flex min-h-64 flex-col items-center justify-center gap-4 rounded-2xl border border-separator bg-surface p-6">
    <Spinner aria-hidden="true" className="motion-reduce:animate-none" />
    <p className="text-sm font-medium text-muted">{checking ? "Verificando tu sesión…" : "Cargando…"}</p>
  </div>;
}

function ConnectionRestoredToast({ reconnection }: { reconnection?: number }) {
  const notify = useNotify();
  const announced = useRef<number>(undefined);
  useEffect(() => {
    if (reconnection === undefined || announced.current === reconnection) return;
    announced.current = reconnection;
    notify("success", "Conexión restablecida");
  }, [notify, reconnection]);
  return null;
}

export function SessionBoundary() {
  const [runtime] = useState(() => new SessionRuntime());
  const [offlineRetryVisible, setOfflineRetryVisible] = useState(false);
  const access = useSyncExternalStore(runtime.subscribe, runtime.snapshot, runtime.snapshot);
  const { pathname, key } = useLocation();
  const previousPath = useRef(pathname);
  useEffect(() => {
    if (previousPath.current !== pathname && previousPath.current !== "/") runtime.onNavigation();
    previousPath.current = pathname;
  }, [pathname, runtime]);
  const sessionKey = access.state === "active" ? sessionIdentity(access.session) : undefined;
  const workspace = useResumeScroll(runtime, sessionKey && sessionKey + ":" + key,
    access.state !== "active" || Boolean(access.suspended));
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => runtime.start(), [runtime]);
  useEffect(() => { heading.current?.focus(); }, [access.state]);

  let content: ReactNode;
  if (access.state === "active") {
    const { session, suspended, reconnection } = access;
    content = <>
      <div ref={workspace} hidden={Boolean(suspended)} key={sessionKey}>
        <SessionReadContext.Provider value={{ runtime, suspended: Boolean(suspended) }}>
          <ActionFeedback suspended={Boolean(suspended)}>
            <Outlet context={session} />
            <ConnectionRestoredToast reconnection={reconnection} />
          </ActionFeedback>
        </SessionReadContext.Provider>
      </div>
      {suspended === "checking" && <SessionLoading checking />}
      <Button data-logout className="mt-5 min-h-11" variant="secondary" onPress={() => void runtime.signOut()}>Cerrar sesión</Button>
    </>;
  } else if (access.state === "checking") {
    content = <>
      <SessionLoading />
      <noscript>Activa JavaScript para comprobar tu sesión.</noscript>
    </>;
  } else if (access.state !== "offline") {
    if (access.state === "anonymous" && access.message && pathname !== "/") return <Navigate to="/" replace />;
    const title = { anonymous: "Iniciar sesión", unavailable: "Sesión sin verificar", logout: "Cierre de sesión" }[access.state];
    content = <section className="mx-auto max-w-md rounded-2xl border border-separator bg-surface p-5 sm:p-8">
      <p className="mb-2 text-sm font-semibold text-muted">Frío y Agroindustria</p>
      <h1 className="text-3xl font-semibold tracking-tight" ref={heading} tabIndex={-1}>{title}</h1>
      {"message" in access && access.message && <div className="mt-4"><ActionAlert status="warning">{access.message}</ActionAlert></div>}
      {access.state === "anonymous" && <LoginForm confirm={runtime.confirmLogin} />}
      {(access.state === "unavailable" || access.state === "logout") &&
        <Button className="mt-4 min-h-11" isDisabled={access.state === "logout" && access.busy}
          onPress={() => void runtime.verify()}>Volver a intentar</Button>}
      {access.state === "unavailable" && <Button className="mt-4 min-h-11" variant="secondary" onPress={() => void runtime.signOut()}>Cerrar sesión</Button>}
    </section>;
  }

  const offline = access.state === "offline" || (access.state === "active" && access.suspended === "offline");
  return <OfflineRetryNoticeContext.Provider value={setOfflineRetryVisible}>
    {!offlineRetryVisible && <ConnectionNotice offline={offline} />}
    {content}
  </OfflineRetryNoticeContext.Provider>;
}
