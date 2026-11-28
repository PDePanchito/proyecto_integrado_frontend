import { createRequestHandler, RouterContextProvider } from "react-router";
import { runtimeSettingsContext } from "../app/features/auth/session.server";
import { proxyApi, type WorkerSettings } from "./api-proxy";

const handleRouter = createRequestHandler(
  // React Router supplies this virtual module during the Vite build.
  // eslint-disable-next-line import/no-unresolved
  () => import("virtual:react-router/server-build"),
  import.meta.env.MODE,
);

export default {
  fetch(request: Request, env: WorkerSettings) {
    if (new URL(request.url).pathname.startsWith("/api/")) return proxyApi(request, env);
    const context = new RouterContextProvider();
    context.set(runtimeSettingsContext, env);
    return handleRouter(request, context);
  },
};
