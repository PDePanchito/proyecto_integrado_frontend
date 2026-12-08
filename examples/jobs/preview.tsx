import { Button } from "@heroui/react";
import { useEffect, useRef, useState } from "react";
import { I18nProvider } from "react-aria-components";
import { CollectionFeedback } from "../../app/components/collection-feedback";
import { profiles } from "../../app/features/navigation/role-navigation";
import { exampleAccountCookie, exampleAccounts, findExampleAccount, selectedAccount } from "./accounts";
import "../../app/tailwind.css";

export function JobsPreview() {
  const [alias, setAlias] = useState("");
  const chooser = useRef<HTMLSelectElement>(null);
  const account = findExampleAccount(alias);

  useEffect(() => {
    function refreshSelection() {
      setAlias(selectedAccount(document.cookie)?.username ?? "");
    }
    refreshSelection();
    window.addEventListener("focus", refreshSelection);
    document.addEventListener("visibilitychange", refreshSelection);
    return () => {
      window.removeEventListener("focus", refreshSelection);
      document.removeEventListener("visibilitychange", refreshSelection);
    };
  }, []);

  function choose(value: string) {
    document.cookie = exampleAccountCookie(value);
    setAlias(value);
  }

  return (
    <I18nProvider locale="es-CL">
      <main className="mx-auto grid w-full min-w-0 max-w-xl grid-cols-1 gap-4 px-4 py-8 text-foreground sm:px-8">
        <header>
          <h1 className="text-3xl font-semibold">Vista previa de obras</h1>
          <p className="mt-2 text-muted">Las pantallas de obras llegarán en un cambio posterior.</p>
        </header>
        <section className="grid w-full min-w-0 max-w-full grid-cols-1 gap-3 rounded-2xl bg-surface px-2 py-4 shadow-surface sm:p-4">
          <label htmlFor="example-account" className="font-semibold">Elige una cuenta de ejemplo</label>
          <select ref={chooser} id="example-account" className="box-border min-h-11 w-full min-w-0 max-w-full rounded-lg border border-(--field-border) bg-surface px-2"
            value={alias} onChange={event => choose(event.target.value)}>
            <option value="">Sin cuenta seleccionada</option>
            {exampleAccounts.map(({ username, displayName, role }) => (
              <option key={username} value={username}>{displayName} · {profiles[role].label}</option>
            ))}
          </select>
          {account
            ? <p role="status" className="wrap-anywhere">Cuenta de ejemplo seleccionada: {account.displayName} · {profiles[account.role].label}
              {!account.isActive && " (inactiva: el servidor responderá sin sesión)"}</p>
            : <CollectionFeedback state="empty" title="Sin cuenta activa" message="Elige una cuenta para simular su sesión." />}
          <Button className="box-border h-auto min-h-11 w-full min-w-0 max-w-full whitespace-normal wrap-anywhere px-2 py-2 text-center sm:w-fit"
            variant="secondary" isDisabled={!account} onPress={() => {
            chooser.current?.focus();
            choose("");
          }}>Quitar selección</Button>
        </section>
      </main>
    </I18nProvider>
  );
}
