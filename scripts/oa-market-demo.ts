import "dotenv/config";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDatabase } from "../packages/server/db.ts";
import { modules, moduleIds } from "../packages/server/module-registry.ts";
import { packageRepositoryApp } from "./oa-market-package.ts";
import { demoAccounts } from "./oa-demo-accounts.ts";
import { seedInstallation } from "./oa-installation-seed.ts";

export async function seedMarketplaceDemo(
  teamId = process.env.OA_SEED_TEAM_ID!,
  names = moduleIds,
  ownerIndex = 0,
) {
  if (
    process.env.NODE_ENV === "production" ||
    !["127.0.0.1", "localhost"].includes(process.env.MYSQL_HOST || "127.0.0.1")
  )
    throw Error("仅允许本地开发示例环境");
  const users = await demoAccounts(
      teamId,
      ownerIndex ? "远山设计团队" : "星河协作团队",
      ownerIndex,
    ),
    db = createDatabase("platform");
  const base = process.env.OA_PLATFORM_URL || "http://127.0.0.1:3002";
  async function call(
    cookie: string,
    route: string,
    body?: any,
    method = body === undefined ? "GET" : "POST",
    headers = {},
  ) {
    const response = await fetch(base + "/api/platform/v1" + route, {
      method,
      headers: {
        Cookie: cookie,
        ...(body instanceof FormData
          ? {}
          : { "Content-Type": "application/json" }),
        ...headers,
      },
      body:
        body === undefined
          ? undefined
          : body instanceof FormData
            ? body
            : JSON.stringify(body),
    });
    const data = (await response.json()) as any;
    if (!response.ok) throw Error(route + ": " + data.error);
    return { data, headers: response.headers };
  }
  async function login(email: string, password: string) {
    return (await call("", "/auth/login", { email, password })).headers
      .get("set-cookie")!
      .split(";")[0];
  }
  async function until(query: () => Promise<any>, done: (r: any) => boolean) {
    for (let n = 0; n < 240; n++) {
      const r = await query();
      if (done(r)) return r;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw Error("应用执行器超时，请检查执行器是否运行");
  }
  try {
    const publisherTeam = process.env.OA_SEED_TEAM_ID!,
      publisherCookie = await login(
        "admin@projectflow.local",
        process.env.DEMO_PASSWORD!,
      ),
      teamCookie = ownerIndex
        ? await login(users[ownerIndex].email, process.env.DEMO_PASSWORD!)
        : publisherCookie,
      opsCookie = await login(
        "ops@projectflow.local",
        process.env.DEMO_OPS_PASSWORD!,
      );
    const market = `/teams/${publisherTeam}/marketplace`;
    let publisher = await db.one(
      "SELECT * FROM app_publishers WHERE team_id=?",
      [publisherTeam],
    );
    if (!publisher) {
      await call(publisherCookie, market + "/publisher", {
        namespace: "projectflow",
        name: "协同办公产品团队",
      });
      publisher = await db.one("SELECT * FROM app_publishers WHERE team_id=?", [
        publisherTeam,
      ]);
      await call(
        opsCookie,
        `/operations/marketplace/publishers/${publisher.id}`,
        {
          official: true,
          suspended: false,
          reason: "开发环境项目方发布身份，所有版本继续遵循同一审核和安装规则",
        },
        "PATCH",
      );
    }
    const keyDir = path.resolve(".runtime/demo-publisher");
    await mkdir(keyDir, { recursive: true, mode: 0o700 });
    let signing: { id: string; privateKey: string };
    try {
      signing = JSON.parse(
        await readFile(path.join(keyDir, "signing.json"), "utf8"),
      );
      if (
        !(await db.one(
          "SELECT 1 FROM publisher_keys WHERE id=? AND publisher_id=? AND revoked_at IS NULL",
          [signing.id, publisher.id],
        ))
      )
        throw Object.assign(Error("需要新发布签名"), { code: "ENOENT" });
    } catch (e: any) {
      if (e.code !== "ENOENT") throw e;
      const keys = generateKeyPairSync("ed25519");
      const saved = await call(publisherCookie, market + "/keys", {
        name: "本地开发发布签名",
        public_key: keys.publicKey
          .export({ type: "spki", format: "pem" })
          .toString(),
      });
      signing = {
        id: saved.data.id,
        privateKey: keys.privateKey
          .export({ type: "pkcs8", format: "pem" })
          .toString(),
      };
      await writeFile(
        path.join(keyDir, "signing.json"),
        JSON.stringify(signing),
        { mode: 0o600 },
      );
    }
    for (const name of names) {
      const appId = publisher.namespace + "." + name,
        version = JSON.parse(
          await readFile(`apps/${name}/package.json`, "utf8"),
        ).version;
      let release = await db.one(
        "SELECT * FROM app_releases WHERE app_id=? AND version=?",
        [appId, version],
      );
      if (!release) {
        const file = await packageRepositoryApp(
            name,
            publisher.namespace,
            signing.id,
            signing.privateKey,
          ),
          form = new FormData();
        form.set(
          "package",
          new Blob([await readFile(file)]),
          path.basename(file),
        );
        const uploaded = await call(
          publisherCookie,
          market + "/releases",
          form,
        );
        release = await until(
          () =>
            db.one("SELECT * FROM app_releases WHERE id=?", [uploaded.data.id]),
          (r) => ["passed", "failed"].includes(r.validation),
        );
        if (release.validation !== "passed")
          throw Error(name + ": " + release.validation_report?.error);
        await call(
          publisherCookie,
          market + `/releases/${release.id}/submit`,
          {},
        );
        await call(
          opsCookie,
          `/operations/marketplace/releases/${release.id}/review`,
          {
            decision: "approve",
            reason:
              "开发示例源码由本项目维护，已通过统一发布检查；公开供本地演示团队安装",
            approve_extensions: true,
          },
        );
      }
      let installed = await db.one(
        "SELECT * FROM app_installations WHERE team_id=? AND app_id=? AND state<>'removed'",
        [teamId, appId],
      );
      if (!installed) {
        const submitted = await call(
          teamCookie,
          `/teams/${teamId}/marketplace/install`,
          {
            request_key: randomUUID(),
            release_id: release.id,
            initial_role: "admin",
            acknowledge_changes: true,
          },
        );
        const task = await until(
          () =>
            db.one("SELECT * FROM app_operations WHERE id=?", [
              submitted.data.id,
            ]),
          (r) => ["succeeded", "failed"].includes(r.status),
        );
        if (task.status !== "succeeded") throw Error(task.error);
        installed = await db.one("SELECT * FROM app_installations WHERE id=?", [
          submitted.data.installation_id,
        ]);
        for (const [j, user] of users.entries()) {
          const detail = (await call(teamCookie, `/teams/${teamId}`)).data,
            member = detail.members.find((m: any) => m.user_id === user.id);
          const grants = Object.fromEntries(
            detail.grants
              .filter((g: any) => g.user_id === user.id)
              .map((g: any) => [g.module_id, g.role]),
          );
          const suggested =
            j === ownerIndex
              ? "admin"
              : name === "project" && j === 1
                ? "manager"
                : name === "finance" && j === 1
                  ? "admin"
                  : name === "finance" && j === 3
                    ? "accountant"
                    : name === "seals" && j === 1
                      ? "admin"
                      : name === "seals" && j === 4
                        ? "operator"
                        : name === "notices" && j === 4
                          ? "publisher"
                          : "member";
          grants[appId] = Object.hasOwn(modules[name].roles, suggested)
            ? suggested
            : modules[name].default_role;
          await call(
            teamCookie,
            `/teams/${teamId}/members/${user.id}`,
            { title: member.title, role: member.role, grants },
            "PATCH",
            { "If-Match": String(detail.team.revision) },
          );
        }
        await seedInstallation(installed.runtime.id);
        const operator = await db.one(
          "SELECT id FROM users WHERE email='ops@projectflow.local'",
        );
        for (const extension of modules[name].product_entries)
          await db.run(
            "INSERT IGNORE INTO platform_grants(user_id,capability) VALUES(?,?)",
            [operator.id, appId + ":" + extension.id],
          );
        console.log(`${name}@${version} 已按市场规则安装并初始化示例`);
      }
    }
  } finally {
    await db.pool.end();
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url))
  await seedMarketplaceDemo(
    process.argv[2] || process.env.OA_SEED_TEAM_ID,
    process.argv[3] ? process.argv[3].split(",") : undefined,
    Number(process.argv[4] || 0),
  );
