import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
const names = [
  "platform",
  "project",
  "library",
  "notices",
  "finance",
  "task-center",
];
const module = process.env.OA_MODULE || "platform";
if (!names.includes(module)) throw new Error("未知前端模块");
export default defineConfig({
  root: path.resolve("apps", module, "web"),
  envDir: process.cwd(),
  cacheDir: path.resolve(".runtime", "vite-" + module),
  publicDir: path.resolve("public"),
  base: module === "platform" ? "/" : `/${module}/`,
  plugins: [react()],
  build: { outDir: path.resolve("dist/web", module), emptyOutDir: true },
  server: {
    host: "127.0.0.1",
    port: 5173 + names.indexOf(module),
    strictPort: true,
    fs: { allow: [process.cwd()] },
    proxy: {
      "/api": "http://127.0.0.1:3001",
      ...(module === "platform"
        ? Object.fromEntries(
            names
              .slice(1)
              .map((n, i) => [
                "/" + n,
                { target: `http://127.0.0.1:${5174 + i}`, ws: true },
              ]),
          )
        : {}),
    },
    hmr: {
      clientPort: 5173,
      path: "/hmr",
    },
  },
});
