import { Button } from "@heroui/react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { ActionAlert } from "../../components/action-feedback";
import { LabeledField } from "../../components/labeled-field";
import { createHttpClient } from "../../lib/http/client";
import { AppError } from "../../lib/http/errors";
import { passwordRecoveryPath, recoveryTokenPattern } from "./password-recovery-link";

export const headers = () => ({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" });

function resetPassword(token: string, newPassword: string, signal: AbortSignal) {
  const client = createHttpClient({
    baseUrl: new URL("/api/", window.location.origin).href,
    translateError(body, status) {
      if (status === 400 && body && typeof body === "object" &&
          "code" in body && body.code === "RECOVERY_LINK_INVALID") {
        return new AppError("RECOVERY_LINK_INVALID", "cambiar tu contraseña", {
          reason: "el enlace ya no está vigente",
          recovery: "Solicita un enlace nuevo a Gerencia.",
        }, status);
      }
    },
  });
  return client("auth/password-recovery/complete", {
    action: "cambiar tu contraseña", signal, method: "POST", cache: "no-store",
    headers: { "Content-Type": "application/json", "X-Omega-Request": "1" },
    body: JSON.stringify({ token, newPassword }),
    decode(body, status) {
      if (status !== 204 || body !== undefined) throw new Error("Unexpected password recovery response");
    },
  });
}

export default function ResetPasswordRoute() {
  const [token, setToken] = useState<string | null>();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [invalidField, setInvalidField] = useState<"password" | "confirmation">();
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);
  const checkedLink = useRef(false);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => {
    function readLink() {
      const fragment = window.location.hash.slice(1);
      if (checkedLink.current && (!fragment || fragment === "contenido")) return;
      checkedLink.current = true;
      pending.current?.abort();
      pending.current = null;
      setToken(recoveryTokenPattern.test(fragment) ? fragment : null);
      setPassword("");
      setConfirmation("");
      setError("");
      setInvalidField(undefined);
      setBusy(false);
      setComplete(false);
      if (fragment && fragment !== "contenido") window.history.replaceState(window.history.state, "", passwordRecoveryPath);
    }
    readLink();
    window.addEventListener("hashchange", readLink);
    return () => {
      window.removeEventListener("hashchange", readLink);
      pending.current?.abort();
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || pending.current) return;
    setError("");
    setInvalidField(undefined);
    const field = !password.trim() || password.length < 15 || password.length > 128 ? "password"
      : password !== confirmation ? "confirmation" : undefined;
    if (field) {
      setInvalidField(field);
      event.currentTarget.querySelector<HTMLInputElement>(`[name="${field}"]`)?.focus();
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    try {
      await resetPassword(token, password, controller.signal);
      if (!controller.signal.aborted) {
        setComplete(true);
        setToken(null);
        setPassword("");
        setConfirmation("");
      }
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure instanceof AppError && failure.code === "RECOVERY_LINK_INVALID") {
        setToken(null);
        setPassword("");
        setConfirmation("");
      } else if (failure instanceof AppError && failure.status === 429) {
        setError("Hay demasiados intentos. Espera un momento y vuelve a intentarlo.");
      } else {
        setError("No pudimos confirmar el cambio. Revisa tu conexión e intenta iniciar sesión con la nueva contraseña antes de volver a usar el enlace.");
      }
    } finally {
      if (pending.current === controller) pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <section className="mx-auto max-w-lg rounded-2xl border border-separator bg-surface p-5 sm:p-8">
    <title>Recuperar contraseña · Omega</title>
    <h1 className="text-3xl font-semibold">Recuperar contraseña</h1>
    {token === undefined && <p className="mt-3" role="status">Preparando el enlace…</p>}
    {complete && <p className="mt-3" role="status">Tu contraseña se actualizó. Inicia sesión con la nueva contraseña.</p>}
    {token === null && !complete && <p className="mt-3" role="alert">
      Este enlace no está vigente. Abre el enlace desde WhatsApp o solicita uno nuevo a Gerencia.
    </p>}
    {token && <form method="post" noValidate className="mt-5 grid gap-4" onSubmit={submit}>
      <LabeledField label="Nueva contraseña" name="password" type="password" autoComplete="new-password"
        isRequired isReadOnly={busy} value={password} onChange={setPassword} hint="Usa entre 15 y 128 caracteres."
        error={invalidField === "password" ? "Ingresa entre 15 y 128 caracteres." : undefined} />
      <LabeledField label="Confirma tu contraseña" name="confirmation" type="password" autoComplete="new-password"
        isRequired isReadOnly={busy} value={confirmation} onChange={setConfirmation}
        error={invalidField === "confirmation" ? "Las contraseñas deben coincidir." : undefined} />
      {error && <ActionAlert status="danger">{error}</ActionAlert>}
      <Button type="submit" className="min-h-11" isPending={busy}>Guardar contraseña</Button>
    </form>}
    <Link className="mt-4 inline-flex min-h-11 items-center text-accent underline" to="/">Volver al inicio de sesión</Link>
  </section>;
}
