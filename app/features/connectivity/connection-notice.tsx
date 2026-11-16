import { Alert } from "@heroui/react";
import { useSyncExternalStore } from "react";

function subscribe(notify: () => void) {
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
  return () => {
    window.removeEventListener("online", notify);
    window.removeEventListener("offline", notify);
  };
}

export function ConnectionNotice() {
  const online = useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
  if (online) return null;
  return (
    <Alert status="warning" role="alert" className="mb-6">
      <Alert.Indicator />
      <Alert.Content>
        <Alert.Title>Sin conexión a internet</Alert.Title>
        <Alert.Description>Para continuar, conéctate a una red y vuelve a intentar la operación.</Alert.Description>
      </Alert.Content>
    </Alert>
  );
}
