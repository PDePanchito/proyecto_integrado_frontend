import { expect, it } from "vitest";
import { newSupplier, supplierDraft } from "./supplier";
import { supplierFixture, supplierWithoutBankFixture } from "./supplier.fixtures";
import { validateSupplier, validateSupplierSearch } from "./supplier-validation";

it("normalizes a create draft without mutating it", () => {
  const draft = supplierDraft(supplierFixture);
  draft.supplierCode = " prv-01 "; draft.rut = "66.666.666-6"; draft.contact.phone = " +56 9 0000 0001 "; draft.paymentDays = " 30 ";
  draft.paymentTerms = " "; draft.bankAccount = { bank: " Banco Demo ", accountType: "vista", accountNumber: " demo 0000-0001 " };
  const { value, errors } = validateSupplier(draft);
  expect(errors).toEqual({});
  expect(value).toEqual({ ...supplierDraft(supplierFixture), supplierCode: "PRV-01", paymentDays: 30, paymentTerms: null,
    bankAccount: { bank: "Banco Demo", accountType: "vista", accountNumber: "DEMO0000-0001" } });
  expect(draft.rut).toBe("66.666.666-6");
});
it("requires the create fields in form order", () => {
  expect(Object.keys(validateSupplier(newSupplier()).errors)).toEqual([
    "supplierCode", "rut", "legalName", "businessLine", "paymentDays", "contact.name", "contact.email",
  ]);
});
it.each([
  ["0", true], ["365", true], ["030", true], ["366", false], ["-1", false], ["1.5", false], ["1e2", false], ["treinta", false], [" ", false],
])("validates payment days %j", (days, accepted) => {
  const draft = supplierDraft(supplierFixture); draft.paymentDays = days;
  expect(validateSupplier(draft).errors.paymentDays === undefined).toBe(accepted);
});
it.each([
  ["PRV-01", true], ["prv_02", true], ["P", true], ["X".repeat(40), true], ["X".repeat(41), false], ["PRV 01", false], ["-PRV", false],
  ["PRV.01", false], ["PRV\n01", false],
])("validates supplier code %j", (code, accepted) => {
  const draft = supplierDraft(supplierFixture); draft.supplierCode = code;
  expect(validateSupplier(draft).errors.supplierCode === undefined).toBe(accepted);
});
it.each([
  [{ bank: "", accountType: "", accountNumber: "" }, ["bankAccount.bank", "bankAccount.accountType", "bankAccount.accountNumber"]],
  [{ bank: "Banco", accountType: "corriente", accountNumber: "123" }, ["bankAccount.accountNumber"]],
  [{ bank: "Banco", accountType: "corriente", accountNumber: "12$45" }, ["bankAccount.accountNumber"]],
  [{ bank: "Banco", accountType: "corriente", accountNumber: "-1234" }, ["bankAccount.accountNumber"]],
  [{ bank: "Banco", accountType: "corriente", accountNumber: "1".repeat(31) }, ["bankAccount.accountNumber"]],
  [{ bank: "Banco", accountType: "corriente", accountNumber: "1234\t5" }, ["bankAccount.accountNumber"]],
  [{ bank: "B".repeat(101), accountType: "ahorro", accountNumber: "1".repeat(30) }, ["bankAccount.bank"]],
] as const)("validates a bank account %j", (bankAccount, fields) => {
  const draft = supplierDraft(supplierFixture); draft.bankAccount = { ...bankAccount };
  expect(Object.keys(validateSupplier(draft).errors)).toEqual(fields);
});
it("keeps a removed account as null and never invents one for roles that did not receive it", () => {
  const draft = supplierDraft(supplierFixture); draft.bankAccount = null;
  expect(validateSupplier(draft, "edit").value.bankAccount).toBeNull();
  expect(validateSupplier(supplierDraft(supplierWithoutBankFixture), "edit").value).not.toHaveProperty("bankAccount");
});
it("does not validate the code on edit and limits contact mode to the contact", () => {
  const draft = supplierDraft(supplierFixture); draft.supplierCode = "código viejo"; draft.rut = "1-1"; draft.paymentDays = "999";
  expect(validateSupplier(draft, "contact").errors).toEqual({});
  expect(Object.keys(validateSupplier(draft, "edit").errors)).toEqual(["rut", "paymentDays"]);
  draft.contact = { name: "\tContacto", email: null, phone: null };
  expect(Object.keys(validateSupplier(draft, "contact").errors)).toEqual(["contact.name", "contact.email"]);
});
it("accepts searches up to 100 characters and rejects control characters", () => {
  expect(validateSupplierSearch("")).toBeUndefined();
  expect(validateSupplierSearch(`  ${"a".repeat(100)}  `)).toBeUndefined();
  expect(validateSupplierSearch("a".repeat(101))).toMatch(/100/);
  expect(validateSupplierSearch("🧊".repeat(51))).toMatch(/100/);
  expect(validateSupplierSearch("a\u0000b")).toMatch(/formato/);
});
