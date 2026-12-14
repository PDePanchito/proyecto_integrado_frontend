import { AlertDialog, Button, Chip, Spinner } from "@heroui/react";
import { useEffect, useRef, useState } from "react";
import { AppError } from "../../lib/http/errors";
import { profiles } from "../navigation/role-navigation";
import { accountPageSize, listAccounts, updateAccountStatus, type DirectoryAccount } from "./account-api";
import { PasswordRecoveryDialog } from "./password-recovery-dialog";

type Results =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ready"; items: DirectoryAccount[]; total: number };

function messageFor(error: unknown, mutation = false) {
  if (error instanceof AppError) {
    if (error.status === 401) return "Tu sesión terminó. Inicia sesión de nuevo para continuar.";
    if (error.status === 403) return "Tu perfil no tiene permiso para realizar esta acción.";
    if (error.code === "LAST_ACTIVE_MANAGER") return "Debe quedar al menos una cuenta de Gerencia activa.";
    if (mutation && error.status === 404) return "La cuenta ya no está disponible. Se volverá a consultar el listado.";
  }
  return mutation
    ? "No pudimos confirmar el cambio. Consulta el estado antes de volver a intentarlo."
    : "No pudimos cargar las cuentas. Revisa tu conexión y vuelve a intentarlo.";
}

const actionName = (account: DirectoryAccount) => account.isActive ? "Desactivar" : "Reactivar";
const accountLabel = (account: DirectoryAccount) => `${account.displayName} (${account.username})`;

export function AccountDirectory({ actorId }: { actorId: number }) {
  const [request, setRequest] = useState({ offset: 0 });
  const [results, setResults] = useState<Results>({ state: "loading" });
  const [selected, setSelected] = useState<DirectoryAccount>();
  const [recovery, setRecovery] = useState<DirectoryAccount>();
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ message: string; failed?: true }>();
  const mutation = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { offset } = request;

  useEffect(() => {
    const controller = new AbortController();
    listAccounts(offset, controller.signal).then(
      page => { if (!controller.signal.aborted) setResults({ state: "ready", ...page }); },
      error => { if (!controller.signal.aborted) setResults({ state: "error", message: messageFor(error) }); },
    );
    return () => controller.abort();
  }, [offset, request]);

  useEffect(() => () => mutation.current?.abort(), []);

  function load(nextOffset: number) {
    setResults({ state: "loading" });
    setRequest({ offset: nextOffset });
    heading.current?.focus();
  }

  async function confirm() {
    if (!selected || selected.id === actorId || mutation.current) return;
    const account = selected;
    const controller = new AbortController();
    mutation.current = controller;
    setSaving(true);
    setNotice(undefined);
    try {
      await updateAccountStatus(account, controller.signal);
      if (!controller.signal.aborted) {
        setNotice({ message: account.isActive
          ? `Se desactivó la cuenta de ${accountLabel(account)}.`
          : `Se reactivó la cuenta de ${accountLabel(account)}.` });
      }
    } catch (error) {
      if (!controller.signal.aborted) setNotice({ message: messageFor(error, true), failed: true });
    } finally {
      mutation.current = null;
      if (!controller.signal.aborted) {
        setSaving(false);
        setSelected(undefined);
        load(offset);
      }
    }
  }

  return <section className="mt-6 grid gap-4" aria-labelledby="account-directory-heading">
    <h2 ref={heading} tabIndex={-1} id="account-directory-heading" className="text-lg font-semibold">Cuentas de Omega</h2>
    {notice && <p role={notice.failed ? "alert" : "status"}>{notice.message}</p>}
    {results.state === "loading" && <p role="status" className="flex items-center gap-2">
      <Spinner size="sm" aria-hidden="true" /> Cargando cuentas…
    </p>}
    {results.state === "error" && <div className="grid justify-items-start gap-2">
      <p role="alert">{results.message}</p>
      <Button variant="secondary" className="min-h-11" onPress={() => load(offset)}>Volver a intentar</Button>
    </div>}
    {results.state === "ready" && <>
      {!results.items.length && <p>No hay cuentas en esta página.</p>}
      <ul className="grid gap-2">
        {results.items.map(account => <li key={account.id}
          className="grid gap-3 rounded-lg border border-separator p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
          <div className="min-w-0">
            <p className="font-medium wrap-break-word">{account.displayName}</p>
            <p className="text-sm text-muted wrap-break-word">{account.username}</p>
            {account.id !== actorId && account.isActive && !account.recoveryAvailable &&
              <p className="text-sm text-muted">Sin número laboral verificado para recuperación.</p>}
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
              <span>{profiles[account.role].label}</span>
              <Chip size="sm" variant="soft" color={account.isActive ? "success" : "default"}>
                {account.isActive ? "Activa" : "Inactiva"}
              </Chip>
            </div>
          </div>
          {account.id === actorId ? <span className="text-sm text-muted">Tu cuenta</span> :
            <div className="flex flex-wrap gap-2">
              {account.recoveryAvailable && <Button variant="secondary" className="min-h-11"
                aria-label={`Recuperar contraseña de ${accountLabel(account)}`}
                onPress={() => setRecovery(account)}>Recuperar contraseña</Button>}
              <Button variant="secondary" className="min-h-11"
                aria-label={`${actionName(account)} cuenta de ${accountLabel(account)}`}
                onPress={() => setSelected(account)}>{actionName(account)}</Button>
            </div>}
        </li>)}
      </ul>
      {(offset > 0 || offset + accountPageSize < results.total) &&
        <nav className="flex flex-wrap items-center gap-2" aria-label="Páginas de cuentas">
          <Button variant="secondary" className="min-h-11" isDisabled={offset === 0}
            onPress={() => load(Math.max(0, offset - accountPageSize))}>Anterior</Button>
          <span>Página {Math.floor(offset / accountPageSize) + 1}</span>
          <Button variant="secondary" className="min-h-11" isDisabled={offset + accountPageSize >= results.total}
            onPress={() => load(offset + accountPageSize)}>Siguiente</Button>
        </nav>}
    </>}
    <AlertDialog.Backdrop isOpen={Boolean(selected)} onOpenChange={open => { if (!open && !saving) setSelected(undefined); }}>
      <AlertDialog.Container placement="center">
        <AlertDialog.Dialog>
          {selected && <>
            <AlertDialog.Header>
              <AlertDialog.Heading>{actionName(selected)} cuenta</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p className="font-medium wrap-break-word">{accountLabel(selected)}</p>
              <p>{selected.isActive
                ? "Esta cuenta perderá el acceso a Omega y sus sesiones se cerrarán."
                : "Esta cuenta podrá volver a iniciar sesión en Omega."}</p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button slot="close" variant="secondary" className="min-h-11" isDisabled={saving}>Cancelar</Button>
              <Button variant={selected.isActive ? "danger" : "primary"} className="min-h-11" isPending={saving}
                onPress={() => void confirm()}>{actionName(selected)} cuenta</Button>
            </AlertDialog.Footer>
          </>}
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </AlertDialog.Backdrop>
    {recovery && <PasswordRecoveryDialog account={recovery} close={() => setRecovery(undefined)} />}
  </section>;
}
