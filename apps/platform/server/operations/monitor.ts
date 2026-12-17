import { Router } from "express";
import { statfs } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { z } from "zod";
import { checkMailConnection } from "../../../../packages/server/mail.ts";
import { assert } from "../../../../packages/server/core.ts";
import { one, rows, run, pool } from "../db.ts";
import { paged, pageQuery, recordOperation } from "./common.ts";

type Status = "healthy" | "unhealthy" | "unknown";
type Sample = {
  check_id: string;
  status: Status;
  detail: string;
  metrics: Record<string, unknown>;
  checked_at: string;
};
const number = z.number().finite().nonnegative();
const telemetrySchema = z
  .object({
    contract_version: z.literal(1),
    module: z.string(),
    version: z.string().max(40),
    database: z.enum(["healthy", "unhealthy", "not_applicable"]),
    storage: z.enum(["healthy", "unhealthy", "not_applicable"]),
    metrics: z
      .object({
        window_seconds: number.max(300),
        requests: number.int(),
        server_errors: number.int(),
        client_errors: number.int(),
        error_rate: number.max(1).nullable(),
        mean_ms: number.nullable(),
        p95_upper_ms: number.nullable(),
        uptime_seconds: number,
        memory_mb: number,
      })
      .strict(),
  })
  .strict();
const services = () => [
  {
    id: "gateway",
    name: "入口网关",
    url:
      process.env.OA_GATEWAY_URL ||
      process.env.APP_ORIGIN ||
      "http://127.0.0.1:5173",
  },
  {
    id: "platform",
    name: "账号与团队服务",
    url: process.env.OA_PLATFORM_URL || "http://127.0.0.1:3002",
  },
];
const checks = async () => [
  { id: "service:gateway", name: "入口网关", kind: "service" },
  { id: "service:platform", name: "账号与团队服务", kind: "service" },
  { id: "database:platform", name: "平台数据库", kind: "dependency" },
  { id: "worker", name: "应用执行器", kind: "service" },
  ...(
    await rows(
      "SELECT i.id,t.name AS team_name,r.manifest FROM app_installations i JOIN teams t ON t.id=i.team_id JOIN app_releases r ON r.id=i.release_id WHERE i.state='ready' AND r.quarantined=0",
    )
  ).map((i) => ({
    id: "installation:" + i.id,
    name: i.team_name + " · " + i.manifest.name,
    kind: "service",
  })),
  { id: "mail", name: "邮件服务", kind: "dependency" },
  { id: "disk", name: "平台服务磁盘", kind: "dependency" },
];
const time = () => new Date().toISOString().replace("T", " ").replace("Z", "");
const interval = () =>
  Math.max(15000, Number(process.env.OA_MONITOR_INTERVAL_MS || 60000));
export const staleAfter = () => Math.max(120000, interval() * 3);
let inFlight: Promise<void> | null = null;
export function collectMonitoring(): Promise<void> {
  if (inFlight) return inFlight;
  inFlight = collect().finally(() => {
    inFlight = null;
  });
  return inFlight;
}
async function collect() {
  const db = await pool.getConnection();
  const lock = "oa-monitor:" + process.env.OA_PLATFORM_DB_NAME;
  let locked = false;
  try {
    locked = !!(await one("SELECT GET_LOCK(?,0) acquired", [lock], db))
      .acquired;
    if (!locked) return;
    const samples: Sample[] = [];
    const add = (
      check_id: string,
      status: Status,
      detail: string,
      metrics: Record<string, unknown> = {},
    ) =>
      samples.push({ check_id, status, detail, metrics, checked_at: time() });
    await Promise.all(
      services().map(async (service) => {
        const start = performance.now();
        const dependencies = (await checks()).filter(
          (c) => c.id.endsWith(":" + service.id) && c.kind === "dependency",
        );
        if ((process.env.OA_MONITOR_KEY || "").length < 32) {
          add("service:" + service.id, "unknown", "未配置监控连接凭据");
          for (const c of dependencies)
            add(c.id, "unknown", "尚未取得检查结果");
          return;
        }
        try {
          const response = await fetch(service.url + "/internal/telemetry", {
            headers: { "X-OA-Monitor-Key": process.env.OA_MONITOR_KEY! },
            signal: AbortSignal.timeout(6000),
            redirect: "error",
          });
          if (!response.ok) throw Error("服务未返回有效监控结果");
          const body = telemetrySchema.parse(await response.json());
          if (body.module !== service.id) throw Error("服务身份不一致");
          const highErrors =
            body.metrics.requests >= 20 &&
            (body.metrics.error_rate || 0) >= 0.05;
          add(
            "service:" + service.id,
            highErrors ? "unhealthy" : "healthy",
            highErrors ? "近五分钟服务错误率达到 5%" : "服务响应正常",
            {
              ...body.metrics,
              version: body.version,
              probe_ms: Math.round(performance.now() - start),
            },
          );
          for (const [prefix, state] of [
            ["database", body.database],
            ["storage", body.storage],
          ])
            if (dependencies.some((c) => c.id === prefix + ":" + service.id))
              add(
                prefix + ":" + service.id,
                state === "healthy"
                  ? "healthy"
                  : state === "unhealthy"
                    ? "unhealthy"
                    : "unknown",
                state === "healthy"
                  ? "连接正常"
                  : state === "unhealthy"
                    ? "连接检查失败"
                    : "尚未取得检查结果",
              );
        } catch {
          add(
            "service:" + service.id,
            "unhealthy",
            "连接超时或未返回有效监控结果",
            { probe_ms: Math.round(performance.now() - start) },
          );
          for (const c of dependencies)
            add(c.id, "unknown", "服务不可达，无法检查依赖");
        }
      }),
    );
    const worker = await one(
      "SELECT healthy,updated_at>DATE_SUB(NOW(),INTERVAL 60 SECOND) AS fresh FROM app_worker_heartbeat WHERE id='primary'",
    );
    add(
      "worker",
      worker?.healthy && worker?.fresh ? "healthy" : "unhealthy",
      worker?.healthy && worker?.fresh
        ? "执行器连接正常"
        : "执行器未连接或心跳已过期",
    );
    const runtimes = await rows(
      "SELECT i.id,h.healthy,h.detail,h.metrics,h.checked_at>DATE_SUB(UTC_TIMESTAMP(),INTERVAL 60 SECOND) AS fresh FROM app_installations i JOIN app_releases r ON r.id=i.release_id LEFT JOIN app_runtime_health h ON h.installation_id=i.id AND h.generation=i.generation WHERE i.state='ready' AND r.quarantined=0",
    );
    for (const runtime of runtimes)
      add(
        "installation:" + runtime.id,
        runtime.fresh ? (runtime.healthy ? "healthy" : "unhealthy") : "unknown",
        runtime.fresh ? runtime.detail : "运行检查尚未完成或已过期",
        runtime.metrics || {},
      );
    try {
      const detail = await checkMailConnection();
      add("mail", detail ? "healthy" : "unknown", detail || "邮件服务尚未配置");
    } catch {
      add("mail", "unhealthy", "邮件连接或认证检查失败");
    }
    try {
      const disk = await statfs(process.cwd()),
        free = Number(disk.bavail) * Number(disk.bsize);
      add(
        "disk",
        free >= 1024 ** 3 ? "healthy" : "unhealthy",
        `可用空间 ${(free / 1024 ** 3).toFixed(1)} GB`,
        { free_bytes: free },
      );
    } catch {
      add("disk", "unknown", "无法获取平台服务磁盘信息");
    }
    await db.beginTransaction();
    for (const sample of samples) {
      await run(
        "INSERT INTO monitor_samples(check_id,status,detail,metrics,checked_at) VALUES(?,?,?,?,?)",
        [
          sample.check_id,
          sample.status,
          sample.detail,
          JSON.stringify(sample.metrics),
          sample.checked_at,
        ],
        db,
      );
      const open = await one(
        "SELECT id FROM monitor_alerts WHERE check_id=? AND resolved_at IS NULL LIMIT 1",
        [sample.check_id],
        db,
      );
      if (sample.status !== "healthy" && !open)
        await run(
          "INSERT INTO monitor_alerts(check_id,detail,opened_at) VALUES(?,?,?)",
          [sample.check_id, sample.detail, sample.checked_at],
          db,
        );
      else if (sample.status === "healthy" && open)
        await run(
          "UPDATE monitor_alerts SET resolved_at=? WHERE id=?",
          [sample.checked_at, open.id],
          db,
        );
    }
    await run(
      "DELETE FROM monitor_samples WHERE checked_at<DATE_SUB(UTC_TIMESTAMP(),INTERVAL 7 DAY)",
      [],
      db,
    );
    await run(
      "DELETE FROM monitor_alerts WHERE resolved_at<DATE_SUB(UTC_TIMESTAMP(),INTERVAL 90 DAY)",
      [],
      db,
    );
    await db.commit();
  } catch (error) {
    await db.rollback();
    throw error;
  } finally {
    if (locked) await one("SELECT RELEASE_LOCK(?)", [lock], db);
    db.release();
  }
}
export async function monitorOverview() {
  const latest = await rows(
    "SELECT s.* FROM monitor_samples s JOIN (SELECT check_id,MAX(id) id FROM monitor_samples GROUP BY check_id) last ON last.id=s.id",
  );
  return {
    stale_after_ms: staleAfter(),
    interval_ms: interval(),
    checks: (await checks()).map((check) => {
      const sample = latest.find((s) => s.check_id === check.id);
      const stale =
        !sample ||
        Date.now() - Date.parse(sample.checked_at.replace(" ", "T") + "Z") >
          staleAfter();
      return {
        ...check,
        ...(sample
          ? { metrics: sample.metrics, checked_at: sample.checked_at }
          : {}),
        status: stale ? "unknown" : sample.status,
        detail: stale
          ? sample
            ? "检查结果已过期，等待重新采集"
            : "尚未执行检查"
          : sample.detail,
      };
    }),
  };
}
export const router = Router();
router.get("/summary", async (_req, res) => {
  const overview = await monitorOverview(),
    abnormal = overview.checks.filter((c) => c.status === "unhealthy").length,
    unknown = overview.checks.filter((c) => c.status === "unknown").length;
  res.json({
    status: abnormal ? "attention" : unknown ? "unknown" : "normal",
    text:
      abnormal || unknown
        ? `${abnormal} 项异常 · ${unknown} 项待检查`
        : "各项检查正常",
    checked_at: overview.checks[0]?.checked_at,
  });
});
router.get("/overview", async (_req, res) => res.json(await monitorOverview()));
router.post("/check", async (_req, res) => {
  await collectMonitoring();
  await recordOperation(
    "monitor",
    res.locals.user.id,
    "执行运行检查",
    "系统",
    "",
  );
  res.json(await monitorOverview());
});
router.get("/history", async (req, res) => {
  const { check, hours } = z
    .object({
      check: z.string(),
      hours: z.coerce
        .number()
        .pipe(z.union([z.literal(1), z.literal(24), z.literal(168)]))
        .default(24),
    })
    .parse(req.query);
  assert(
    (await checks()).some((c) => c.id === check),
    "检查项不存在",
    404,
  );
  // Downsample by time, preserving the last real sample in each interval.
  const points = await rows(
    "SELECT s.status,s.detail,s.metrics,s.checked_at FROM monitor_samples s JOIN (SELECT MAX(id) id FROM monitor_samples WHERE check_id=? AND checked_at>=DATE_SUB(UTC_TIMESTAMP(),INTERVAL ? HOUR) GROUP BY DATE_FORMAT(checked_at,?)) buckets ON buckets.id=s.id ORDER BY s.checked_at DESC,s.id DESC LIMIT 1440",
    [check, hours, hours === 168 ? "%Y-%m-%d %H" : "%Y-%m-%d %H:%i"],
  );
  res.json({ items: points.reverse(), limit: 1440 });
});
router.get("/alerts", async (req, res) => {
  const { page } = pageQuery(req),
    { state } = z
      .object({ state: z.enum(["all", "open", "resolved"]).default("all") })
      .parse(req.query);
  const catalog = await checks();
  const data = await paged(
    `SELECT id,check_id,detail,opened_at,resolved_at FROM monitor_alerts WHERE check_id IN (?) ${state === "open" ? "AND resolved_at IS NULL" : state === "resolved" ? "AND resolved_at IS NOT NULL" : ""} ORDER BY id DESC`,
    [catalog.map((c) => c.id)],
    page,
  );
  res.json({
    ...data,
    items: data.items.map((a) => ({
      ...a,
      name: catalog.find((c) => c.id === a.check_id)!.name,
    })),
  });
});
let timer: ReturnType<typeof setInterval> | undefined;
export function start() {
  if (timer || process.env.OA_MONITOR_ENABLED === "false") return;
  const collect = () =>
    void collectMonitoring().catch(() =>
      console.error("运行监控采集失败；保留旧结果并按时间标记过期"),
    );
  const initial = setTimeout(collect, 2000);
  initial.unref();
  timer = setInterval(collect, interval());
  timer.unref();
}
