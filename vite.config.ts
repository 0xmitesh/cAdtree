import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { defineConfig, loadEnv, type ViteDevServer } from "vite";
import { contentSecurityPolicyPlugin } from "./src/security/content-security-policy.ts";

export default defineConfig(({ command, mode }) => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      ...(command === "build"
        ? [contentSecurityPolicyPlugin(loadEnv(mode, import.meta.dirname, "VITE_"))]
        : []),
      ...(command === "serve" &&
      (process.env.CADTREE_TEST_AUTH === "1" || mode === "synthetic")
        ? [
            {
              name: "cadtree-browser-test-auth",
              transformIndexHtml() {
                return [
                  {
                    tag: "script",
                    attrs: { type: "module", src: "/tests/browser-test-auth.ts" },
                    injectTo: "head-prepend" as const,
                  },
                ];
              },
            },
          ]
        : []),
      ...(command === "serve" && mode === "synthetic"
        ? [
            {
              name: "synthetic-development-home",
              configureServer(server: ViteDevServer) {
                server.middlewares.use((request, _response, next) => {
                  if (request.url === "/")
                    request.url = "/tests/synthetic.html";
                  next();
                });
              },
            },
          ]
        : []),
    ],
    resolve: {
      alias: {
        "@": path.resolve(import.meta.dirname, "."),
      },
    },
  };
});
