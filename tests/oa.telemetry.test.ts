import assert from "node:assert/strict";
import test from "node:test";
import { createHttpApp, finishHttp } from "../packages/server/http.ts";
import { exposeTelemetry } from "../packages/server/telemetry.ts";
test("遥测仅聚合业务请求指标，健康与内部探针不污染统计", async () => {
  process.env.OA_MONITOR_KEY = "telemetry-isolated-key-".repeat(2);
  const app = createHttpApp();
  let dbHealthy = true;
  exposeTelemetry(app, "fixture", "1.2.3", async () => {
    if (!dbHealthy) throw Error("secret database credentials");
  });
  app.get("/health", (_req, res) => res.json({ ok: true }));
  app.get("/api/fixture/ok", (_req, res) =>
    res.json({ business_secret: "must never be collected" }),
  );
  app.get("/api/fixture/failure", (_req, res) => res.sendStatus(503));
  app.get("/api/fixture/denied", (_req, res) => res.sendStatus(403));
  finishHttp(app);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  const base = "http://127.0.0.1:" + (server.address() as any).port;
  const read = async () =>
    await (
      await fetch(base + "/internal/telemetry", {
        headers: { "X-OA-Monitor-Key": process.env.OA_MONITOR_KEY! },
      })
    ).json();
  try {
    for (let i = 0; i < 10; i++)
      await fetch(base + "/api/fixture/ok?secret=hidden");
    for (let i = 0; i < 2; i++) await fetch(base + "/api/fixture/failure");
    await fetch(base + "/api/fixture/denied");
    await fetch(base + "/health");
    const first = await read(),
      second = await read();
    assert.equal(first.metrics.requests, 13);
    assert.equal(second.metrics.requests, 13);
    assert.equal(first.metrics.server_errors, 2);
    assert.equal(first.metrics.client_errors, 1);
    assert.equal(first.metrics.error_rate, 2 / 13);
    assert.equal(first.database, "healthy");
    assert.doesNotMatch(
      JSON.stringify(first),
      /business_secret|hidden|\/api|credentials/,
    );
    dbHealthy = false;
    const down = await read();
    assert.equal(down.database, "unhealthy");
    assert.doesNotMatch(JSON.stringify(down), /secret/);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});
