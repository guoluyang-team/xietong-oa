import { envName } from "../../packages/contracts/modules.ts";
import "dotenv/config";
import express from "express";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
export const app = express();
app.disable("x-powered-by");
const names = [
  "platform",
  "project",
  "library",
  "notices",
  "finance",
  "task-center",
];
for (const [i, name] of names.entries()) {
  const target = new URL(
    process.env["OA_" + envName(name) + "_URL"] ||
      `http://127.0.0.1:${3002 + i}`,
  );
  app.use("/api/" + name + "/v1", (req, res) => {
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
        res.status(503).json({ error: "此模块暂时不可用，请稍后重试" });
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
  for (const name of names.slice(1)) {
    const root = path.resolve("dist/web", name);
    app.use("/" + name, express.static(root));
    app.get("/" + name + "/{*path}", (req, res) => {
      if (path.extname(req.path)) return res.sendStatus(404);
      res.sendFile(path.join(root, "index.html"));
    });
  }
  const root = path.resolve("dist/web/platform");
  app.use(express.static(root));
  app.get("/{*path}", (req, res) => {
    if (path.extname(req.path) || !existsSync(path.join(root, "index.html")))
      return res.sendStatus(404);
    res.sendFile(path.join(root, "index.html"));
  });
}
if (process.argv[1] === fileURLToPath(import.meta.url))
  app.listen(
    Number(process.env.PORT || 3001),
    process.env.HOST || "127.0.0.1",
    () => console.log("OA 入口网关已启动"),
  );
