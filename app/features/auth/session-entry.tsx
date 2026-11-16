import { Button } from "@heroui/react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRevalidator } from "react-router";
import { LabeledField } from "../../components/labeled-field";
import { login } from "./session";
import { LoginFailure, required, sessionErrorMessage, type FieldErrors } from "./session-errors";
import type { loadSession } from "./session.server";

type Access = Exclude<Awaited<ReturnType<typeof loadSession>>, { state: "disabled" }>;

export function SessionEntry({ access }: { access: Access }) {
  const { revalidate, state } = useRevalidator();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (access.state === "authenticated") heading.current?.focus();
    if (access.state !== "unavailable") return;
    const retry = () => { void revalidate(); };
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [access.state, revalidate]);
  return (
    <section className="mx-auto max-w-md rounded-2xl border border-separator bg-surface p-5 sm:p-8">
      <p className="mb-2 text-sm font-semibold text-muted">Frío y Agroindustria</p>
      <h1 ref={heading} tabIndex={-1} className="text-3xl font-semibold tracking-tight">
        {access.state === "anonymous" ? "Iniciar sesión" : access.state === "authenticated" ? "Sesión iniciada" : "Sesión sin verificar"}
      </h1>
      {access.state === "anonymous" ? <LoginForm confirm={revalidate} /> :
        access.state === "unavailable" ? <>
          <p role="alert" className="my-4">{access.message}</p>
          <Button className="min-h-11" onPress={() => void revalidate()} isDisabled={state === "loading"}>
            {state === "loading" ? "Verificando…" : "Volver a intentar"}
          </Button>
        </> : <p className="mt-3">Tu acceso a Omega está confirmado.</p>}
    </section>
  );
}

function LoginForm({ confirm }: { confirm: () => Promise<void> }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [fields, setFields] = useState<FieldErrors>({});
  const [message, setMessage] = useState("");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    setReady(true);
    return () => pending.current?.abort();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const form = event.currentTarget;
    function report(text: string, issues: FieldErrors) {
      setMessage(text);
      setFields(issues);
      const first = issues.username ? "username" : "password";
      form.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();
    }
    const issues: FieldErrors = {};
    if (!username.trim()) issues.username = required.username;
    if (!password) issues.password = required.password;
    if (issues.username || issues.password) {
      report("Completa los campos indicados.", issues);
      return;
    }

    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setMessage("");
    setFields({});
    try {
      await login(username, password, controller.signal);
      setPassword("");
      await confirm();
      // A successful POST is insufficient if the browser did not accept the session cookie.
      if (!controller.signal.aborted) report("No pudimos confirmar tu sesión. Verifica que tu navegador permita cookies y vuelve a intentarlo.", {});
    } catch (error) {
      if (controller.signal.aborted) return;
      setPassword("");
      report(sessionErrorMessage(error, "browser"),
        error instanceof LoginFailure ? error.fields : {});
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <form noValidate autoCapitalize="none" method="post" onSubmit={submit} className="mt-5 grid gap-5">
      <p className="text-muted">Usa el usuario y la contraseña de tu cuenta.</p>
      <noscript>Activa JavaScript en tu navegador para iniciar sesión.</noscript>
      <LabeledField isRequired validationBehavior="aria" label="Usuario" name="username" autoComplete="username"
        spellCheck="false" isDisabled={!ready} isReadOnly={busy} value={username} onChange={setUsername} error={fields.username} />
      <LabeledField isRequired validationBehavior="aria" label="Contraseña" name="password" type="password"
        autoComplete="current-password" isDisabled={!ready} isReadOnly={busy} value={password} onChange={setPassword} error={fields.password} />
      {message && <p role="alert" className="text-danger">{message}</p>}
      <Button type="submit" className="min-h-11 w-full" isDisabled={!ready || busy}>{busy ? "Iniciando sesión…" : "Iniciar sesión"}</Button>
    </form>
  );
}
