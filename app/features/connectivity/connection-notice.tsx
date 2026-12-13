import { createContext, useSyncExternalStore } from "react";
import { ActionAlert } from "../../components/action-feedback";

export const OfflineRetryNoticeContext = createContext<((visible: boolean) => void) | null>(null);

function subscribe(notify: () => void) {
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
  return () => {
    window.removeEventListener("online", notify);
    window.removeEventListener("offline", notify);
  };
}

export function ConnectionNotice({ offline = false }: { offline?: boolean }) {
  const online = useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
  if (online && !offline) return null;
  return <div className="mb-6">
    <ActionAlert status="warning" title="Sin conexión a internet" role="alert">
      Conéctate a internet para continuar.
    </ActionAlert>
  </div>;
}
