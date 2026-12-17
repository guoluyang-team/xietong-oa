import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test, { before, after } from "node:test";
import { inTeam } from "../packages/server/team-context.ts";
import {
  resourceRead,
  inspectResource,
} from "../packages/app-worker/resources.ts";
import { installationFetch } from "./marketplace-apps.ts";
import { browserEnvironment } from "./browser-environment.ts";
let env: Awaited<ReturnType<typeof browserEnvironment>>,
  cookie: string,
  memberCookie: string,
  actor: string,
  member: string;
const a = "10000000-0000-4000-8000-000000000001",
  b = "10000000-0000-4000-8000-000000000002",
  names = [
    "project",
    "library",
    "notices",
    "finance",
    "task-center",
    "seals",
    "feedback",
  ];
before(async () => {
  env = await browserEnvironment();
  await env.seedTeam(b);
  for (const [j, email] of [
    "admin@projectflow.local",
    "member1@projectflow.local",
  ].entries()) {
    const r = await env.env.call("", "/auth/login", {
      email,
      password: process.env.DEMO_PASSWORD,
    });
    const c = r.headers.get("set-cookie")!.split(";")[0],
      u = await env.dbs.platform.one("SELECT id FROM users WHERE email=?", [
        email,
      ]);
    if (j) {
      memberCookie = c;
      member = u.id;
    } else {
      cookie = c;
      actor = u.id;
    }
  }
});
after(async () => env?.stop());
const app = (team: string, name: string) =>
  env.dbs.platform.one(
    "SELECT i.*,r.manifest FROM app_installations i JOIN app_releases r ON r.id=i.release_id WHERE i.team_id=? AND i.app_id=? AND state<>'removed'",
    [team, "sample." + name],
  );
async function action(
  team: string,
  name: string,
  action: string,
  body = {},
  as = cookie,
) {
  const i = await app(team, name);
  const r = await env.env.call(
    as,
    `/teams/${team}/installations/${i.id}/${action}`,
    { request_key: randomUUID(), ...body },
    "POST",
    { "If-Match": String(i.revision) },
  );
  if (r.status !== 202) return r;
  await env.env.drain();
  return {
    ...r,
    operation: await env.dbs.platform.one(
      "SELECT * FROM app_operations WHERE id=?",
      [r.data.id],
    ),
  };
}
async function snapshots(team: string) {
  return inTeam({ teamId: team, actorId: actor }, async () => {
    const result: Record<string, string> = {};
    for (const name of names) {
      const db = await env.market.database(name, team),
        [tables] = await db.pool.query<any[]>("SHOW TABLES");
      const data = [];
      for (const row of tables) {
        const table = String(Object.values(row)[0]);
        if (table === "module_lifecycle") continue;
        data.push(
          table +
            JSON.stringify(
              (await db.rows("SELECT * FROM `" + table + "`"))
                .map((r: any) => JSON.stringify(r))
                .sort(),
            ),
        );
      }
      result[name] = data.sort().join("\n");
    }
    return result;
  });
}
test("市场管理只允许团队所有者与管理员，核心团队管理不可卸载", async () => {
  for (const operation of ["inspect", "clear", "uninstall", "update"])
    assert.equal(
      (await action(a, "library", operation, {}, memberCookie)).status,
      403,
    );
  assert.equal(
    (
      await env.env.call(cookie, `/teams/${a}/marketplace/install`, {
        request_key: randomUUID(),
        release_id: randomUUID(),
        initial_role: "member",
        acknowledge_changes: true,
      })
    ).status,
    404,
  );
  assert.equal(
    (await env.env.call(cookie, `/teams/${a}/applications/library/enable`, {}))
      .status,
    404,
  );
});
test("七个实际安装均拒绝非空卸载和错误清空确认，不可改写历史保持受保护", async () => {
  for (const name of names) {
    const result: any = await action(a, name, "uninstall");
    assert.equal(result.operation.status, "failed", name);
    assert.match(result.operation.error, /仍有/);
    assert.equal((await app(a, name)).state, "ready");
    assert.equal(
      (await action(a, name, "clear", { confirmation: "错误确认" })).status,
      400,
    );
  }
  await inTeam({ teamId: a, actorId: actor }, async () => {
    await assert.rejects(env.dbs.finance.run("DELETE FROM ledger"));
    await assert.rejects(env.dbs.feedback.run("DELETE FROM messages"));
  });
});
test("仅有孤立文件也不能卸载；旧代次令牌与跨应用文件路径均不可写入", async () => {
  const created = await env.env.call(cookie, "/teams", {
      name: "文件边界团队",
      request_key: randomUUID(),
    }),
    team = created.data.id;
  const i = await env.install(team, cookie, "library"),
    r = await resourceRead(i.runtime.id);
  await writeFile(
    path.join(r.directory, "objects", "orphan"),
    "未关联但仍属团队的文件",
  );
  const token = await env.env.call(
    cookie,
    `/teams/${team}/apps/sample.library/open`,
    {},
  );
  const blocked: any = await action(team, "library", "uninstall");
  assert.equal(blocked.operation.status, "failed");
  assert.match(blocked.operation.error, /1 个文件/);
  const response = await installationFetch(
    token.data.origin,
    `/api/library/v1/teams/${team}/folders`,
    token.data.token,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "旧会话写入" }),
    },
  );
  assert.equal(response.status, 409);
  const info = await env.env.call(cookie, `/teams/${team}`);
  assert.equal(
    (
      (await action(team, "library", "clear", {
        confirmation: info.data.team.code + "/资料中心",
      })) as any
    ).operation.status,
    "succeeded",
  );
  assert.equal(
    (
      await inspectResource(
        await resourceRead((await app(team, "library")).runtime.id),
      )
    ).empty,
    true,
  );
  assert.equal(
    ((await action(team, "library", "uninstall")) as any).operation.status,
    "succeeded",
  );
});
test("逐个整体清空包含配置、历史和附件；另一团队与其他应用逐表保持不变", async () => {
  const other = await snapshots(b),
    code = (await env.env.call(cookie, `/teams/${a}`)).data.team.code;
  for (const name of names) {
    const before = await snapshots(a),
      i = await app(a, name),
      r = await resourceRead(i.runtime.id);
    const result: any = await action(a, name, "clear", {
      confirmation: code + "/" + i.manifest.name,
    });
    assert.equal(result.operation.status, "succeeded", JSON.stringify(result));
    assert.equal((await inspectResource(r)).empty, true);
    assert.deepEqual(await readdir(path.join(r.directory, "objects")), []);
    assert.deepEqual(await snapshots(b), other);
    const after = await snapshots(a);
    for (const n of names.filter((n) => n !== name))
      assert.equal(after[n], before[n], name + " changed " + n);
    const boot = await env.env.call(cookie, `/teams/${a}/bootstrap`);
    assert.ok(!boot.data.modules.some((m: any) => m.id === "sample." + name));
  }
});
test("卸载撤销旧授权与邀请配置；重新安装仅授予新安装岗位，不恢复旧授权", async () => {
  const team = await env.env.call(cookie, `/teams/${a}`);
  const invitation = await env.env.call(
    cookie,
    `/teams/${a}/invitations`,
    { email: "invited@sample.test", grants: { "sample.notices": "publisher" } },
    "POST",
    { "If-Match": String(team.data.team.revision) },
  );
  assert.equal(invitation.status, 200);
  for (const name of names)
    assert.equal(
      ((await action(a, name, "uninstall")) as any).operation.status,
      "succeeded",
    );
  const detail = await env.env.call(cookie, `/teams/${a}`);
  assert.deepEqual(detail.data.modules, {});
  assert.deepEqual(detail.data.grants, []);
  assert.ok(
    detail.data.invitations.every(
      (i: any) => Object.keys(i.grants).length === 0,
    ),
  );
  const installed = await env.install(a, cookie, "notices", "member");
  assert.deepEqual(
    await env.dbs.platform.rows(
      "SELECT user_id,role FROM team_module_grants WHERE installation_id=?",
      [installed.id],
    ),
    [{ user_id: actor, role: "member" }],
  );
});
test("团队管理员没有业务角色仍能管理安装，普通使用者不能给自己增加权限", async () => {
  await env.dbs.platform.run(
    "UPDATE team_memberships SET role='admin' WHERE team_id=? AND user_id=?",
    [b, member],
  );
  await env.dbs.platform.run(
    "DELETE FROM team_module_grants WHERE team_id=? AND user_id=?",
    [b, member],
  );
  assert.equal(
    (await env.env.call(memberCookie, `/teams/${b}/marketplace`)).status,
    200,
  );
  assert.equal(
    (
      await env.env.call(
        memberCookie,
        `/teams/${b}/apps/sample.library/open`,
        {},
      )
    ).status,
    403,
  );
  assert.equal(
    ((await action(b, "library", "inspect", {}, memberCookie)) as any).operation
      .status,
    "succeeded",
  );
});
test("应用中的可选范围来自当前团队的安装目录，卸载后不保留固定业务选项", async () => {
  await env.install(a, cookie, "feedback", "member");
  const response = await env.market.request(
    cookie,
    "feedback",
    a,
    "/bootstrap",
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.ok(JSON.stringify(body).includes("sample.notices"));
  assert.ok(!JSON.stringify(body).includes('"sample.finance"'));
  assert.equal(
    ((await action(a, "notices", "uninstall")) as any).operation.status,
    "succeeded",
  );
  const fresh = await env.market.request(cookie, "feedback", a, "/bootstrap");
  assert.ok(!JSON.stringify(await fresh.json()).includes("sample.notices"));
});
