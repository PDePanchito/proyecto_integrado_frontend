import { Alert, Toast } from "@heroui/react";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode, type Ref } from "react";

type Notify = (variant: "success" | "danger", title: string) => void;
const NotifyContext = createContext<Notify>(() => undefined);
export const useNotify = () => useContext(NotifyContext);

// Keep the queue inside the authenticated session. Never replay another user's feedback.
export function ActionFeedback({ children, suspended }: { children: ReactNode; suspended: boolean }) {
  const [queue] = useState(() => new Toast.Queue({ exitDuration: 0 }));
  useEffect(() => () => queue.destroy(), [queue]);
  useEffect(() => { if (suspended) queue.clear(); }, [queue, suspended]);
  const notify = useCallback<Notify>((variant, title) => {
    queue.clear();
    queue.add({ title, variant }, { timeout: 5000 });
  }, [queue]);
  return <NotifyContext.Provider value={notify}>
    {children}
    {!suspended && <Toast.Provider queue={queue} aria-label="Avisos de Omega" placement="top" width="min(24rem, calc(100vw - 2rem))">
      {({ toast }) => <Toast toast={toast} variant={toast.content.variant}>
        <Toast.Indicator variant={toast.content.variant} />
        <Toast.Content><Toast.Title>{toast.content.title}</Toast.Title></Toast.Content>
        <Toast.CloseButton aria-label="Cerrar aviso" className="min-h-11 min-w-11" />
      </Toast>}
    </Toast.Provider>}
  </NotifyContext.Provider>;
}

const tones = {
  success: "border-success/55 bg-success/10",
  warning: "border-warning/65 bg-warning/10",
  danger: "border-danger/60 bg-danger/10",
  default: "border-separator bg-default",
};

export function ActionAlert({ status, title, children, role, ...props }: {
  status: keyof typeof tones; title?: string; children: ReactNode;
  id?: string; role?: "alert" | "status"; ref?: Ref<HTMLDivElement>; tabIndex?: number;
}) {
  return <Alert {...props} status={status} role={role ?? (status === "danger" ? "alert" : "status")}
    className={`w-full min-w-0 items-start rounded-xl border p-3 ${tones[status]}`}>
    <Alert.Indicator aria-hidden="true" className="mt-0.5 shrink-0" />
    <Alert.Content className="min-w-0 gap-1 wrap-anywhere">
      {title && <Alert.Title className="font-semibold text-foreground">{title}</Alert.Title>}
      <div className="grid min-w-0 gap-2 text-sm leading-5 text-foreground">{children}</div>
    </Alert.Content>
  </Alert>;
}
