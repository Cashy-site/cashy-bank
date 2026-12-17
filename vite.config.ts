import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// `npm run dev` serves the page only. For the /api proxy run `npm run dev:full`
// (wrangler pages dev, which reads secrets from .dev.vars). The dev server forwards /api there.
export default defineConfig({
  plugins: [react()],
  build: {
    target: "es2022",
    sourcemap: false,
    // Never inline fonts as data: URLs; the CSP only allows fonts from our own origin ('self').
    assetsInlineLimit: (file) => (/\.(woff2?|ttf|otf)$/.test(file) ? false : undefined),
    // Three pages: the app (index.html), the static /security page and the 404 page (no wallet code in either).
    rolldownOptions: { input: { main: "index.html", security: "security.html", notFound: "404.html" } },
  },
  server: {
    port: 5180,
    strictPort: true,
    proxy: { "/api": "http://127.0.0.1:8788" },
  },
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
  },
});
