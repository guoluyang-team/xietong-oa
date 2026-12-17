import "dotenv/config";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createDatabase } from "../packages/server/db.ts";
import { validTeamId } from "../packages/server/team-context.ts";
import { seedInstallation } from "./oa-installation-seed.ts";

/** Local examples use the same audited clear/initialize operations as team managers. */
export async function resetDemo(
  appIds: string[],
  teamId = process.env.OA_SEED_TEAM_ID,
  options: { cookie?: string; drain?: () => Promise<void> } = {},
) {
  if (!validTeamId(teamId)) throw Error("必须显式指定 OA_SEED_TEAM_ID");
  if (
    process.env.NODE_ENV === "production" ||
    !["localhost", "127.0.0.1"].includes(process.env.MYSQL_HOST || "127.0.0.1")
  )
    throw Error("仅允许本地开发环境");
  if (
    !appIds.length ||
    appIds.some((id) => !/^[-a-z0-9]+\.[-a-z0-9]+$/.test(id))
  )
    throw Error("请指定完整的应用标识；平台账号不在重建范围内");
  const db = createDatabase("platform"),
    base = process.env.OA_PLATFORM_URL || "http://127.0.0.1:3002";
  let cookie = options.cookie || "";
  async function call(route: string, body: any, revision?: number) {
    const r = await fetch(base + "/api/platform/v1" + route, {
      method: "POST",
      headers: {
        Cookie: cookie,
        "Content-Type": "application/json",
        ...(revision === undefined ? {} : { "If-Match": String(revision) }),
      },
      body: JSON.stringify(body),
    });
    const value = (await r.json()) as any;
    if (!r.ok) throw Error(value.error);
    return { value, headers: r.headers };
  }
  try {
    if (!cookie) {
      const login = await call("/auth/login", {
        email: process.env.OA_DEMO_EMAIL || "admin@projectflow.local",
        password: process.env.DEMO_PASSWORD,
      });
      cookie = login.headers.get("set-cookie")!.split(";")[0];
    }
    const targets = [];
    for (const appId of new Set(appIds)) {
      const i = await db.one(
        "SELECT i.id,r.manifest,t.code FROM app_installations i JOIN app_releases r ON r.id=i.release_id JOIN teams t ON t.id=i.team_id WHERE i.app_id=? AND i.team_id=? AND i.state='ready'",
        [appId, teamId],
      );
      if (!i) throw Error(appId + " 未安装或不在运行状态");
      targets.push(i);
    }
    for (const i of targets) {
      for (const action of ["clear", "initialize"]) {
        const state = await db.one(
          "SELECT revision FROM app_installations WHERE id=?",
          [i.id],
        );
        const operation = await call(
          `/teams/${teamId}/installations/${i.id}/${action}`,
          {
            request_key: randomUUID(),
            ...(action === "clear"
              ? { confirmation: i.code + "/" + i.manifest.name }
              : {}),
          },
          state.revision,
        );
        if (options.drain) await options.drain();
        let complete = false;
        for (let n = 0; n < 240; n++) {
          const op = await db.one(
            "SELECT status,error FROM app_operations WHERE id=?",
            [operation.value.id],
          );
          if (op.status === "failed") throw Error(op.error);
          if (op.status === "succeeded") {
            complete = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
        if (!complete) throw Error("执行器超时，请在应用管理查看任务");
      }
      const installed = await db.one(
        "SELECT runtime FROM app_installations WHERE id=?",
        [i.id],
      );
      await seedInstallation(installed.runtime.id);
    }
  } finally {
    await db.pool.end();
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url))
  await resetDemo(process.argv.slice(2));
