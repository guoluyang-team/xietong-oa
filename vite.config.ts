import { teamModule } from "./packages/contracts/modules.ts";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { defineConfig } from "vite";
import { moduleRelease } from "./scripts/oa-release-lib.ts";
import { modules, serviceIds } from "./packages/server/module-registry.ts";
const names = [...serviceIds, "team"];
const webPort = (name: string) =>
  name === "platform" ? 5173 : name === "team" ? 5181 : modules[name].web_port;
const module = process.env.OA_MODULE || "platform";
if (!names.includes(module)) throw new Error("未知前端模块");
const release = await moduleRelease(module);
export default defineConfig({
  root: path.resolve("apps", module, "web"),
  envDir: process.cwd(),
  cacheDir: path.resolve(".runtime", "vite-" + module),
  publicDir: path.resolve("public"),
  base: module === "platform" ? "/" : `/${module}/`,
  plugins: [
    react(),
    {
      name: "oa-module-release",
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "release.json",
          source: JSON.stringify(release, null, 2) + "\n",
        });
      },
      transformIndexHtml: (html) => ({
        html: html.replace(
          /<title>.*?<\/title>/,
          `<title>${(module === "platform" ? "协同办公系统" : (module === "team" ? teamModule.name : modules[module].name) + " · 协同办公系统").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</title>`,
        ),
        tags: [
          {
            tag: "meta",
            attrs: { name: "oa-module", content: module },
            injectTo: "head",
          },
          {
            tag: "meta",
            attrs: { name: "oa-version", content: release.version },
            injectTo: "head",
          },
        ],
      }),
    },
  ],
  build: { outDir: path.resolve("dist/web", module), emptyOutDir: true },
  server: {
    host: "127.0.0.1",
    port: webPort(module),
    strictPort: true,
    fs: { allow: [process.cwd()] },
    proxy: {
      "/api": "http://127.0.0.1:3002",
      ...(module === "platform"
        ? {
            "^/t/[0-9a-f-]+/(?:team|marketplace)(?:/|$)": {
              target: "http://127.0.0.1:5181",
              rewrite: (p: string) =>
                p.replace(/^\/t\/[0-9a-f-]+\/(?:team|marketplace)/, "/team"),
            },
            "/team": { target: "http://127.0.0.1:5181", ws: true },
          }
        : {}),
    },
    hmr: {
      clientPort: 5173,
      path: "/hmr",
    },
  },
});
