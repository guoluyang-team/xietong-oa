import assert from "node:assert/strict";
import test, { before, after } from "node:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { browserEnvironment } from "./browser-environment.ts";
import {
  moduleIds,
  productCapabilities,
} from "../packages/server/module-registry.ts";
import { loadOperationsCatalog } from "../packages/server/operations-registry.ts";
let env: Awaited<ReturnType<typeof browserEnvironment>>;
const ids = Object.fromEntries(
  ["root", "monitor", "observer", "support", "user", "other"].map((n) => [
    n,
    randomUUID(),
  ]),
);
const cookies: Record<string, string> = {};
const password = "Operations-test-2026!",
  team = randomUUID();
const prefix = "/api/platform/v1/operations";
async function login(name: string, pass = password) {
  const r = await env.request(env.base + "/api/platform/v1/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: name + "@operations.test", password: pass }),
  });
  if (r.ok) cookies[name] = r.headers.get("set-cookie")!.split(";")[0];
  return r;
}
async function request(
  p: string,
  as = "root",
  body?: unknown,
  method = body === undefined ? "GET" : "POST",
  headers = {},
) {
  const r = await env.request(env.base + p, {
    method,
    headers: {
      Cookie: cookies[as] || "",
      "Content-Type": "application/json",
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    status: r.status,
    body: r.headers.get("content-type")?.includes("json")
      ? await r.json()
      : await r.text(),
  };
}
const op = (
  p: string,
  as = "root",
  body?: unknown,
  method?: string,
  headers = {},
) => request(prefix + p, as, body, method, headers);
const rev = async (name: string) => ({
  "If-Match": String(
    (
      await env.dbs.platform.one("SELECT revision FROM users WHERE id=?", [
        ids[name],
      ])
    ).revision,
  ),
});
before(async () => {
  env = await browserEnvironment({ seed: false });
  await env.dbs.platform.run("DELETE FROM platform_grants WHERE user_id=? AND capability='account_admin'",[env.env.users[2].id]);
  process.env.OA_MAIL_MODE = "file";
  const hash = await bcrypt.hash(password, 4);
  for (const [name, id] of Object.entries(ids)) {
    await env.dbs.platform.run(
      "INSERT INTO users(id,name,email,password_hash,account_type,email_verified_at) VALUES(?,?,?,?,?,NOW())",
      [
        id,
        name,
        name + "@operations.test",
        hash,
        ["user", "other"].includes(name) ? "user" : "operator",
      ],
    );
    assert.equal((await login(name)).status, 200);
  }
  for (const capability of productCapabilities)
    await env.dbs.platform.run(
      "INSERT INTO platform_grants(user_id,capability) VALUES(?,?)",
      [ids.root, capability.id],
    );
  for (const [name, cap] of [
    ["monitor", "operations:monitor"],
    ["observer", "operations:teams"],
    ["support", "feedback:support"],
  ])
    await env.dbs.platform.run(
      "INSERT INTO platform_grants(user_id,capability) VALUES(?,?)",
      [ids[name], cap],
    );
  await env.dbs.platform.run(
    "INSERT INTO teams(id,code,name,created_by,owner_user_id) VALUES(?,'T-OPS23456','运维只读团队',?,?)",
    [team, ids.user, ids.user],
  );
  await env.dbs.platform.run(
    "INSERT INTO team_memberships(id,team_id,user_id,role) VALUES(?,?,?,'member')",
    [randomUUID(), team, ids.user],
  );
  for (let i = 0; i < 42; i++)
    await env.dbs.platform.run(
      "INSERT INTO users(id,name,email,password_hash,email_verified_at) VALUES(?,?,?,?,NULL)",
      [
        randomUUID(),
        `分页样例 ${String(i).padStart(2, "0")}`,
        `page-${i}@operations.test`,
        hash,
      ],
    );
});
after(async () => {
  await env?.stop();
});
test("运维目录按应用分别授权，普通账号及残留授权均不能访问", async () => {
  const boot = (await request("/api/platform/v1/bootstrap")).body;
  assert.equal(boot.product_entries.length, 4);
  assert.deepEqual(boot.teams, []);
  assert.deepEqual(boot.modules, []);
  for (const who of ["root", "monitor", "observer", "support", "user"]) {
    for (const [p, allowed] of [
      ["/accounts/users", ["root"]],
      ["/monitor/overview", ["root", "monitor"]],
      ["/teams/teams", ["root", "observer"]],
    ] as const) {
      assert.equal(
        (await op(p, who)).status,
        allowed.includes(who as never) ? 200 : 403,
        who + p,
      );
    }
  }
  await env.dbs.platform.run(
    "INSERT INTO platform_grants(user_id,capability) VALUES(?,'operations:monitor')",
    [ids.user],
  );
  assert.equal((await op("/monitor/overview", "user")).status, 403);
  assert.deepEqual(
    (await request("/api/platform/v1/bootstrap", "user")).body.product_entries,
    [],
  );
  assert.equal((await request("/api/platform/v1/admin/users")).status, 404);
});
test("账号目录支持服务端搜索、分页与状态筛选，不泄漏凭据", async () => {
  const first = (await op("/accounts/users?q=分页样例")).body;
  assert.equal(first.total, 42);
  assert.equal(first.items.length, 20);
  assert.equal(first.pages, 3);
  const second = (await op("/accounts/users?q=分页样例&page=2")).body;
  assert.equal(second.items.length, 20);
  assert.ok(
    second.items.every(
      (u: any) => !first.items.some((v: any) => u.id === v.id),
    ),
  );
  const last = (await op("/accounts/users?q=分页样例&page=999")).body;
  assert.equal(last.page, 3);
  assert.equal(last.items.length, 2);
  assert.equal((await op("/accounts/users?type=operator")).body.total, 5);
  assert.equal((await op("/accounts/users?status=unverified")).body.total, 42);
  assert.equal((await op("/accounts/users?q=不存在")).body.total, 0);
  assert.equal((await op("/accounts/users?page=0")).status, 400);
  assert.doesNotMatch(
    JSON.stringify(first),
    /password_hash|oa_session|token_hash/,
  );
});
test("全局登录记录涵盖失败、受限及未匹配账号，按结果分页并限制权限", async () => {
  assert.equal((await login("unknown", "invalid-password")).status, 401);
  for (let i = 0; i < 26; i++) await login("throttled", "wrong-password");
  const unknown = (
    await op("/accounts/logins?q=unknown@operations.test&result=failed")
  ).body;
  assert.equal(unknown.total, 1);
  assert.equal(unknown.items[0].user_id, null);
  const failures = (
    await op("/accounts/logins?q=throttled@operations.test&result=failed")
  ).body;
  assert.equal(failures.total, 25);
  assert.equal(failures.items.length, 20);
  const limited = (
    await op("/accounts/logins?q=throttled@operations.test&result=limited")
  ).body;
  assert.equal(limited.total, 1);
  assert.equal((await op("/accounts/logins", "monitor")).status, 403);
  assert.equal((await op("/accounts/logins", "user")).status, 403);
  assert.doesNotMatch(
    JSON.stringify(failures),
    /password_hash|wrong-password|token_hash/,
  );
});
test("账号操作强制原因、版本与身份不可转换，过期修改不覆盖", async () => {
  const p = "/accounts/users/" + ids.other,
    data = { active: false, capabilities: [], reason: "排查账号异常" };
  assert.equal((await op(p, "root", data, "PATCH")).status, 428);
  assert.equal(
    (await op(p, "root", { ...data, reason: "" }, "PATCH", await rev("other")))
      .status,
    400,
  );
  assert.equal(
    (
      await op(
        p,
        "root",
        { ...data, account_type: "operator" },
        "PATCH",
        await rev("other"),
      )
    ).status,
    400,
  );
  const previous = await rev("other");
  assert.equal((await op(p, "root", data, "PATCH", previous)).status, 200);
  assert.equal(
    (await op(p, "root", { ...data, active: true }, "PATCH", previous)).status,
    409,
  );
  assert.equal(
    (await request("/api/platform/v1/auth/me", "other")).status,
    401,
  );
  assert.equal((await login("other")).status, 401);
  assert.equal(
    (
      await op(
        p,
        "root",
        { ...data, active: true },
        "PATCH",
        await rev("other"),
      )
    ).status,
    200,
  );
  assert.equal((await login("other")).status, 200);
  assert.equal(
    (
      await op(
        p,
        "root",
        { ...data, active: true, capabilities: ["operations:monitor"] },
        "PATCH",
        await rev("other"),
      )
    ).status,
    400,
  );
  assert.equal((await op(p, "root", {}, "DELETE")).status, 404);
});
test("撤销登录立即失效，恢复账号不复活旧会话，登录记录不含密码", async () => {
  const old = cookies.other;
  assert.equal(
    (
      await op(
        `/accounts/users/${ids.other}/revoke-sessions`,
        "root",
        { reason: "用户请求退出全部设备" },
        "POST",
        await rev("other"),
      )
    ).status,
    200,
  );
  assert.equal(
    (await request("/api/platform/v1/auth/me", "other")).status,
    401,
  );
  await login("other");
  assert.notEqual(cookies.other, old);
  await login("throttled", "wrong-password");
  const log = (await op(`/accounts/users/${ids.other}/logins`)).body;
  assert.ok(log.items.some((l: any) => l.result === "success"));
  assert.ok(log.items.some((l: any) => l.result === "failed"));
  assert.doesNotMatch(
    JSON.stringify(log),
    /Operations-test|wrong-password|token|password/,
  );
});
test("授权撤销即时生效；最后一名账号管理员和本人停用受到保护", async () => {
  const p = "/accounts/users/" + ids.monitor;
  assert.equal(
    (
      await op(
        p,
        "root",
        { active: true, capabilities: [], reason: "调整岗位职责" },
        "PATCH",
        await rev("monitor"),
      )
    ).status,
    200,
  );
  assert.equal((await op("/monitor/overview", "monitor")).status, 403);
  assert.equal(
    (
      await op(
        p,
        "root",
        {
          active: true,
          capabilities: ["operations:monitor"],
          reason: "恢复监控岗位",
        },
        "PATCH",
        await rev("monitor"),
      )
    ).status,
    200,
  );
  assert.equal((await op("/monitor/overview", "monitor")).status, 200);
  const rootPath = "/accounts/users/" + ids.root;
  assert.equal(
    (
      await op(
        rootPath,
        "root",
        {
          active: false,
          capabilities: ["account_admin"],
          reason: "本人停用验证",
        },
        "PATCH",
        await rev("root"),
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await op(
        rootPath,
        "root",
        { active: true, capabilities: [], reason: "最后管理员撤权" },
        "PATCH",
        await rev("root"),
      )
    ).status,
    400,
  );
});
test("团队概览只读并且只返回元信息，不能访问成员目录及任何团队业务", async () => {
  const list = (await op("/teams/teams?q=T-OPS23456", "observer")).body;
  assert.equal(list.total, 1);
  assert.equal(list.items[0].member_count, 1);
  assert.deepEqual(list.items[0].applications, []);
  const detail = (await op("/teams/teams/" + team, "observer")).body;
  assert.deepEqual(Object.keys(detail).sort(), ["applications", "team"]);
  for (const method of ["PATCH", "DELETE"])
    assert.equal(
      (
        await op(
          "/teams/teams/" + team,
          "observer",
          { name: "越权改名" },
          method,
        )
      ).status,
      404,
    );
  assert.equal(
    (await request(`/api/platform/v1/teams/${team}`, "observer")).status,
    403,
  );
  for (const m of moduleIds)
    assert.equal(
      (
        await request(
          `/api/${m}/v1/teams/${team}/${m === "project" ? "workspace" : "bootstrap"}`,
          "observer",
        )
      ).status,
      403,
    );
  assert.equal(
    (await env.dbs.platform.one("SELECT name FROM teams WHERE id=?", [team]))
      .name,
    "运维只读团队",
  );
});
test("监控初始值为待检查；真实健康采集覆盖网关、各服务、数据库、存储与邮件", async () => {
  const initial = (await op("/monitor/overview", "monitor")).body;
  assert.ok(initial.checks.length === 6);
  assert.ok(initial.checks.every((c: any) => c.status === "unknown"));
  await env.env.drain();
  const check = await op("/monitor/check", "monitor", {});
  assert.equal(check.status, 200, JSON.stringify(check.body));
  for (const c of check.body.checks)
    assert.equal(c.status, "healthy", c.id + ": " + c.detail);
  const service = check.body.checks.find(
    (c: any) => c.id === "service:platform",
  );
  assert.ok(service.metrics.requests > 0);
  assert.ok(service.metrics.version);
  assert.ok(service.checked_at);
  assert.doesNotMatch(
    JSON.stringify(check.body),
    /password|oa_session|SERVICE_KEY|MONITOR_KEY|owner_email/,
  );
  const history = (
    await op("/monitor/history?check=service%3Aplatform&hours=24", "monitor")
  ).body;
  assert.ok(history.items.length >= 1);
  assert.equal(
    (await op("/monitor/history?check=uninstalled&hours=24", "monitor")).status,
    404,
  );
});
test("监控内部接口拒绝普通会话与伪造密钥，不暴露请求路径或业务内容", async () => {
  for (const name of ["platform"]) {
    const base =
      process.env["OA_" + name.toUpperCase().replaceAll("-", "_") + "_URL"]!;
    assert.equal(
      (
        await env.request(base + "/internal/telemetry", {
          headers: { Cookie: cookies.root },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await env.request(base + "/internal/telemetry", {
          headers: { "X-OA-Monitor-Key": "wrong" },
        })
      ).status,
      403,
    );
    const r = await env.request(base + "/internal/telemetry", {
      headers: { "X-OA-Monitor-Key": process.env.OA_MONITOR_KEY! },
    });
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.deepEqual(Object.keys(body).sort(), [
      "contract_version",
      "database",
      "metrics",
      "module",
      "storage",
      "version",
    ]);
    assert.doesNotMatch(
      JSON.stringify(body),
      /operations.test|users\/|password|cookie/,
    );
  }
});
test("故障告警去重、恢复记录闭环；服务异常不影响其他应用", async () => {
  const original = process.env.OA_PLATFORM_URL;
  try {
    process.env.OA_PLATFORM_URL = "http://127.0.0.1:1";
    const fail = (await op("/monitor/check", "monitor", {})).body;
    assert.equal(
      fail.checks.find((c: any) => c.id === "service:platform").status,
      "unhealthy",
    );
    assert.equal(
      fail.checks.find((c: any) => c.id === "database:platform").status,
      "unknown",
    );
    assert.equal((await op("/teams/teams", "observer")).status, 200);
    await op("/monitor/check", "monitor", {});
    const alerts = (await op("/monitor/alerts?state=open", "monitor")).body
      .items;
    assert.equal(
      alerts.filter((a: any) => a.check_id === "service:platform").length,
      1,
    );
  } finally {
    process.env.OA_PLATFORM_URL = original;
  }
  await op("/monitor/check", "monitor", {});
  const resolved = (await op("/monitor/alerts?state=resolved", "monitor")).body
    .items;
  assert.ok(
    resolved.some(
      (a: any) => a.check_id === "service:platform" && a.resolved_at,
    ),
  );
  assert.equal(
    (await op("/monitor/alerts?state=open", "monitor")).body.total,
    0,
  );
});
test("过期成功记录不能继续显示正常；缺少监控配置明确显示待检查", async () => {
  await env.dbs.platform.run(
    "UPDATE monitor_samples SET checked_at=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 1 HOUR)",
  );
  const stale = (await op("/monitor/overview", "monitor")).body;
  assert.ok(stale.checks.every((c: any) => c.status === "unknown"));
  const key = process.env.OA_MONITOR_KEY;
  delete process.env.OA_MONITOR_KEY;
  try {
    const result = (await op("/monitor/check", "monitor", {})).body;
    assert.ok(
      result.checks
        .filter((c: any) => c.id.startsWith("service:"))
        .every((c: any) => c.status === "unknown"),
    );
  } finally {
    process.env.OA_MONITOR_KEY = key;
  }
  await op("/monitor/check", "monitor", {});
});
test("操作审计包含操作者、原因、结果与变更；运维应用不能查看别的应用审计", async () => {
  const audit = (await op("/accounts/audit")).body;
  assert.ok(audit.items.some((a: any) => a.result === "failed"));
  assert.ok(
    audit.items.some(
      (a: any) =>
        a.result === "success" &&
        a.reason === "排查账号异常" &&
        a.actor_name === "root" &&
        a.detail.after,
    ),
  );
  assert.equal((await op("/accounts/audit", "monitor")).status, 403);
  assert.equal((await op("/teams/audit", "observer")).status, 200);
  assert.doesNotMatch(
    JSON.stringify(audit),
    /password_hash|Operations-test|oa_session/,
  );
});
test("系统应用声明校验作用域、重复授权与路径；空目录可用", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "oa-system-catalog-"));
  try {
    assert.deepEqual(loadOperationsCatalog(dir), []);
    const sample = {
      contract_version: 1,
      scope: "system",
      id: "fixture",
      name: "自定义运维",
      description: "目录验收",
      capability: "fixture:observe",
      role_label: "观察员",
      icon: "Activity",
      color: "#2563eb",
      order: 1,
    };
    await writeFile(path.join(dir, "fixture.json"), JSON.stringify(sample));
    assert.equal(loadOperationsCatalog(dir)[0].name, "自定义运维");
    await writeFile(
      path.join(dir, "duplicate.json"),
      JSON.stringify({ ...sample, id: "duplicate" }),
    );
    assert.throws(() => loadOperationsCatalog(dir), /重复/);
    await rm(path.join(dir, "duplicate.json"));
    await writeFile(
      path.join(dir, "fixture.json"),
      JSON.stringify({ ...sample, scope: "team" }),
    );
    assert.throws(() => loadOperationsCatalog(dir));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("并发账号更新只有一个版本成功，不覆盖后到修改", async () => {
  const headers = await rev("other"),
    p = "/accounts/users/" + ids.other;
  const attempts = await Promise.all(
    [1, 2].map((n) =>
      op(
        p,
        "root",
        { active: true, capabilities: [], reason: "并发验收操作 " + n },
        "PATCH",
        headers,
      ),
    ),
  );
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
});

test("并发采集共享一次探针，采样历史不重复写入", async () => {
  const { collectMonitoring } =
    await import("../apps/platform/server/operations/monitor.ts");
  const before = Number(
    (await env.dbs.platform.one("SELECT COUNT(*) n FROM monitor_samples")).n,
  );
  await Promise.all([
    collectMonitoring(),
    collectMonitoring(),
    collectMonitoring(),
  ]);
  const after = Number(
    (await env.dbs.platform.one("SELECT COUNT(*) n FROM monitor_samples")).n,
  );
  assert.equal(
    after - before,
    (await op("/monitor/overview")).body.checks.length,
  );
});
