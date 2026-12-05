// @vitest-environment node
import { expect, it } from "vitest";

it("loads the client API without browser globals in SSR", async () => {
  expect(typeof window).toBe("undefined");
  const { isClientSearchUnsupported } = await import("./client-api");
  expect(isClientSearchUnsupported()).toBe(false);
});
