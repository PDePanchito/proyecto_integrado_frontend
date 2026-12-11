// @vitest-environment node
import { expect, it } from "vitest";
import { createSheetsApi } from "./sheet-api";
it("constructs the adapter without reading browser globals during SSR", () => {
  expect(typeof window).toBe("undefined");
  expect(createSheetsApi()).toHaveProperty("list");
});
