import "dotenv/config";
import { randomUUID } from "node:crypto";
import {
  appendFile,
  mkdir,
  readFile,
  statfs,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sendMail } from "../packages/server/mail.ts";
import { marketRoot } from "../packages/server/app-storage.ts";
export type HealthCheck = { name: string; ok: boolean; detail: string };
export async function inspectOperations(
  options: {
    services?: { name: string; url: string }[];
    storage?: boolean;
    directory?: string;
  } = {},
) {
  const configured = options.services || [
    {
      name: "gateway",
      url:
        process.env.OA_GATEWAY_URL ||
        process.env.APP_ORIGIN ||
        "http://127.0.0.1:5173",
    },
    {
      name: "platform",
      url: process.env.OA_PLATFORM_URL || "http://127.0.0.1:3002",
    },
  ];
  const results = await Promise.all(
    configured.map(async ({ name, url }): Promise<HealthCheck> => {
      try {
        const response = await fetch(url + "/health", {
          signal: AbortSignal.timeout(5000),
        });
        const body = await response.json();
        if (!response.ok || body.ok !== true || body.module !== name)
          throw Error("健康接口未通过");
        return { name, ok: true, detail: body.version };
      } catch {
        return { name, ok: false, detail: "服务或数据库连接不可用" };
      }
    }),
  );
  if (options.storage !== false) {
    const root = marketRoot();
    await mkdir(root, { recursive: true, mode: 0o700 });
    const file = path.join(root, ".health-" + randomUUID()),
      body = Buffer.from(randomUUID());
    try {
      await writeFile(file, body, { mode: 0o600 });
      if (!(await readFile(file)).equals(body)) throw Error("内容校验失败");
      results.push({
        name: "storage",
        ok: true,
        detail: "发布存储写入与读取校验正常",
      });
    } catch {
      results.push({ name: "storage", ok: false, detail: "发布存储读写失败" });
    } finally {
      await rm(file, { force: true });
    }
  }
  const disk = await statfs(process.cwd());
  const remaining = Number(disk.bavail) * Number(disk.bsize);
  results.push({
    name: "disk",
    ok: remaining >= 1024 ** 3,
    detail: `可用 ${(remaining / 1024 ** 3).toFixed(1)} GB`,
  });
  const root = path.resolve(
    options.directory || process.env.OA_OPS_STATE || ".runtime/operations",
  );
  await mkdir(root, { recursive: true, mode: 0o700 });
  const report = {
    at: new Date().toISOString(),
    ok: results.every((r) => r.ok),
    checks: results,
  };
  let previous: { checks: HealthCheck[] } | undefined;
  try {
    previous = JSON.parse(
      await readFile(path.join(root, "latest.json"), "utf8"),
    );
  } catch (e: any) {
    if (e.code !== "ENOENT") throw e;
  }
  const signature = (checks: HealthCheck[]) =>
    checks
      .map((c) => c.name + ":" + c.ok)
      .sort()
      .join("|");
  const changed =
    !previous || signature(previous.checks) !== signature(results);
  await writeFile(
    path.join(root, "latest.json"),
    JSON.stringify(report, null, 2),
    { mode: 0o600 },
  );
  if (changed && (!report.ok || previous?.checks.some((c) => !c.ok)))
    await appendFile(
      path.join(root, "alerts.jsonl"),
      JSON.stringify(report) + "\n",
      { mode: 0o600 },
    );
  if (process.env.OA_OPS_EMAIL_ENABLED === "true" && changed) {
    if (!process.env.OA_OPS_EMAIL)
      throw Error("启用运维邮件须配置 OA_OPS_EMAIL");
    await sendMail({
      to: process.env.OA_OPS_EMAIL,
      subject: report.ok ? "办公平台运行恢复正常" : "办公平台运行检查异常",
      text: results
        .map((c) => `${c.ok ? "正常" : "异常"} ${c.name}：${c.detail}`)
        .join("\n"),
    });
  }
  return report;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const report = await inspectOperations();
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}
