// @vitest-environment node
import { expect, it } from "vitest";
import { createFilesApi } from "./file-api";

it("can import and construct the adapter without a browser", () => {
  expect(typeof window).toBe("undefined");
  expect(createFilesApi().getFile).toBeTypeOf("function");
});
