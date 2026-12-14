import {
  type LoaderFunctionArgs,
  type ShouldRevalidateFunctionArgs,
  isRouteErrorResponse,
  data,
  useLoaderData,
  useMatch,
  Link,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useRouteError,
} from "react-router";
import { I18nProvider } from "react-aria-components";

import { DefaultLayout } from "../components/default-layout";

import { SessionBoundary } from "./features/auth/session-boundary";
import { passwordRecoveryPath } from "./features/auth/password-recovery-link";
import { loginMode, runtimeSettingsContext } from "./features/auth/session.server";
import "./tailwind.css";

export const headers = () => ({ "Cache-Control": "private, no-store" });

export function loader({ request, context }: LoaderFunctionArgs) {
  const mode = loginMode(context.get(runtimeSettingsContext));
  if (mode === "disabled" && /^\/(panel|clients|suppliers|items|search|jobs|agenda|recuperar-contrasena)(\/|$)/.test(new URL(request.url).pathname)) {
    throw new Response(null, { status: 404, headers: headers() });
  }
  return data(mode, { headers: headers() });
}

export function shouldRevalidate({ currentUrl, nextUrl, formMethod, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) {
  // Agenda URL state belongs to the bounded API read, not the root configuration loader.
  // Keep explicit revalidation and form submissions on the default path.
  if (/^\/agenda\/?$/.test(currentUrl.pathname) && /^\/agenda\/?$/.test(nextUrl.pathname) &&
    (currentUrl.search !== nextUrl.search || currentUrl.hash !== nextUrl.hash) && formMethod === undefined) return false;
  // Register queries belong to the client-side read and its deadline, including on history traversal.
  if (currentUrl.pathname.replace(/\/$/, "") === nextUrl.pathname.replace(/\/$/, "") &&
    /^\/(jobs|items|suppliers)\/?$/.test(currentUrl.pathname) &&
    currentUrl.search !== nextUrl.search && formMethod === undefined) return false;
  return defaultShouldRevalidate;
}

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html className="omega-theme" lang="es-CL" suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="theme-color" content="#001c38" />
        <link rel="manifest" href="/manifest.webmanifest" />
        <link rel="icon" href="/icons/omega-192.png" type="image/png" />
        <link rel="apple-touch-icon" href="/icons/omega-180.png" />
        <Meta />
        <Links />
      </head>
      <body>
        <I18nProvider locale="es-CL">{children}</I18nProvider>
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  const mode = useLoaderData<typeof loader>();
  const isRecovery = useMatch(passwordRecoveryPath) !== null;
  return (
    <DefaultLayout showConnectionNotice={mode !== "enabled"}>
      {mode === "enabled" && (isRecovery ? <Outlet /> : <SessionBoundary />)}
      {mode === "disabled" && <Outlet />}
      {mode === "unavailable" && <h1>El acceso a Omega no está disponible. Contacta a la persona administradora.</h1>}
    </DefaultLayout>
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  const missing = (isRouteErrorResponse(error) || error instanceof Response) && error.status === 404;
  const title = missing ? "Página no encontrada" : "No se pudo cargar la página";
  return (
    <DefaultLayout>
      <title>{`${title} · Omega`}</title>
      <h1 className="text-3xl font-semibold">{title}</h1>
      <p className="my-3 text-muted">{missing ? "Revisa la dirección o vuelve al inicio." : "Vuelve al inicio e intenta abrir la página otra vez."}</p>
      <Link className="inline-flex min-h-11 items-center text-accent underline" to="/">Volver al inicio</Link>
    </DefaultLayout>
  );
}
