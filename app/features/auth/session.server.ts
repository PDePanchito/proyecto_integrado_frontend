// The document and React Router hydration data carry only the feature configuration.
export function loginMode() {
  if (process.env.OMEGA_LOGIN_ENABLED !== "true") return "disabled";
  if (process.env.NODE_ENV !== "development" && !process.env.OMEGA_API_ORIGIN) return "unavailable";
  return "enabled";
}
