import { cloudflare } from "@cloudflare/vite-plugin";
import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    cloudflare({ viteEnvironment: { name: "ssr" } }),
    reactRouter(),
    tailwindcss(),
  ],
  server: {
    proxy: process.env.OMEGA_LOGIN_ENABLED === "true"
      ? { "^/api/": { target: process.env.OMEGA_API_ORIGIN ?? "http://127.0.0.1:3000" } } : undefined,
  },
  resolve: {
    tsconfigPaths: true,
  },
  build: {
    // esbuild chokes on Tailwind v4 empty :is() from @apply motion-reduce
    cssMinify: "lightningcss",
  },
});
