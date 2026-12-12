import { AlertDialog, Button } from "@heroui/react";
import { useContext, useEffect } from "react";
import { useBlocker } from "react-router";
import { SessionReadContext } from "../auth/session-boundary";

export function SheetGuard({ dirty, onLeave }: { dirty: boolean; onLeave?: () => void }) {
  const suspended = useContext(SessionReadContext)?.suspended;
  const blocker = useBlocker(dirty);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  return <AlertDialog.Backdrop isOpen={!suspended && blocker.state === "blocked"} isKeyboardDismissDisabled={false}
    onOpenChange={open => { if (!open) blocker.reset?.(); }}>
    <AlertDialog.Container placement="center"><AlertDialog.Dialog>
      <AlertDialog.Header><AlertDialog.Heading>¿Salir de la hoja?</AlertDialog.Heading></AlertDialog.Header>
      <AlertDialog.Body>Perderás los cambios locales. Si había un envío pendiente, consulta la hoja al volver antes de repetirlo.</AlertDialog.Body>
      <AlertDialog.Footer>
        <Button className="min-h-11" variant="secondary" onPress={() => blocker.reset?.()}>Seguir aquí</Button>
        <Button className="min-h-11" variant="danger" onPress={() => { onLeave?.(); blocker.proceed?.(); }}>Salir</Button>
      </AlertDialog.Footer>
    </AlertDialog.Dialog></AlertDialog.Container>
  </AlertDialog.Backdrop>;
}
