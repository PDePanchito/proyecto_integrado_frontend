import { useContext, useEffect, useState } from "react";
import { Link } from "react-router";
import { SessionReadContext } from "../auth/session-boundary";
import { listAuditEvents, type AuditEvent, type AuditPage } from "./audit-api";
import { accountLockFilter } from "./audit-filters";
import { referenceText } from "./audit-labels";

const lockWindowMs = 15 * 60_000;

export function AccountLockNotice() {
  const suspended = useContext(SessionReadContext)?.suspended;
  const [page, setPage] = useState<AuditPage<AuditEvent>>();
  useEffect(() => {
    if (suspended) return;
    const controller = new AbortController();
    const from = new Date(Date.now() - lockWindowMs).toISOString();
    listAuditEvents({ ...accountLockFilter, from }, 1, controller.signal).then(result => {
      if (!controller.signal.aborted) setPage(result);
    }, () => {
      if (!controller.signal.aborted) setPage(undefined);
    });
    return () => controller.abort();
  }, [suspended]);

  const latestAccount = page?.items[0]?.record;
  if (suspended || !page?.total || !latestAccount) return null;
  return <section aria-label="Avisos de bloqueo de cuenta" className="mt-5 rounded-xl border border-separator p-4">
    <p role="status" className="break-words">
      <strong>{page.total === 1 ? "Bloqueo temporal de cuenta" : `${page.total} bloqueos temporales de cuenta`}</strong>
      <span className="block">Último bloqueo registrado para {referenceText(latestAccount)}</span>
    </p>
    <Link to="/panel/audit?bloqueos=1" className="inline-flex min-h-11 items-center font-medium text-accent underline">
      Ver bloqueos en Auditoría
    </Link>
  </section>;
}
