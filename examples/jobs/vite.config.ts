import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { jobsMockApi } from "./mock-api-plugin";

export default defineConfig(({ command, isPreview }) => {
  if (command !== "serve" || isPreview) throw new Error("Jobs preview only supports Vite development serving.");
  return {
    root: fileURLToPath(new URL(".", import.meta.url)),
    plugins: [tailwindcss(), jobsMockApi()],
    server: {
      host: "127.0.0.1",
      fs: { allow: [fileURLToPath(new URL("../../", import.meta.url))] },
    },
  };
});
