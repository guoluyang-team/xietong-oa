import { appOrigin } from "../../packages/server/app-origin.ts";
import {
  requestTelemetry,
  exposeTelemetry,
} from "../../packages/server/telemetry.ts";
import { operationsModules } from "../../packages/server/operations-registry.ts";
import "dotenv/config";
import express from "express";
import { finishHttp } from "../../packages/server/http.ts";
import { existsSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import release from "./package.json";
export const app = express();
app.locals.telemetry = requestTelemetry();
app.use(app.locals.telemetry.middleware);
exposeTelemetry(app, "gateway", release.version);
app.disable("x-powered-by");
app.use((_req, res, next) => {
  const applicationOrigin = appOrigin("", 0, true);
  res.setHeader(
    "Content-Security-Policy",
    `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-src ${applicationOrigin} blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'`,
  );
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
  next();
});
app.get("/health", (_req, res) =>
  res.json({
    ok: true,
    module: "gateway",
    version: release.version,
    api_version: 1,
  }),
);
const names = ["platform"];
const frontends = ["platform", "team"];
const webRoot = path.resolve(process.env.OA_WEB_ROOT || "dist/web");
for (const name of names) {
  const target = new URL(
    process.env.OA_PLATFORM_URL || "http://127.0.0.1:3002",
  );
  app.use("/api/" + name, (req, res) => {
    const proxy = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: req.originalUrl,
        method: req.method,
        headers: { ...req.headers, host: target.host },
      },
      (upstream) => {
        res.writeHead(upstream.statusCode || 502, upstream.headers);
        upstream.pipe(res);
      },
    );
    proxy.setTimeout(65000, () => proxy.destroy());
    proxy.on("error", () => {
      if (!res.headersSent)
        res.status(503).json({ error: "平台暂时不可用，请稍后重试" });
      else res.destroy();
    });
    req.on("aborted", () => proxy.destroy());
    res.on("close", () => {
      if (!res.writableFinished) proxy.destroy();
    });
    req.pipe(proxy);
  });
}
app.use("/api", (_req, res) => res.status(404).json({ error: "接口不存在" }));
app.use("/internal", (_req, res) =>
  res.status(404).json({ error: "接口不存在" }),
);
if (process.env.SERVE_WEB === "true" || process.env.NODE_ENV === "production") {
  app.get("/t/:teamId/{*path}", (req, res) => {
    if (!/^[0-9a-f-]{36}$/i.test(String(req.params.teamId)))
      return res.sendStatus(404);
    const segments = Array.isArray(req.params.path) ? req.params.path : [];
    const module =
      segments[0] === "marketplace" ? "team" : segments[0] || "platform";
    if (
      module !== "platform" &&
      module !== "apps" &&
      !frontends.includes(module)
    )
      return res.sendStatus(404);
    if (module !== "apps" && path.extname(req.path)) return res.sendStatus(404);
    res.sendFile(
      path.resolve(
        webRoot,
        module === "apps" ? "platform" : module,
        "index.html",
      ),
    );
  });
  app.get("/extensions/:appId/:entryId/{*path}", (_req, res) => {
    res.sendFile(path.resolve(webRoot, "platform", "index.html"));
  });
  for (const entry of operationsModules)
    app.get(`/operations/${entry.id}/{*path}`, (req, res) => {
      if (path.extname(req.path)) return res.sendStatus(404);
      res.sendFile(path.resolve(webRoot, "platform", "index.html"));
    });
  app.use("/operations", (_req, res) => res.sendStatus(404));
  app.use("/extensions", (_req, res) => res.sendStatus(404));
  for (const name of frontends.filter((n) => n !== "platform")) {
    const root = path.resolve(webRoot, name);
    app.use("/" + name, express.static(root));
    app.get("/" + name + "/{*path}", (req, res) => {
      if (path.extname(req.path)) return res.sendStatus(404);
      res.sendFile(path.join(root, "index.html"));
    });
  }
  const root = path.join(webRoot, "platform");
  app.use(express.static(root));
  app.get("/{*path}", (req, res) => {
    if (
      !["/", "/invite", "/verify-email", "/reset-password"].includes(
        req.path,
      ) ||
      !existsSync(path.join(root, "index.html"))
    )
      return res.sendStatus(404);
    res.sendFile(path.join(root, "index.html"));
  });
}
finishHttp(app);
if (process.argv[1] === fileURLToPath(import.meta.url))
  app.listen(
    Number(process.env.PORT || 3001),
    process.env.HOST || "127.0.0.1",
    () => console.log("OA 入口网关已启动"),
  );
