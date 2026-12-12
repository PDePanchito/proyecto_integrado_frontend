import type { ReceivableDocument } from "../../app/features/receivables/receivable-list";
import type { PaymentSubmission } from "../../app/features/receivables/payment-entry";
import type { NewReceivable } from "../../app/features/receivables/document-entry";
import { scaleDecimalToBigInt } from "../../app/features/items/item-validation";

export const customers = [
  { id: "C1", label: "Frutícola Valle Azul", jobs: [{ id: "O1", label: "Mantención de cámara de frío" }] },
  { id: "C2", label: "Productora Las Araucarias", jobs: [{ id: "O2", label: "Revisión de equipo de refrigeración" }] },
];

type RecordWithPayments = NewReceivable & { id: string; payments: PaymentSubmission[] };
const cents = (value: string) => scaleDecimalToBigInt(value, 2);
const decimal = (value: bigint) => `${value / 100n}.${String(value % 100n).padStart(2, "0")}`;
const pesos = (value: string) => {
  const [units, fraction] = value.split(".");
  return "$" + BigInt(units).toLocaleString("es-CL") + (fraction === "00" ? "" : "," + fraction);
};
const date = (value: string) => value.split("-").reverse().join("-");
const remaining = (doc: RecordWithPayments) =>
  doc.payments.reduce((sum, payment) => sum - cents(payment.amount), cents(doc.amount));

// Simulates a server snapshot only in the isolated example. A reload starts a new rehearsal.
export function createReceivableDemo() {
  const records: RecordWithPayments[] = [
    { id: "1", documentNumber: "FV-1041", clientId: "C1", jobId: "O1", amount: "100000.00", dueOn: "2026-12-05",
      payments: [{ idempotencyKey: "AB-001", documentId: "1", date: "2026-12-04", amount: "30000.00", reference: "TR-4012" }] },
    { id: "2", documentNumber: "FV-1042", clientId: "C2", jobId: "O2", amount: "85000.00", dueOn: "2026-12-20", payments: [] },
  ];
  return {
    list() {
      return records.map(record => {
        const client = customers.find(c => c.id === record.clientId)!;
        const balance = remaining(record);
        const view: ReceivableDocument = {
          id: record.id, documentNumber: record.documentNumber, client: client.label,
          job: client.jobs.find(job => job.id === record.jobId)?.label ?? "Sin obra asociada",
          amount: pesos(record.amount), dueDate: date(record.dueOn), balance: pesos(decimal(balance)),
          status: balance === 0n ? "paid" : record.dueOn < "2026-12-12" ? "overdue" : "pending",
          payments: record.payments.map(p => ({
            id: p.idempotencyKey, date: date(p.date), amount: pesos(p.amount), reference: p.reference, recordedBy: "Finanzas Demo",
          })),
        };
        return { view, remainingBalance: decimal(balance) };
      });
    },
    add(document: NewReceivable) {
      if (records.some(r => r.clientId === document.clientId &&
        r.documentNumber.toUpperCase() === document.documentNumber.toUpperCase())) return false;
      records.unshift({ ...document, id: crypto.randomUUID(), payments: [] });
      return true;
    },
    pay(operation: PaymentSubmission) {
      const record = records.find(r => r.id === operation.documentId)!;
      const receipt = record.payments.find(p => p.idempotencyKey === operation.idempotencyKey);
      if (receipt) return receipt.amount === operation.amount && receipt.date === operation.date && receipt.reference === operation.reference;
      if (cents(operation.amount) > remaining(record)) return false;
      record.payments.unshift({ ...operation });
      return true;
    },
  };
}
