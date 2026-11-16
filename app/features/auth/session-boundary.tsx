import { Button } from "@heroui/react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Navigate, Outlet, useLocation } from "react-router";
import { LoginForm } from "./session-entry";
import { SessionRuntime } from "./session-runtime";

export function SessionBoundary() {
  const [runtime] = useState(() => new SessionRuntime());
  const access = useSyncExternalStore(runtime.subscribe, runtime.snapshot, runtime.snapshot);
  const { pathname } = useLocation();
  const previousPath = useRef(pathname);
  useEffect(() => {
    if (previousPath.current !== pathname && previousPath.current !== "/") runtime.onNavigation();
    previousPath.current = pathname;
  }, [pathname, runtime]);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => runtime.start(), [runtime]);
  useEffect(() => { heading.current?.focus(); }, [access.state]);

  if (access.state === "active") {
    const { session, suspended } = access;
    return <>
      <div hidden={suspended} key={session.user.id + ":" + session.user.role + ":" + session.expiresAt}>
        <Outlet context={session} />
      </div>
      {suspended && <p role="status">Comprobando tu sesión. Necesitas conexión para continuar.</p>}
      <Button data-logout className="mt-5 min-h-11" variant="secondary" onPress={() => void runtime.signOut()}>Cerrar sesión</Button>
    </>;
  }
  if (access.state === "anonymous" && access.message && pathname !== "/") return <Navigate to="/" replace />;
  const title = { anonymous: "Iniciar sesión", checking: "Comprobando tu sesión", unavailable: "Sesión sin verificar", logout: "Cierre de sesión" }[access.state];
  return <section className="mx-auto max-w-md rounded-2xl border border-separator bg-surface p-5 sm:p-8">
    <p className="mb-2 text-sm font-semibold text-muted">Frío y Agroindustria</p>
    <h1 className="text-3xl font-semibold tracking-tight" ref={heading} tabIndex={-1}>{title}</h1>
    {access.state === "checking" && <noscript>Activa JavaScript para comprobar tu sesión.</noscript>}
    {"message" in access && access.message && <p className="mt-4" role="status">{access.message}</p>}
    {access.state === "anonymous" && <LoginForm confirm={runtime.confirmLogin} />}
    {(access.state === "unavailable" || access.state === "logout") &&
      <Button className="mt-4 min-h-11" isDisabled={access.state === "logout" && access.busy}
        onPress={() => void runtime.verify()}>Volver a intentar</Button>}
    {access.state === "unavailable" && <Button className="mt-4 min-h-11" variant="secondary" onPress={() => void runtime.signOut()}>Cerrar sesión</Button>}
  </section>;
}
