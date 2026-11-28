import { createContext } from "react-router";

type RuntimeSettings = {
  OMEGA_LOGIN_ENABLED?: string;
  OMEGA_API_ORIGIN?: string;
  NODE_ENV?: string;
};

export const runtimeSettingsContext = createContext<RuntimeSettings | undefined>(undefined);

// The document and hydration data carry only the feature mode, never server bindings.
export function loginMode(settings: RuntimeSettings = {
  OMEGA_LOGIN_ENABLED: process.env.OMEGA_LOGIN_ENABLED,
  OMEGA_API_ORIGIN: process.env.OMEGA_API_ORIGIN,
  NODE_ENV: process.env.NODE_ENV,
}) {
  if (settings.OMEGA_LOGIN_ENABLED !== "true") return "disabled";
  if (settings.NODE_ENV !== "development" && !settings.OMEGA_API_ORIGIN) return "unavailable";
  return "enabled";
}
