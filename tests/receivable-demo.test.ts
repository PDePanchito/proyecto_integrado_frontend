import { expect, it } from "vitest";
import { createReceivableDemo } from "../examples/components/receivable-demo";

it("shows a single payment after replay and settles the document at the exact balance in the preview", () => {
  const demo = createReceivableDemo();
  const document = { documentNumber: "FV-1043", clientId: "C1", amount: "100000.00", dueOn: "2026-12-12" };
  expect(demo.add(document)).toBe(true);
  const row = () => demo.list().find(entry => entry.view.documentNumber === "FV-1043")!;
  expect(row().view.status).toBe("pending");
  const payment = {
    documentId: row().view.id, amount: "30000.00", reference: "TR-01", date: "2026-12-12", idempotencyKey: "key-1",
  };
  expect(demo.pay(payment)).toBe(true);
  expect(demo.pay({ ...payment })).toBe(true);
  expect(row().view.payments).toHaveLength(1);
  expect(row().view.balance).toBe("$70.000");
  expect(demo.pay({ ...payment, amount: "70000.00", idempotencyKey: "key-2", reference: "TR-02" })).toBe(true);
  expect(row().view).toMatchObject({ balance: "$0", status: "paid" });
});
