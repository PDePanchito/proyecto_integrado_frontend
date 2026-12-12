import { index, route, type RouteConfig } from "@react-router/dev/routes";

export default [
  index("routes/_index.tsx"),
  route("clients/:clientId?/:action?", "features/clients/client-route.tsx"),
  route("suppliers/:supplierId?/:action?", "features/suppliers/supplier-route.tsx"),
  route("items/:itemId?/:action?", "features/items/item-route.tsx"),
  route("search", "features/items/item-search-route.tsx"),
  route("jobs/:jobId?/:action?", "features/jobs/job-route.tsx"),
  route("agenda", "features/jobs/agenda-route.tsx"),
  route("panel/:section", "features/navigation/protected-route.tsx"),
  ...(process.env.NODE_ENV === "development" && process.env.OMEGA_LOGIN_ENABLED !== "true"
    ? [route("vista-previa/:role/:section?", "features/navigation/preview-route.tsx")]
    : []),
] satisfies RouteConfig;
