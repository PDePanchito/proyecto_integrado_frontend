import type { AuditActor, AuditEvent, AuditReference } from "./audit-api";

export const moduleLabels = {
  inventory: "Inventario", items: "Artículos", clients: "Clientes", suppliers: "Proveedores", jobs: "Obras", costing: "Costeo",
  files: "Archivos", service_sheets: "Hojas de servicio", auth: "Accesos", budgets: "Presupuestos",
  receivables: "Cobros", purchase_orders: "Órdenes de compra",
  payables: "Cuentas por pagar",
} as const;
export const entityLabels = {
  warehouse: "Bodega", movement: "Movimiento", reversal_request: "Solicitud de reversa", count: "Conteo", item: "Artículo",
  client: "Cliente", supplier: "Proveedor", job: "Obra", labor_rate: "Tarifa de mano de obra", file: "Archivo",
  service_sheet: "Hoja de servicio", account: "Cuenta", budget: "Presupuesto",
  receivable: "Documento por cobrar", purchase_order: "Orden de compra",
  payable: "Factura por pagar",
} as const;
export const actionLabels = {
  "warehouse.create": "Creación de bodega",
  "movement.create": "Movimiento de inventario",
  "reversal.request": "Solicitud de reversa",
  "reversal.authorize": "Reversa autorizada",
  "reversal.reject": "Reversa rechazada",
  "count.create": "Conteo registrado",
  "count.authorize": "Conteo autorizado",
  "count.reject": "Conteo rechazado",
  "client.create": "Cliente creado",
  "client.update": "Cliente actualizado",
  "client.contact.update": "Contacto de cliente actualizado",
  "client.delete": "Cliente eliminado",
  "item.create": "Artículo creado",
  "item.update": "Artículo actualizado",
  "supplier.create": "Proveedor creado",
  "supplier.update": "Proveedor actualizado",
  "supplier.contact.update": "Contacto de proveedor actualizado",
  "job.create": "Obra creada",
  "job.update": "Obra actualizada",
  "job.assign": "Asignación de obra actualizada",
  "job.close": "Obra finalizada",
  "labor_rate.create": "Tarifa de mano de obra registrada",
  "file.upload": "Archivo subido",
  "file.attach": "Archivo asociado a una obra",
  "file.delete": "Archivo eliminado",
  "service_sheet.create": "Hoja de servicio creada",
  "service_sheet.update": "Hoja de servicio actualizada",
  "service_sheet.correct": "Corrección de hoja de servicio creada",
  "service_sheet.submit": "Hoja de servicio enviada",
  "service_sheet.approve": "Hoja de servicio aprobada",
  "budget.create": "Presupuesto creado",
  "budget.revise": "Nueva versión de presupuesto creada",
  "budget.update": "Presupuesto actualizado",
  "budget.send": "Presupuesto enviado",
  "budget.approve": "Presupuesto aprobado",
  "budget.reject": "Presupuesto rechazado",
  "budget.link": "Presupuesto vinculado a la obra",
  "receivable.create": "Documento por cobrar registrado",
  "receivable.payment": "Pago de cliente registrado",
  "purchase_order.create": "Orden de compra registrada",
  "payable.create": "Factura por pagar registrada",
  "payable.payment": "Pago a proveedor registrado",
  "auth.login_succeeded": "Inicio de sesión",
  "auth.login_failed": "Inicio de sesión rechazado",
  "auth.logout": "Cierre de sesión",
  "auth.account_locked": "Cuenta bloqueada temporalmente",
  "auth.session_expired": "Sesión vencida",
  "auth.account_deactivate": "Cuenta desactivada",
  "auth.account_reactivate": "Cuenta reactivada",
  "auth.account_change_denied": "Cambio de cuenta rechazado",
  "auth.password_recovery_issued": "Enlace de recuperación generado",
  "auth.password_recovery_completed": "Contraseña restablecida",
} as const;
export const movementTypeLabels = {
  ingreso_compra: "Ingreso por compra",
  egreso_obra: "Salida a obra",
  devolucion_obra: "Devolución de obra",
  merma: "Merma",
  reversa: "Reversa",
  ajuste_conteo: "Ajuste por conteo",
} as const;
const slotLabels = {
  before: "Foto antes", during: "Foto durante", after: "Foto después", signature: "Firma", document: "Documento PDF",
} as const;
const fileDeleteReasons = { author: "Eliminado por quien lo subió", orphan_expired: "Vencido sin asociar a una obra (24 horas)" } as const;
const clientFieldLabels = {
  rut: "RUT",
  legalName: "Razón social",
  businessLine: "Giro",
  "address.line": "Dirección",
  "address.commune": "Comuna",
  "address.region": "Región",
  "address.postalCode": "Código postal",
  "contact.name": "Nombre de contacto",
  "contact.email": "Correo de contacto",
  "contact.phone": "Teléfono de contacto",
  "representative.name": "Nombre del representante",
  "representative.rut": "RUT del representante",
  paymentTerms: "Condiciones de pago",
} as const;
const supplierFieldLabels = {
  rut: "RUT",
  legalName: "Razón social",
  businessLine: "Giro",
  "contact.name": "Nombre de contacto",
  "contact.email": "Correo de contacto",
  "contact.phone": "Teléfono de contacto",
  paymentTerms: "Condiciones de pago",
  paymentDays: "Plazo de pago",
  isActive: "Estado",
} as const;
const itemFieldLabels = {
  name: "Nombre",
  unit: "Unidad",
  currentListPrice: "Precio de lista",
  minimumStock: "Stock mínimo",
  criticalStock: "Stock crítico",
  location: "Ubicación en bodega",
  description: "Descripción",
  isActive: "Estado",
} as const;
const failureReasons = { validation_failed: "Datos no válidos", permission_denied: "Sin permiso" } as const;
const expiryReasons = { idle: "Inactividad", absolute: "Duración máxima de la sesión" } as const;
const accountOperations = { deactivate: "Desactivación", reactivate: "Reactivación" } as const;
const accountDenialReasons = { FORBIDDEN: "Sin permiso", NOT_FOUND: "Cuenta no disponible",
  LAST_ACTIVE_MANAGER: "Última cuenta activa de Gerencia" } as const;

export function labelOf(labels: Readonly<Record<string, string>>, value: unknown) {
  return typeof value === "string" && Object.hasOwn(labels, value) ? labels[value] : undefined;
}

const positive = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const sizeFormat = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 1 });
const fileSize = (bytes: number) => bytes < 1024 * 1024
  ? `${sizeFormat.format(bytes / 1024)} KB` : `${sizeFormat.format(bytes / (1024 * 1024))} MB`;

// Callers always show the record type next to this text, so the fallback is just the number.
export function referenceText(reference: AuditReference) {
  // Financial documents are identified by ID in audit history, regardless of any incoming label.
  if (reference.kind === "receivable" || reference.kind === "payable") return `N.º ${reference.id}`;
  return reference.label ?? `N.º ${reference.id}`;
}

export function actorName(actor: AuditActor) {
  if (actor.kind === "system") return "Sistema";
  return actor.displayName ?? `Cuenta ${actor.id}`;
}

const timeZone = "America/Santiago";
const dateFormat = new Intl.DateTimeFormat("es-CL", { timeZone, day: "2-digit", month: "2-digit", year: "numeric" });
const timeFormat = new Intl.DateTimeFormat("es-CL", { timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

export function formatOccurredAt(value: string) {
  const instant = new Date(value);
  return { date: dateFormat.format(instant), time: timeFormat.format(instant) };
}

export type EventDescription = {
  operation: string;
  variant?: string;
  failure?: string;
  record?: { kind: string; text: string };
  details: [term: string, value: string][];
};

// Only these allowlisted terms are rendered; any other detail the API may add stays hidden.
export function describeEvent(event: AuditEvent): EventDescription {
  const { details: data, related } = event;
  const details: [string, string][] = [];
  const add = (term: string, value: string | undefined) => { if (value) details.push([term, value]); };
  const reference = (kind: string, id: unknown) => positive(id)
    ? referenceText(related.find(item => item.kind === kind && item.id === id) ?? { kind, id, label: null })
    : undefined;
  const versions = positive(data.versionBefore) && positive(data.versionAfter)
    ? `de ${data.versionBefore} a ${data.versionAfter}` : undefined;
  const place = () => {
    add("Bodega", reference("warehouse", data.warehouseId));
    add("Artículo", reference("item", data.itemId));
  };
  // Accounts read like actors: their display name, or "Cuenta N" when the name is unavailable.
  const account = (id: unknown) => positive(id)
    ? related.find(item => item.kind === "account" && item.id === id)?.label ?? `Cuenta ${id}`
    : undefined;
  const accounts = (ids: unknown) => Array.isArray(ids)
    ? ids.map(account).filter(name => name !== undefined).join(", ")
    : undefined;
  // Compares IDs, not names, because two accounts can share a display name.
  const transition = (before: unknown, after: unknown, name: (id: unknown) => string | undefined) => {
    const from = name(before), to = name(after);
    if (!from || !to) return undefined;
    return before === after ? `${from} (sin cambio)` : `de ${from} a ${to}`;
  };
  const client = (id: unknown) => reference("client", id);
  const version = () => add("Versión", positive(data.version) ? String(data.version) : undefined);
  const changedFields = (labels: Readonly<Record<string, string>>, extra: string[] = []) => {
    const fields = Array.isArray(data.changedFields) ? data.changedFields : [];
    const names = new Set([...fields.map(field => labelOf(labels, field) ?? "Otro campo"), ...extra]);
    add("Campos modificados", [...names].join(", "));
    add("Versión", versions);
  };
  // Files store the service sheet version ID in sheetId, never the sheet's sequence number.
  const fileContext = () => {
    add("Obra", reference("job", data.jobId));
    add("ID de versión", positive(data.sheetId) ? String(data.sheetId) : undefined);
  };
  // The event carries the stored version ID, which is distinct from its sequence number.
  const jobVersion = () => {
    add("Obra", reference("job", data.jobId));
    add("ID de versión", positive(data.versionId) ? String(data.versionId) : undefined);
  };

  switch (event.action) {
    case "warehouse.create":
      if (event.outcome === "failure") add("Motivo", labelOf(failureReasons, data.reason));
      break;
    case "movement.create": {
      add("Bodega", reference("warehouse", data.warehouseId));
      add("Obra", reference("job", data.jobId));
      add("Movimiento revertido", reference("movement", data.reversesId));
      add("Conteo", reference("count", data.countId));
      const items = related.filter(item => item.kind === "item").map(referenceText);
      const lines = positive(data.lineCount) ? Math.max(data.lineCount, items.length) : items.length;
      const rest = lines - items.length;
      if (items.length) add(lines === 1 ? "Artículo" : "Artículos", `${items.join(", ")}${rest > 0 ? ` y ${rest} más` : ""}`);
      break;
    }
    case "reversal.request":
      add("Movimiento", reference("movement", data.movementId));
      if (data.status === "pending") add("Estado", "Pendiente de autorización");
      break;
    case "reversal.authorize":
      add("Movimiento", reference("movement", data.movementId));
      add("Movimiento de reversa", reference("movement", data.reversalMovementId));
      break;
    case "reversal.reject":
      add("Movimiento", reference("movement", data.movementId));
      break;
    case "count.create":
      place();
      if (data.status === "pending") add("Resultado", "Con diferencia, pendiente de autorización");
      if (data.status === "closed") add("Resultado", "Sin diferencias, conteo cerrado");
      break;
    case "count.authorize":
      place();
      add("Movimiento de ajuste", reference("movement", data.adjustmentMovementId));
      break;
    case "count.reject":
      place();
      break;
    case "client.create":
    case "item.create":
    case "supplier.create":
      version();
      break;
    case "client.update":
    case "client.contact.update":
      changedFields(clientFieldLabels);
      break;
    case "client.delete":
      add("Versión", versions);
      break;
    case "item.update":
      changedFields(itemFieldLabels);
      break;
    case "supplier.update":
    case "supplier.contact.update":
      // The API reports a bank account change only as this flag, never its data.
      changedFields(supplierFieldLabels, data.bankAccountChanged === true ? ["Cuenta bancaria"] : []);
      break;
    case "job.create":
      add("Cliente", client(data.clientId));
      add("Supervisor", account(data.supervisorId));
      add("Técnicos", accounts(data.technicianIds));
      break;
    case "job.update":
      add("Cliente", transition(data.clientIdBefore, data.clientIdAfter, client));
      break;
    case "job.assign":
      add("Supervisor", transition(data.supervisorIdBefore, data.supervisorIdAfter, account));
      add("Técnicos agregados", accounts(data.addedTechnicianIds));
      add("Técnicos retirados", accounts(data.removedTechnicianIds));
      break;
    case "job.close":
      if (data.status === "finalizada") add("Estado", "Finalizada");
      break;
    case "file.upload":
      add("Tipo", labelOf(slotLabels, data.slot));
      add("Tamaño", positive(data.byteSize) ? fileSize(data.byteSize) : undefined);
      fileContext();
      break;
    case "file.attach":
      add("Tipo", labelOf(slotLabels, data.slot));
      fileContext();
      break;
    case "file.delete":
      fileContext();
      add("Motivo", labelOf(fileDeleteReasons, data.reason));
      break;
    case "service_sheet.create":
    case "service_sheet.submit":
    case "budget.create":
    case "budget.revise":
    case "budget.update":
    case "budget.send":
    case "budget.approve":
    case "budget.reject":
    case "budget.link":
      jobVersion();
      break;
    case "service_sheet.update":
      jobVersion();
      add("Revisión", versions);
      break;
    case "service_sheet.correct":
      jobVersion();
      add("Reemplaza a", positive(data.replacesVersionId) ? `ID de versión ${data.replacesVersionId}` : undefined);
      break;
    case "service_sheet.approve":
      jobVersion();
      add("Origen", "Automática al enviar la hoja");
      break;
    case "payable.create":
    case "payable.payment":
      add("Proveedor", reference("supplier", data.supplierId));
      if (event.action === "payable.payment" && positive(data.paymentId)) add("ID de pago", String(data.paymentId));
      break;
    case "receivable.create":
    case "receivable.payment":
      add("Obra", reference("job", data.jobId));
      if (event.action === "receivable.payment" && positive(data.paymentId)) add("ID de pago", String(data.paymentId));
      break;
    case "purchase_order.create":
      add("Proveedor", reference("supplier", data.supplierId));
      add("Artículos", positive(data.lineCount) ? String(data.lineCount) : undefined);
      break;
    case "auth.login_failed":
      if (data.reason === "invalid_credentials") add("Motivo", "Credenciales no aceptadas");
      break;
    case "auth.session_expired":
      add("Motivo", labelOf(expiryReasons, data.reason));
      break;
    case "auth.account_change_denied":
      add("Acción solicitada", labelOf(accountOperations, data.operation));
      add("Motivo", labelOf(accountDenialReasons, data.reason));
      break;
  }

  return {
    operation: labelOf(actionLabels, event.action) ?? "Operación no reconocida",
    variant: event.action === "movement.create" ? labelOf(movementTypeLabels, data.type) : undefined,
    failure: event.outcome === "failure" ? "Intento rechazado" : undefined,
    record: event.record
      ? { kind: labelOf(entityLabels, event.record.kind) ?? "Registro", text: referenceText(event.record) }
      : undefined,
    details,
  };
}
