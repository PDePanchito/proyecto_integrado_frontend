import { index, route, type RouteConfig } from "@react-router/dev/routes";

export default [
  index("routes/_index.tsx"),
  ...(process.env.NODE_ENV === "development"
    ? [route("vista-previa/:role/:section?", "features/navigation/preview-route.tsx")]
    : []),
] satisfies RouteConfig;
