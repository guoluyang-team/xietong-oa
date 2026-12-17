import { timingSafeEqual } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { Express, RequestHandler } from "express";
import { assert } from "./core.ts";
import { checkStorageConnection } from "./storage.ts";

/** Fixed counters only: no URLs, request bodies, account IDs or business data. */
export function requestTelemetry(): {
  middleware: RequestHandler;
  snapshot: () => any;
} {
  const started = Date.now();
  const buckets = new Map<
    number,
    {
      requests: number;
      errors: number;
      client_errors: number;
      duration: number;
      maximum: number;
      histogram: number[];
    }
  >();
  const bounds = [25, 50, 100, 250, 500, 1000, 2500, 5000, Infinity];
  const trim = () => {
    const cutoff = Math.floor(Date.now() / 60000) - 4;
    for (const key of buckets.keys()) if (key < cutoff) buckets.delete(key);
  };
  return {
    middleware: (req, res, next) => {
      if (!req.path.startsWith("/api/")) {
        next();
        return;
      }
      const at = performance.now();
      res.once("finish", () => {
        trim();
        const key = Math.floor(Date.now() / 60000);
        let bucket = buckets.get(key);
        if (!bucket) {
          bucket = {
            requests: 0,
            errors: 0,
            client_errors: 0,
            duration: 0,
            maximum: 0,
            histogram: bounds.map(() => 0),
          };
          buckets.set(key, bucket);
        }
        const elapsed = performance.now() - at;
        bucket.requests++;
        bucket.duration += elapsed;
        bucket.maximum = Math.max(bucket.maximum, elapsed);
        if (res.statusCode >= 500) bucket.errors++;
        else if (res.statusCode >= 400) bucket.client_errors++;
        bucket.histogram[bounds.findIndex((b) => elapsed <= b)]++;
      });
      next();
    },
    snapshot: () => {
      trim();
      const values = [...buckets.values()],
        requests = values.reduce((n, b) => n + b.requests, 0),
        errors = values.reduce((n, b) => n + b.errors, 0);
      let count = 0,
        p95: number | null = null;
      if (requests)
        for (let i = 0; i < bounds.length; i++) {
          count += values.reduce((n, b) => n + b.histogram[i], 0);
          if (count >= requests * 0.95) {
            p95 = Number.isFinite(bounds[i])
              ? bounds[i]
              : Math.ceil(Math.max(...values.map((b) => b.maximum)));
            break;
          }
        }
      return {
        window_seconds: Math.min(300, Math.ceil((Date.now() - started) / 1000)),
        requests,
        server_errors: errors,
        client_errors: values.reduce((n, b) => n + b.client_errors, 0),
        error_rate: requests ? errors / requests : null,
        mean_ms: requests
          ? Math.round(values.reduce((n, b) => n + b.duration, 0) / requests)
          : null,
        p95_upper_ms: p95,
        uptime_seconds: Math.floor(process.uptime()),
        memory_mb: Math.round(process.memoryUsage().rss / 1048576),
      };
    },
  };
}
export function exposeTelemetry(
  app: Express,
  module: string,
  version: string,
  database?: () => Promise<unknown>,
  storage = false,
) {
  app.get("/internal/telemetry", async (req, res) => {
    const expected = process.env.OA_MONITOR_KEY || "",
      supplied = String(req.headers["x-oa-monitor-key"] || "");
    assert(
      expected.length >= 32 &&
        Buffer.byteLength(expected) === Buffer.byteLength(supplied) &&
        timingSafeEqual(Buffer.from(expected), Buffer.from(supplied)),
      "监控身份无效",
      403,
    );
    let db = "not_applicable";
    if (database) {
      try {
        await database();
        db = "healthy";
      } catch {
        db = "unhealthy";
      }
    }
    let files = "not_applicable";
    if (storage) {
      try {
        await checkStorageConnection();
        files = "healthy";
      } catch {
        files = "unhealthy";
      }
    }
    res.setHeader("Cache-Control", "no-store");
    res.json({
      contract_version: 1,
      module,
      version,
      database: db,
      storage: files,
      metrics: app.locals.telemetry.snapshot(),
    });
  });
}
