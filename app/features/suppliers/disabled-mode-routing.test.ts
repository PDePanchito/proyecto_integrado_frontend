import { RouterContextProvider } from "react-router";
import { expect, it } from "vitest";
import { runtimeSettingsContext } from "../auth/session.server";
import { loader } from "../../root";

type Settings = { OMEGA_LOGIN_ENABLED?: string; OMEGA_API_ORIGIN?: string; NODE_ENV?: string };
const disabled: Settings = { OMEGA_LOGIN_ENABLED: "false" };
const enabled: Settings = { OMEGA_LOGIN_ENABLED: "true", NODE_ENV: "development" };

async function visit(pathname: string, settings: Settings) {
  const context = new RouterContextProvider();
  context.set(runtimeSettingsContext, settings);
  const request = new Request("https://omega.test" + pathname);
  try {
    const result = await loader({ request, url: new URL(request.url), pattern: "/", params: {}, context });
    return { rendered: result.data };
  } catch (thrown) {
    if (thrown instanceof Response) return { status: thrown.status };
    throw thrown;
  }
}

it("returns 404 for supplier routes when login is disabled", async () => {
  expect(await visit("/suppliers", disabled)).toEqual({ status: 404 });
  expect(await visit("/suppliers/1", disabled)).toEqual({ status: 404 });
});
it("keeps hiding the other gated sections while serving the home shell in disabled mode", async () => {
  expect(await visit("/clients", disabled)).toEqual({ status: 404 });
  expect(await visit("/", disabled)).toEqual({ rendered: "disabled" });
});
it("serves supplier routes once login is enabled", async () => {
  expect(await visit("/suppliers", enabled)).toEqual({ rendered: "enabled" });
  expect(await visit("/suppliers/1", enabled)).toEqual({ rendered: "enabled" });
});
