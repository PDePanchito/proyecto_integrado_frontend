import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
export default defineConfig(({ command, isPreview }) => {
  if (command !== "serve" || isPreview) throw new Error("Sheets preview supports development only.");
  return { root: fileURLToPath(new URL(".", import.meta.url)), plugins: [tailwindcss()],
    server: { host: "127.0.0.1", fs: { allow: [fileURLToPath(new URL("../../", import.meta.url))] } } };
});
