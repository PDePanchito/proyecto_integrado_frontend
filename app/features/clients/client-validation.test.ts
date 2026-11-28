import { expect, it } from "vitest";
import { clientInput, newClient } from "./client";
import { clientFixture } from "./client.fixtures";
import { validateClient } from "./client-validation";

it("normalizes editable fields without mutating the draft or retaining server metadata", () => {
  const draft = clientInput(clientFixture);
  draft.rut = "77.777.777-7"; draft.contact.phone = " +56 9 0000 0001 "; draft.address.postalCode = " ";
  const { value, errors } = validateClient(draft);
  expect(errors).toEqual({}); expect(value.rut).toBe("77777777-7"); expect(value.contact.phone).toBe("+56900000001");
  expect(value.address.postalCode).toBeNull(); expect(value).not.toHaveProperty("id"); expect(draft.rut).toContain(".");
});
it("requires all delivered create fields", () => {
  expect(Object.keys(validateClient(newClient()).errors).sort()).toEqual([
    "address.commune", "address.line", "address.region", "businessLine", "contact.email", "contact.name", "legalName", "rut",
  ]);
});
it.each([
  [" solo@example.test ", null, true], [null, " +56 9 0000 0001 ", true], ["ambos@example.test", "+56900000001", true],
  [null, null, false], [" ", " ", false], ["a..b@example.test", null, false], ["a@example.c", null, false],
  ["a@example.test", "900000001", false], [null, "+012345678", false], [null, "+1234567", false],
  [null, "+1234567890123456", false], [null, "+56900000001\n", false], ["a@example.test\n", null, false],
])("validates email %s and international phone %s", (email, phone, accepted) => {
  const draft = clientInput(clientFixture); draft.contact = { ...draft.contact, email, phone };
  expect(Object.keys(validateClient(draft).errors).length === 0).toBe(accepted);
});
it("accepts nullable representative RUT but validates its name and any supplied verifier", () => {
  const draft = clientInput(clientFixture); draft.representative = { name: "Representante ficticio", rut: " " };
  expect(validateClient(draft)).toMatchObject({ errors: {}, value: { representative: { rut: null } } });
  draft.representative = { name: " ", rut: "77777777-8" };
  expect(Object.keys(validateClient(draft).errors)).toEqual(["representative.name", "representative.rut"]);
});
it.each([
  ["legalName", 200], ["businessLine", 200], ["address.line", 250], ["address.commune", 100], ["address.region", 100],
  ["address.postalCode", 20], ["contact.name", 150], ["paymentTerms", 500],
])("enforces the delivered length for %s", (path, limit) => {
  const draft = clientInput(clientFixture);
  const keys = path.split("."); const parent = keys.length === 1 ? draft : Reflect.get(draft, keys[0]);
  Reflect.set(parent, keys.at(-1)!, "x".repeat(Number(limit)));
  expect(validateClient(draft).errors[path]).toBeUndefined();
  Reflect.set(parent, keys.at(-1)!, "x".repeat(Number(limit) + 1));
  expect(validateClient(draft).errors[path]).toBeTruthy();
});
it("rejects controls before trimming and limits management validation to contact", () => {
  const draft = clientInput(clientFixture); draft.legalName = "\n"; draft.address.line = "";
  expect(validateClient(draft, true).errors).toEqual({});
  expect(validateClient(draft).errors).toHaveProperty("legalName");
  draft.contact.name = "\tContacto";
  expect(validateClient(draft, true).errors["contact.name"]).toBeTruthy();
});
