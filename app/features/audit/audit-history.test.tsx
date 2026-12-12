import { fieldControl, fillField } from "../../../tests/date-fields";
import { render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { AuditHistory } from "./audit-history";
import { AccountLockNotice } from "./account-lock-notice";

const uuid = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const accounts = { items: [{ id: 12, displayName: "Bodega Demo" }, { id: 7, displayName: "Gerencia Demo" }], total: 2, limit: 100, offset: 0 };
const events = [
  {
    id: uuid(1), occurredAt: "2026-11-26T21:27:05.000Z", actor: { kind: "system" }, module: "inventory",
    action: "count.authorize", entity: "count", outcome: "success", record: { kind: "count", id: 9, label: null },
    related: [{ kind: "warehouse", id: 1, label: "Bodega Central" }, { kind: "item", id: 3, label: "ART-003" },
      { kind: "movement", id: 410, label: "MOV-410" }],
    details: { warehouseId: 1, itemId: 3, status: "authorized", adjustmentMovementId: 410 },
  },
  {
    id: uuid(2), occurredAt: "2026-11-26T20:15:00.000Z", actor: { kind: "user", id: 12, displayName: "Bodega Demo" },
    module: "inventory", action: "movement.create", entity: "movement", outcome: "success",
    record: { kind: "movement", id: 403, label: "MOV-403" },
    related: [{ kind: "warehouse", id: 1, label: "Bodega Central" }, { kind: "job", id: 5, label: "OBR-005" },
      { kind: "item", id: 1, label: "ART-001" }, { kind: "item", id: 2, label: "ART-002" }, { kind: "item", id: 3, label: "ART-003" }],
    details: { type: "egreso_obra", warehouseId: 1, jobId: 5, reversesId: null, countId: null, lineCount: 5 },
  },
  {
    id: uuid(3), occurredAt: "2026-11-25T13:00:00.000Z", actor: { kind: "user", id: 7, displayName: "Gerencia Demo" },
    module: "clients", action: "client.update", entity: "client", outcome: "success", record: { kind: "client", id: 41, label: null },
    related: [], details: { partyId: 41, versionBefore: 2, versionAfter: 3, changedFields: ["legalName", "contact.email"],
      password: "no-mostrar", token: "secreto" },
  },
];
const page = (items: unknown[] = events, total = items.length, offset = 0) => ({ items, total, limit: 20, offset });
const lockNotice = { id: uuid(4), occurredAt: "2026-11-26T21:27:05.000Z", actor: { kind: "system" }, module: "auth",
  action: "auth.account_locked", entity: "account", outcome: "success", record: { kind: "account", id: 12, label: "Cuenta Demo" },
  details: {}, related: [] };

type Route = (url: URL) => Response | Promise<Response>;
function serve(eventsRoute: Route = () => Response.json(page()), actorsRoute: Route = () => Response.json(accounts)) {
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    void init;
    const url = new URL(String(input));
    if (url.pathname === "/api/audit/actors") return actorsRoute(url);
    if (url.pathname === "/api/audit/events") return eventsRoute(url);
    throw new TypeError(`Unexpected request to ${url.pathname}`);
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
const requested = (fetcher: ReturnType<typeof serve>, pathname: string) => fetcher.mock.calls
  .map(([input]) => new URL(String(input))).filter(url => url.pathname === pathname)
  .map(url => Object.fromEntries(url.searchParams));
const eventQueries = (fetcher: ReturnType<typeof serve>) => requested(fetcher, "/api/audit/events");

async function choose(user: ReturnType<typeof userEvent.setup>, label: RegExp, option: string) {
  await user.click(screen.getByRole("button", { name: label }));
  await user.click(await screen.findByRole("option", { name: option }));
}

afterEach(() => { vi.unstubAllGlobals(); });

it("shows a recent account lock and links to the filtered audit history", async () => {
  const fetcher = serve(() => Response.json(page([lockNotice])));
  render(<MemoryRouter><AccountLockNotice /></MemoryRouter>);
  const notice = await screen.findByRole("region", { name: "Avisos de bloqueo de cuenta" });
  expect(within(notice).getByRole("status")).toHaveTextContent("Último bloqueo registrado para Cuenta Demo");
  expect(within(notice).getByRole("link")).toHaveAttribute("href", "/panel/audit?bloqueos=1");
  expect(eventQueries(fetcher)).toEqual([{ module: "auth", action: "auth.account_locked", from: expect.any(String), limit: "20", offset: "0" }]);
  expect(Math.abs(Date.parse(eventQueries(fetcher)[0].from) + 15 * 60_000 - Date.now())).toBeLessThan(5_000);
});

it("starts the linked audit history with the lock filter applied", async () => {
  const fetcher = serve(() => Response.json(page([lockNotice])));
  render(<AuditHistory lockNotices />);
  const grid = await screen.findByRole("grid", { name: "Historial de auditoría" });
  expect(within(grid).getByText("Cuenta bloqueada temporalmente")).toBeVisible();
  expect(within(grid).getByText("Cuenta Demo")).toBeVisible();
  expect(eventQueries(fetcher)).toEqual([{ module: "auth", action: "auth.account_locked", limit: "20", offset: "0" }]);
});

it("lists who did what, sets automatic operations apart and hides details outside the allowlist", async () => {
  const fetcher = serve();
  render(<AuditHistory />);
  const grid = await screen.findByRole("grid", { name: "Historial de auditoría" });
  const [, system, person, client] = within(grid).getAllByRole("row");
  expect(within(system).getByText("Sistema")).toBeVisible();
  expect(within(system).getByText("Proceso automático")).toBeVisible();
  expect(within(system).getByText("Conteo autorizado")).toBeVisible();
  expect(within(system).getByText("MOV-410")).toBeVisible();
  expect(within(system).getByText("26-11-2026")).toBeVisible();
  expect(within(system).getByText("18:27:05")).toBeVisible();
  expect(within(person).getByText("Bodega Demo")).toBeVisible();
  expect(within(person).queryByText("Sistema")).not.toBeInTheDocument();
  expect(within(person).getByText("Salida a obra")).toBeVisible();
  expect(within(person).getByText("ART-001, ART-002, ART-003 y 2 más")).toBeVisible();
  expect(within(client).getByText("Razón social, Correo de contacto")).toBeVisible();
  expect(within(client).getByText("N.º 41")).toBeVisible();
  expect(grid).not.toHaveTextContent(/no-mostrar|secreto/);
  expect(screen.getByText("Mostrando 1–3 de 3 operaciones.")).toBeVisible();
  expect(eventQueries(fetcher)).toEqual([{ limit: "20", offset: "0" }]);
  expect(fetcher.mock.calls.every(([, init]) => init?.credentials === "same-origin" && init.cache === "no-store")).toBe(true);
});

it("keeps whole words in the column headers when the page layout breaks after any letter", async () => {
  serve();
  render(<section className="wrap-anywhere"><AuditHistory /></section>);
  const grid = await screen.findByRole("grid", { name: "Historial de auditoría" });
  const header = within(grid).getByRole("columnheader", { name: "Responsable" });
  expect(header.closest(".wrap-break-word, .wrap-anywhere")).toHaveClass("wrap-break-word");
});

it("sends the chosen filters as whole days in Chilean time", async () => {
  const fetcher = serve();
  const user = userEvent.setup();
  render(<AuditHistory />);
  await screen.findByRole("grid");
  fillField("Desde", "2026-11-01");
  fillField("Hasta", "2026-11-26");
  await choose(user, /Responsable/, "Bodega Demo");
  await choose(user, /Acción/, "Movimiento de inventario");
  await choose(user, /Tipo de movimiento/, "Salida a obra");
  await choose(user, /Tipo de registro/, "Movimiento");
  await user.type(screen.getByLabelText("N.º de registro"), "MOV-403");
  await user.click(screen.getByRole("button", { name: "Buscar" }));
  await waitFor(() => expect(eventQueries(fetcher)).toHaveLength(2));
  expect(eventQueries(fetcher)[1]).toEqual({
    from: "2026-11-01T03:00:00Z", to: "2026-11-27T03:00:00Z", actor: "12", action: "movement.create",
    movementType: "egreso_obra", entity: "movement", recordId: "403", limit: "20", offset: "0",
  });
});

it("filters the operations the system performed automatically", async () => {
  const fetcher = serve();
  const user = userEvent.setup();
  render(<AuditHistory />);
  await screen.findByRole("grid");
  await choose(user, /Responsable/, "Sistema (procesos automáticos)");
  await user.click(screen.getByRole("button", { name: "Buscar" }));
  await waitFor(() => expect(eventQueries(fetcher).at(-1)).toEqual({ actor: "system", limit: "20", offset: "0" }));
});

it.each(["desktop", "iOS"])("explains invalid filters next to the field and does not query (%s)", async platform => {
  if (platform === "iOS") vi.spyOn(navigator, "platform", "get").mockReturnValue("iPhone");
  const fetcher = serve();
  const user = userEvent.setup();
  render(<AuditHistory />);
  await screen.findByRole("grid");
  const record = screen.getByLabelText("N.º de registro");
  await user.type(record, "41");
  await user.click(screen.getByRole("button", { name: "Buscar" }));
  expect(record).toHaveAttribute("aria-invalid", "true");
  expect(record).toHaveAccessibleDescription(/Selecciona el tipo de registro para buscar por número/);
  expect(record).toHaveFocus();
  fillField("Desde", "2026-11-26");
  fillField("Hasta", "2026-11-01");
  await user.click(screen.getByRole("button", { name: "Buscar" }));
  const to = fieldControl("Hasta");
  expect(to).toHaveAccessibleDescription(/La fecha final debe ser igual o posterior a la inicial/);
  expect(to).toHaveFocus();
  expect(eventQueries(fetcher)).toHaveLength(1);
});

const movements = (count: number) => Array.from({ length: count }, (_, index) => ({
  ...events[1], id: uuid(index + 10), record: { kind: "movement", id: 500 + index, label: `MOV-${500 + index}` },
}));

it("pages through 20 operations at a time and moves focus to the results", async () => {
  const many = movements(45);
  const fetcher = serve(url => {
    const offset = Number(url.searchParams.get("offset"));
    return Response.json(page(many.slice(offset, offset + 20), many.length, offset));
  });
  const user = userEvent.setup();
  render(<AuditHistory />);
  const pages = await screen.findByRole("navigation", { name: "Páginas del historial" });
  expect(screen.getByText("Mostrando 1–20 de 45 operaciones.")).toBeVisible();
  expect(within(pages).getByRole("button", { name: "Página 1" })).toHaveAttribute("aria-current", "page");
  await user.click(within(pages).getByRole("button", { name: "Siguiente" }));
  expect(await screen.findByText("Mostrando 21–40 de 45 operaciones.")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Operaciones registradas" })).toHaveFocus();
  expect(within(pages).getByRole("button", { name: "Página 2" })).toHaveAttribute("aria-current", "page");
  await user.click(within(pages).getByRole("button", { name: "Página 3" }));
  expect(await screen.findByText("Mostrando 41–45 de 45 operaciones.")).toBeVisible();
  expect(within(pages).getByRole("button", { name: "Siguiente" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Actualizar" }));
  expect(await screen.findByText("Mostrando 1–20 de 45 operaciones.")).toBeVisible();
  expect(eventQueries(fetcher).map(query => query.offset)).toEqual(["0", "20", "40", "0"]);
});

it("explains a page past the end instead of claiming that the history is empty", async () => {
  const many = movements(45);
  serve(url => {
    const offset = Number(url.searchParams.get("offset"));
    return Response.json(page(offset === 0 ? many.slice(0, 20) : [], many.length, offset));
  });
  const user = userEvent.setup();
  render(<AuditHistory />);
  const pages = await screen.findByRole("navigation", { name: "Páginas del historial" });
  await user.click(within(pages).getByRole("button", { name: "Siguiente" }));
  expect(await screen.findByText("Esta página ya no tiene operaciones")).toBeVisible();
  expect(screen.queryByText("Aún no hay operaciones registradas")).not.toBeInTheDocument();
  expect(screen.queryByRole("grid")).not.toBeInTheDocument();
});

it.each([
  ["a profile without permission", () => Response.json({ code: "FORBIDDEN" }, { status: 403 }),
    "Tu perfil no tiene permiso para consultar el historial de auditoría.", false],
  ["a filter the server rejects", () => Response.json({ code: "VALIDATION_FAILED", details: [{ field: "query.to", code: "OUT_OF_RANGE" }] }, { status: 400 }),
    "La fecha final debe ser posterior a la inicial.", false],
  ["an unavailable audit store", () => Response.json({ code: "AUDIT_UNAVAILABLE" }, { status: 503 }),
    "El historial no está disponible en este momento. Inténtalo más tarde.", true],
  ["a server failure", () => new Response("<html></html>", { status: 500 }),
    "No pudimos cargar el historial. Inténtalo más tarde.", true],
  ["an unexpected response", () => Response.json(page([{ ...events[0], id: "no-es-uuid" }])),
    "Omega recibió una respuesta inesperada del historial. Inténtalo más tarde.", true],
  ["a lost connection", () => Promise.reject(new TypeError("Failed to fetch")),
    "No pudimos conectar con Omega. Revisa tu conexión e inténtalo de nuevo.", true],
] as const)("explains %s in Spanish", async (_, failure, message, retry) => {
  serve(failure);
  render(<AuditHistory />);
  expect(await screen.findByRole("alert")).toHaveTextContent(message);
  expect(screen.queryByRole("grid")).not.toBeInTheDocument();
  expect(screen.queryAllByRole("button", { name: "Reintentar" })).toHaveLength(retry ? 1 : 0);
});

it("retries after a temporary failure", async () => {
  let attempts = 0;
  serve(() => (++attempts === 1 ? Response.json({ code: "AUDIT_UNAVAILABLE" }, { status: 503 }) : Response.json(page())));
  const user = userEvent.setup();
  render(<AuditHistory />);
  await user.click(await screen.findByRole("button", { name: "Reintentar" }));
  expect(await screen.findByRole("grid", { name: "Historial de auditoría" })).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

const ended = () => Response.json({ code: "SESSION_REQUIRED" }, { status: 401 });

it("ends the session when the history reports that it expired", async () => {
  serve(ended);
  const expire = vi.fn();
  window.addEventListener("omega:session-required", expire);
  try {
    render(<AuditHistory />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Tu sesión terminó. Inicia sesión de nuevo para continuar.");
    expect(expire).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Reintentar" })).not.toBeInTheDocument();
  } finally {
    window.removeEventListener("omega:session-required", expire);
  }
});

it("ends the session when the people list reports that it expired", async () => {
  serve(undefined, ended);
  const expire = vi.fn();
  window.addEventListener("omega:session-required", expire);
  try {
    render(<AuditHistory />);
    await waitFor(() => expect(expire).toHaveBeenCalledTimes(1));
  } finally {
    window.removeEventListener("omega:session-required", expire);
  }
});

it("does not end the session for a request abandoned on unmount", async () => {
  let reply!: (response: Response) => void;
  serve(() => new Promise<Response>(resolve => { reply = resolve; }), () => new Promise<Response>(() => {}));
  const expire = vi.fn();
  window.addEventListener("omega:session-required", expire);
  try {
    const view = render(<AuditHistory />);
    await waitFor(() => expect(reply).toBeTypeOf("function"));
    view.unmount();
    reply(ended());
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(expire).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener("omega:session-required", expire);
  }
});

it("shows job, costing and file operations with their job and accounts", async () => {
  const jobEvents = [
    {
      id: uuid(20), occurredAt: "2026-12-01T13:30:00.000Z", actor: { kind: "user", id: 7, displayName: "Gerencia Demo" },
      module: "jobs", action: "job.assign", entity: "job", outcome: "success", record: { kind: "job", id: 31, label: "OBR-001" },
      related: [{ kind: "account", id: 21, label: "Supervisor Demo" }, { kind: "account", id: 24, label: "Técnica Demo" }],
      details: { supervisorIdBefore: 21, supervisorIdAfter: 21, addedTechnicianIds: [24], removedTechnicianIds: [] },
    },
    {
      id: uuid(21), occurredAt: "2026-12-01T12:00:00.000Z", actor: { kind: "system" }, module: "files", action: "file.delete",
      entity: "file", outcome: "success", record: { kind: "file", id: 57, label: null }, related: [],
      details: { jobId: null, sheetId: null, reason: "orphan_expired" },
    },
  ];
  serve(() => Response.json(page(jobEvents)));
  render(<AuditHistory />);
  const grid = await screen.findByRole("grid", { name: "Historial de auditoría" });
  const [, assign, expired] = within(grid).getAllByRole("row");
  expect(within(assign).getByText("Asignación de obra actualizada")).toBeVisible();
  expect(within(assign).getByText("Obras")).toBeVisible();
  expect(within(assign).getByText("OBR-001")).toBeVisible();
  expect(within(assign).getByText("Supervisor Demo (sin cambio)")).toBeVisible();
  expect(within(assign).getByText("Técnica Demo")).toBeVisible();
  expect(within(expired).getByText("Sistema")).toBeVisible();
  expect(within(expired).getByText("Archivo eliminado")).toBeVisible();
  expect(within(expired).getByText("Archivos")).toBeVisible();
  expect(within(expired).getByText("Vencido sin asociar a una obra (24 horas)")).toBeVisible();
});

it("narrows actions and record types to the costing module", async () => {
  const fetcher = serve();
  const user = userEvent.setup();
  render(<AuditHistory />);
  await screen.findByRole("grid");
  await choose(user, /Módulo/, "Costeo");
  await user.click(screen.getByRole("button", { name: /Acción/ }));
  expect((await screen.findAllByRole("option")).map(option => option.textContent))
    .toEqual(["Todas las acciones", "Obra finalizada", "Tarifa de mano de obra registrada"]);
  await user.keyboard("{Escape}");
  await choose(user, /Tipo de registro/, "Obra");
  await user.type(screen.getByLabelText("N.º de registro"), "31");
  await user.click(screen.getByRole("button", { name: "Buscar" }));
  await waitFor(() => expect(eventQueries(fetcher).at(-1)).toEqual({
    module: "costing", entity: "job", recordId: "31", limit: "20", offset: "0",
  }));
});

it("shows service sheet corrections and automatic approvals and filters by that module", async () => {
  const job = { kind: "job", id: 31, label: "OBR-001" };
  const sheet = { kind: "service_sheet", id: 71, label: null };
  const sheetEvents = [
    {
      id: uuid(30), occurredAt: "2026-12-11T12:10:00.000Z", actor: { kind: "system" }, module: "service_sheets",
      action: "service_sheet.approve", entity: "service_sheet", outcome: "success", record: sheet, related: [job],
      details: { jobId: 31, versionId: 502, submissionEventId: uuid(29) },
    },
    {
      id: uuid(28), occurredAt: "2026-12-11T12:00:00.000Z", actor: { kind: "user", id: 24, displayName: "Técnica Demo" },
      module: "service_sheets", action: "service_sheet.correct", entity: "service_sheet", outcome: "success", record: sheet,
      related: [job], details: { jobId: 31, versionId: 502, replacesVersionId: 501 },
    },
  ];
  const fetcher = serve(() => Response.json(page(sheetEvents)));
  const user = userEvent.setup();
  render(<AuditHistory />);
  const grid = await screen.findByRole("grid", { name: "Historial de auditoría" });
  const [, approval, correction] = within(grid).getAllByRole("row");
  expect(within(approval).getByText("Hoja de servicio aprobada")).toBeVisible();
  expect(within(approval).getByText("Sistema")).toBeVisible();
  expect(within(approval).getByText("Hojas de servicio")).toBeVisible();
  expect(within(approval).getByText("Hoja de servicio")).toBeVisible();
  expect(within(approval).getByText("Automática al enviar la hoja")).toBeVisible();
  expect(within(correction).getByText("Corrección de hoja de servicio creada")).toBeVisible();
  expect(within(correction).getByText("Técnica Demo")).toBeVisible();
  expect(within(correction).getByText("ID de versión 501")).toBeVisible();
  expect(grid).not.toHaveTextContent(/Operación no reconocida|Otro módulo|000000000029|Versión N\.º/);
  await choose(user, /Módulo/, "Hojas de servicio");
  await user.click(screen.getByRole("button", { name: /Acción/ }));
  expect((await screen.findAllByRole("option")).map(option => option.textContent)).toEqual([
    "Todas las acciones", "Hoja de servicio creada", "Hoja de servicio actualizada", "Corrección de hoja de servicio creada",
    "Hoja de servicio enviada", "Hoja de servicio aprobada",
  ]);
  await user.click(screen.getByRole("option", { name: "Corrección de hoja de servicio creada" }));
  await choose(user, /Tipo de registro/, "Hoja de servicio");
  await user.type(screen.getByLabelText("N.º de registro"), "71");
  await user.click(screen.getByRole("button", { name: "Buscar" }));
  await waitFor(() => expect(eventQueries(fetcher).at(-1)).toEqual({
    module: "service_sheets", action: "service_sheet.correct", entity: "service_sheet", recordId: "71", limit: "20", offset: "0",
  }));
});

it("shows budget audit events without private details and filters by budget record", async () => {
  const budgetEvent = {
    id: uuid(31), occurredAt: "2026-12-11T12:10:00.000Z", actor: { kind: "user", id: 16, displayName: "Finanzas Demo" },
    module: "budgets", action: "budget.reject", entity: "budget", outcome: "success",
    record: { kind: "budget", id: 17, label: null }, related: [{ kind: "job", id: 31, label: "OBR-001" }],
    details: { jobId: 31, versionId: 502, total: "599123.00", reason: "motivo privado", description: "detalle privado" },
  };
  const fetcher = serve(() => Response.json(page([budgetEvent])));
  const user = userEvent.setup();
  render(<AuditHistory />);
  const grid = await screen.findByRole("grid", { name: "Historial de auditoría" });
  const [, row] = within(grid).getAllByRole("row");
  for (const text of ["Presupuesto rechazado", "Presupuestos", "Presupuesto", "N.º 17"]) {
    expect(within(row).getByText(text)).toBeVisible();
  }
  expect(row).toHaveTextContent("Obra: OBR-001");
  expect(row).toHaveTextContent("ID de versión: 502");
  expect(row).not.toHaveTextContent(/Intento rechazado|599123|privado/);
  await choose(user, /Módulo/, "Presupuestos");
  await user.click(screen.getByRole("button", { name: /Acción/ }));
  expect((await screen.findAllByRole("option")).map(option => option.textContent)).toEqual([
    "Todas las acciones", "Presupuesto creado", "Nueva versión de presupuesto creada", "Presupuesto actualizado",
    "Presupuesto enviado", "Presupuesto aprobado", "Presupuesto rechazado", "Presupuesto vinculado a la obra",
  ]);
  await user.click(screen.getByRole("option", { name: "Presupuesto rechazado" }));
  await choose(user, /Tipo de registro/, "Presupuesto");
  await user.type(screen.getByLabelText("N.º de registro"), "17");
  await user.click(screen.getByRole("button", { name: "Buscar" }));
  await waitFor(() => expect(eventQueries(fetcher).at(-1)).toEqual({
    module: "budgets", action: "budget.reject", entity: "budget", recordId: "17", limit: "20", offset: "0",
  }));
});

it("shows payments with and without a job, hides private details and filters by receivable document", async () => {
  const entry = {
    occurredAt: "2026-12-11T12:10:00.000Z", actor: { kind: "user", id: 16, displayName: "Finanzas Demo" },
    module: "receivables", entity: "receivable", outcome: "success",
  };
  const job = { kind: "job", id: 31, label: "OBR-001" };
  const record = { kind: "receivable", id: 41, label: null };
  const linked = {
    ...entry, id: uuid(32), action: "receivable.payment", record, related: [job],
    details: { jobId: 31, paymentId: 73, amount: "30000.00", balance: "70000.00", reference: "TR-4012" },
  };
  const clientOnly = {
    ...entry, id: uuid(33), action: "receivable.payment", record: { ...record, id: 42 }, related: [],
    details: { jobId: null, paymentId: 74 },
  };
  const created = {
    ...entry, id: uuid(34), action: "receivable.create", record: { ...record, label: "FV-1041" }, related: [job],
    details: { jobId: 31, documentNumber: "FV-1041" },
  };
  const fetcher = serve(() => Response.json(page([linked, clientOnly, created])));
  const user = userEvent.setup();
  render(<AuditHistory />);
  const grid = await screen.findByRole("grid", { name: "Historial de auditoría" });
  const [, linkedRow, clientOnlyRow, createdRow] = within(grid).getAllByRole("row");
  expect(within(linkedRow).getByText("Cobros")).toBeVisible();
  expect(within(linkedRow).getByText("Documento por cobrar")).toBeVisible();
  expect(within(linkedRow).getByText("N.º 41")).toBeVisible();
  expect(within(linkedRow).getByText("Pago de cliente registrado")).toBeVisible();
  expect(linkedRow).toHaveTextContent("Obra: OBR-001");
  expect(linkedRow).toHaveTextContent("ID de pago: 73");
  expect(clientOnlyRow).toHaveTextContent("ID de pago: 74");
  expect(clientOnlyRow).not.toHaveTextContent("Obra:");
  expect(within(createdRow).getByText("Documento por cobrar registrado")).toBeVisible();
  expect(within(createdRow).getByText("N.º 41")).toBeVisible();
  expect(createdRow).toHaveTextContent("Obra: OBR-001");
  expect(createdRow).not.toHaveTextContent("ID de pago:");
  expect(grid).not.toHaveTextContent(/30000|70000|TR-4012|FV-1041/);

  await choose(user, /Módulo/, "Cobros");
  await user.click(screen.getByRole("button", { name: /Acción/ }));
  expect((await screen.findAllByRole("option")).map(option => option.textContent)).toEqual([
    "Todas las acciones", "Documento por cobrar registrado", "Pago de cliente registrado",
  ]);
  await user.click(screen.getByRole("option", { name: "Pago de cliente registrado" }));
  await choose(user, /Tipo de registro/, "Documento por cobrar");
  await user.type(screen.getByLabelText("N.º de registro"), "41");
  await user.click(screen.getByRole("button", { name: "Buscar" }));
  await waitFor(() => expect(eventQueries(fetcher).at(-1)).toEqual({
    module: "receivables", action: "receivable.payment", entity: "receivable", recordId: "41", limit: "20", offset: "0",
  }));
});

it("distinguishes an empty history from a search without results", async () => {
  const fetcher = serve(() => Response.json(page([], 0)));
  const user = userEvent.setup();
  render(<AuditHistory />);
  expect(await screen.findByText("Aún no hay operaciones registradas")).toBeVisible();
  await choose(user, /Módulo/, "Clientes");
  await user.click(screen.getByRole("button", { name: "Buscar" }));
  expect(await screen.findByText("Sin resultados para estos filtros")).toBeVisible();
  expect(eventQueries(fetcher).at(-1)).toEqual({ module: "clients", limit: "20", offset: "0" });
});

it("loads every page of people for the Responsable filter and survives when they are unavailable", async () => {
  const people = Array.from({ length: 101 }, (_, index) => ({ id: index + 1, displayName: `Persona ${String(index + 1).padStart(3, "0")}` }));
  const fetcher = serve(undefined, url => {
    const offset = Number(url.searchParams.get("offset"));
    return Response.json({ items: people.slice(offset, offset + 100), total: people.length, limit: 100, offset });
  });
  const user = userEvent.setup();
  const view = render(<AuditHistory />);
  await screen.findByRole("grid");
  await user.click(screen.getByRole("button", { name: /Responsable/ }));
  expect(await screen.findByRole("option", { name: "Persona 101" })).toBeInTheDocument();
  expect(requested(fetcher, "/api/audit/actors").map(query => query.offset)).toEqual(["0", "100"]);
  view.unmount();

  serve(undefined, () => Response.json({ code: "AUDIT_UNAVAILABLE" }, { status: 503 }));
  render(<AuditHistory />);
  expect(await screen.findByRole("grid")).toBeVisible();
  expect(await screen.findByText(/No pudimos cargar la lista de responsables/)).toBeVisible();
});
