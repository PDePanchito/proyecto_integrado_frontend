import { AlertDialog, Button } from "@heroui/react";
import { useEffect, useRef, useState } from "react";
import { AppError } from "../../lib/http/errors";
import { passwordRecoveryPath } from "../auth/password-recovery-link";
import { issuePasswordRecovery, type DirectoryAccount } from "./account-api";

const hour = new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
type Grant = Awaited<ReturnType<typeof issuePasswordRecovery>>;

export function PasswordRecoveryDialog({ account, close }: { account: DirectoryAccount; close: () => void }) {
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [grant, setGrant] = useState<Grant>();
  const [error, setError] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  useEffect(() => () => pending.current?.abort(), []);

  async function generate() {
    if (pending.current || grant) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    try {
      const result = await issuePasswordRecovery(account.id, controller.signal);
      if (!controller.signal.aborted) setGrant(result);
    } catch (failure) {
      if (controller.signal.aborted) return;
      const missing = failure instanceof AppError && failure.code === "RECOVERY_CONTACT_MISSING";
      setError(missing ? "Esta cuenta no tiene un número laboral verificado. Pide a FYAG que lo registre."
        : "No pudimos generar el enlace. Comprueba el estado de la cuenta y vuelve a intentarlo.");
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const recoveryUrl = grant ? new URL(passwordRecoveryPath, window.location.origin) : undefined;
  if (recoveryUrl && grant) recoveryUrl.hash = grant.token;

  async function copy() {
    if (!recoveryUrl) return;
    try {
      await navigator.clipboard.writeText(recoveryUrl.href);
      setCopyStatus("Enlace copiado.");
    } catch {
      setCopyStatus("Selecciona y copia el enlace que se muestra.");
    }
  }

  return <AlertDialog.Backdrop isOpen onOpenChange={open => { if (!open && !busy) close(); }}>
    <AlertDialog.Container placement="center" className="p-4">
      <AlertDialog.Dialog className="min-w-0">
        <AlertDialog.Header>
          <AlertDialog.Heading>Recuperar contraseña</AlertDialog.Heading>
        </AlertDialog.Header>
        <AlertDialog.Body>
          <p className="font-medium wrap-break-word">{account.displayName} ({account.username})</p>
          {grant && recoveryUrl ? <>
            <p>Envía este enlace por chat privado al WhatsApp laboral verificado. Vence a las {hour.format(new Date(grant.expiresAt))}.</p>
            <label className="grid gap-1">
              Enlace de un solo uso
              <input className="min-w-0 rounded-md border border-separator p-2" readOnly value={recoveryUrl.href} />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" className="min-h-11" onPress={() => void copy()}>Copiar enlace</Button>
              <a className="inline-flex min-h-11 items-center text-accent underline"
                href={`https://wa.me/${grant.workPhone.slice(1)}`} target="_blank" rel="noreferrer">Abrir WhatsApp</a>
            </div>
            {copyStatus && <p role="status">{copyStatus}</p>}
          </> : <p>Genera el enlace solo después de verificar que la solicitud es de esta persona.</p>}
          {error && <p role="alert">{error}</p>}
        </AlertDialog.Body>
        <AlertDialog.Footer className="flex-wrap">
          <Button slot="close" variant="secondary" className="min-h-11" isDisabled={busy}>{grant ? "Cerrar" : "Cancelar"}</Button>
          {!grant && <Button className="min-h-11" isPending={busy} onPress={() => void generate()}>Generar enlace</Button>}
        </AlertDialog.Footer>
      </AlertDialog.Dialog>
    </AlertDialog.Container>
  </AlertDialog.Backdrop>;
}
