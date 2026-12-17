import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import test, { before, after } from "node:test";
import { browserEnvironment } from "./browser-environment.ts";
import { moduleIds } from "../packages/server/module-registry.ts";

let env: Awaited<ReturnType<typeof browserEnvironment>>;
const ids = Object.fromEntries(
  ["owner", "admin", "member", "ops", "support"].map((n) => [n, randomUUID()]),
);
const cookies: Record<string, string> = {};
const team = randomUUID();
const password = "AccountBoundary-2026!";
async function request(
  path: string,
  as = "owner",
  body?: unknown,
  method = body === undefined ? "GET" : "POST",
) {
  const headers: Record<string, string> = {};
  if (method === "PATCH" && path.includes("/operations/accounts/users/")) {
    const target = await env.dbs.platform.one(
      "SELECT revision FROM users WHERE id=?",
      [path.split("/").at(-1)],
    );
    headers["If-Match"] = String(target?.revision);
    body = { ...(body as object), reason: "权限边界验收" };
  }
  const r = await env.request(env.base + path, {
    method,
    headers: {
      Cookie: cookies[as] || "",
      "Content-Type": "application/json",
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
}
const p = (path: string, as = "owner", body?: unknown, method?: string) =>
  request("/api/platform/v1" + path, as, body, method);
before(async () => {
  env = await browserEnvironment({ seed: false });
  await env.dbs.platform.run("DELETE FROM platform_grants WHERE user_id=? AND capability='account_admin'",[env.env.users[2].id]);
  const hash = await bcrypt.hash(password, 4);
  for (const [name, id] of Object.entries(ids)) {
    await env.dbs.platform.run(
      "INSERT INTO users(id,name,email,password_hash,email_verified_at,account_type) VALUES(?,?,?,?,NOW(),?)",
      [
        id,
        name,
        name + "@boundary.test",
        hash,
        ["ops", "support"].includes(name) ? "operator" : "user",
      ],
    );
    const r = await env.request(env.base + "/api/platform/v1/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: name + "@boundary.test", password }),
    });
    assert.equal(r.status, 200);
    cookies[name] = r.headers.get("set-cookie")!.split(";")[0];
  }
  await env.dbs.platform.run(
    "INSERT INTO teams(id,code,name,created_by,owner_user_id) VALUES(?,'T-BOUND234','边界测试团队',?,?)",
    [team, ids.owner, ids.owner],
  );
  for (const name of ["owner", "admin", "member"])
    await env.dbs.platform.run(
      "INSERT INTO team_memberships(id,team_id,user_id,role) VALUES(?,?,?,?)",
      [randomUUID(), team, ids[name], name === "member" ? "member" : "admin"],
    );
  for(const name of moduleIds) await env.install(team,cookies.owner,name);
  await env.dbs.platform.run(
    "INSERT INTO platform_grants(user_id,capability) VALUES(?,'account_admin'),(?,'sample.feedback:support')",
    [ids.ops, ids.support],
  );
});
after(async () => {
  await env?.stop();
});

test("所有者、团队管理员和成员均不能查看或修改平台账号", async () => {
  for (const name of ["owner", "admin", "member"]) {
    assert.equal((await p("/operations/accounts/users", name)).status, 403);
    for (const method of ["PATCH", "DELETE"])
      assert.equal(
        (
          await p(
            "/operations/accounts/users/" + ids.member,
            name,
            { active: false, capabilities: [] },
            method,
          )
        ).status,
        403,
      );
    const boot = (await p("/bootstrap", name)).body;
    assert.equal(boot.user.account_type, "user");
    assert.deepEqual(boot.capabilities, []);
    assert.deepEqual(boot.product_entries, []);
  }
  assert.equal(
    (
      await env.dbs.platform.one("SELECT active FROM users WHERE id=?", [
        ids.member,
      ])
    ).active,
    1,
  );
});
test("残留全局授权不能使普通账号获得运维能力", async () => {
  await env.dbs.platform.run(
    "INSERT INTO platform_grants(user_id,capability) VALUES(?,'account_admin'),(?,'sample.feedback:support')",
    [ids.owner, ids.owner],
  );
  try {
    assert.equal((await p("/operations/accounts/users")).status, 403);
    assert.equal(
      (await p("/app-extensions/sample.feedback/support/installations")).status,
      403,
    );
    const boot = (await p("/bootstrap")).body;
    assert.deepEqual(boot.capabilities, []);
    assert.deepEqual(boot.product_entries, []);
    assert.equal((await p("/teams/" + team)).status, 200);
  } finally {
    await env.dbs.platform.run("DELETE FROM platform_grants WHERE user_id=?", [
      ids.owner,
    ]);
  }
});
test("注册与个人资料接口不能指定或修改运维身份", async () => {
  assert.equal(
    (
      await p("/auth/register", "none", {
        name: "伪造身份",
        email: "forged@boundary.test",
        password,
        account_type: "operator",
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await p(
        "/auth/profile",
        "owner",
        { name: "测试", account_type: "operator" },
        "PATCH",
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await p(
        "/auth/profile",
        "owner",
        { name: "测试", capabilities: ["account_admin"] },
        "PATCH",
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await env.dbs.platform.one("SELECT account_type FROM users WHERE id=?", [
        ids.owner,
      ])
    ).account_type,
    "user",
  );
});
test("独立运维账号不获取团队目录，不得创建团队或接受邀请", async () => {
  const token = "a".repeat(64);
  const { hash } = await import("../apps/platform/server/auth.ts");
  await env.dbs.platform.run(
    "INSERT INTO team_invitations(id,team_id,email,token_hash,grants,grant_versions,invited_by,expires_at) VALUES(?,?,?,?,JSON_OBJECT(),JSON_OBJECT(),?,DATE_ADD(NOW(),INTERVAL 1 DAY))",
    [randomUUID(), team, "ops@boundary.test", hash(token), ids.owner],
  );
  const boot = (await p("/bootstrap", "ops")).body;
  assert.equal(boot.user.account_type, "operator");
  assert.deepEqual(boot.teams, []);
  assert.deepEqual(boot.modules, []);
  assert.equal(boot.pending_invitations, 0);
  for (const path of [
    "/teams",
    "/teams/" + team,
    "/teams/" + team + "/bootstrap",
    "/teams/" + team + "/applications",
    "/invitations",
    "/invitations/" + token,
  ])
    assert.equal((await p(path, "ops")).status, 403, path);
  assert.equal(
    (await p("/teams", "ops", { name: "不得创建", request_key: randomUUID() }))
      .status,
    403,
  );
  assert.equal(
    (await p("/invitations/" + token + "/accept", "ops", {})).status,
    403,
  );
  assert.equal(
    (
      await env.dbs.platform.one(
        "SELECT status FROM team_invitations WHERE token_hash=?",
        [hash(token)],
      )
    ).status,
    "pending",
  );
  assert.equal(
    (
      await env.dbs.platform.one(
        "SELECT COUNT(*) n FROM team_memberships WHERE user_id=?",
        [ids.ops],
      )
    ).n,
    0,
  );
});
test("即使存在错误的成员记录与应用授权，运维身份仍不能访问团队业务", async () => {
  await env.dbs.platform.run(
    "INSERT INTO team_memberships(id,team_id,user_id,role) VALUES(?,?,?,'admin')",
    [randomUUID(), team, ids.ops],
  );
  try {
    for (const module of moduleIds) {
      await env.dbs.platform.run(
        "INSERT INTO team_module_grants(team_id,user_id,module_id,installation_id,role) SELECT ?,?,?,id,'admin' FROM app_installations WHERE team_id=? AND app_id=?",
        [team, ids.ops, "sample."+module, team, "sample."+module],
      );
      assert.equal(
        (
          await request(
            `/api/${module}/v1/teams/${team}/${module === "project" ? "workspace" : "bootstrap"}`,
            "ops",
          )
        ).status,
        403,
        module,
      );
    }
    assert.equal(
      (await p("/teams/" + team, "ops", { name: "越权改名" }, "PATCH")).status,
      403,
    );
    assert.equal(
      (
        await p("/teams/" + team + "/marketplace/installations/unknown/clear", "ops", {
          confirmation: "anything",
        })
      ).status,
      403,
    );
    const boot = (await p("/bootstrap", "ops")).body;
    assert.deepEqual(boot.teams, []);
    const members = (await p("/teams/" + team)).body.members;
    assert.ok(!members.some((m: any) => m.user_id === ids.ops));
  } finally {
    await env.dbs.platform.run(
      "DELETE FROM team_module_grants WHERE user_id=?",
      [ids.ops],
    );
    await env.dbs.platform.run("DELETE FROM team_memberships WHERE user_id=?", [
      ids.ops,
    ]);
  }
});
test("账号运维不能把普通用户升级为运维；客服账号没有账号管理权限", async () => {
  assert.equal((await p("/operations/accounts/users", "ops")).status, 200);
  assert.equal((await p("/operations/accounts/users", "support")).status, 403);
  assert.equal(
    (
      await p(
        "/operations/accounts/users/" + ids.owner,
        "ops",
        { active: true, capabilities: ["account_admin"] },
        "PATCH",
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await p(
        "/operations/accounts/users/" + ids.owner,
        "ops",
        { active: true, capabilities: [], account_type: "operator" },
        "PATCH",
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await p(
        "/operations/accounts/users/" + ids.member,
        "ops",
        { active: false, capabilities: [] },
        "PATCH",
      )
    ).status,
    200,
  );
  assert.equal((await p("/auth/me", "member")).status, 401);
  assert.equal(
    (
      await p(
        "/operations/accounts/users/" + ids.member,
        "ops",
        { active: true, capabilities: [] },
        "PATCH",
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await p(
        "/operations/accounts/users/" + ids.ops,
        "ops",
        { active: true, capabilities: [] },
        "PATCH",
      )
    ).status,
    400,
  );
  assert.equal(
    (await p("/operations/accounts/users/" + ids.member, "ops", {}, "DELETE"))
      .status,
    404,
  );
});
