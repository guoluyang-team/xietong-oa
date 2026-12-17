import bcrypt from "bcryptjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { inTeam } from "../packages/server/team-context.ts";
import { moduleIds } from "../packages/server/module-registry.ts";
import { browserEnvironment } from "./browser-environment.ts";
let env: Awaited<ReturnType<typeof browserEnvironment>>,
  outbox: string,
  a: string,
  b: string;
const users = Object.fromEntries(
  ["owner", "member", "outsider", "support"].map((n) => [n, randomUUID()]),
);
const cookies: Record<string, string> = {};
const password = "TeamTestPassword2026!";
async function req(
  path: string,
  body?: any,
  as = "owner",
  method = body === undefined ? "GET" : "POST",
  headers: Record<string, string> = {},
) {
  const support = path.match(/^\/api\/feedback\/v1\/support(.*)$/);
  const options: RequestInit = {method,headers:{"Content-Type":"application/json",Cookie:cookies[as] || "",...headers},body:body===undefined?undefined:JSON.stringify(body)};
  if(support){
    const code=new URL("http://test"+path).searchParams.get("team");
    const selected=support[1].match(/^\/teams\/([^/]+)/)?.[1] || (code?(await env.dbs.platform.one("SELECT id FROM teams WHERE code=?",[code]))?.id:null) || a;
    const r=await env.market.request(cookies[as] || "","feedback",selected,support[1],options,"support");
    return {status:r.status,body:await r.json(),headers:r.headers};
  }
  const r = await env.request(env.base + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(cookies[as] ? { Cookie: cookies[as] } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json(), headers: r.headers };
}
const p = (
  path: string,
  body?: any,
  as = "owner",
  method?: string,
  headers?: Record<string, string>,
) => req("/api/platform/v1" + path, body, as, method, headers);
async function good(path: string, body?: any, as = "owner", method?: string) {
  const r = await p(path, body, as, method);
  assert.ok(r.status >= 200 && r.status < 300, JSON.stringify(r));
  return r.body;
}
async function change(
  team: string,
  path: string,
  body: any,
  as = "owner",
  method = "POST",
) {
  const info = await good(`/teams/${team}`, undefined, as);
  return p(`/teams/${team}${path}`, body, as, method, {
    "If-Match": String(info.team.revision),
  });
}
async function invite(
  team: string,
  email: string,
  grants: any = {},
  as = "owner",
) {
  const r = await change(team, "/invitations", { email, grants }, as);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.url.split("token=")[1];
}
before(async () => {
  outbox = await mkdtemp(join(tmpdir(), "oa-team-mail-"));
  process.env.OA_MAIL_MODE = "file";
  process.env.OA_MAIL_OUTBOX = outbox;
  env = await browserEnvironment({ seed: false });
  process.env.OA_MAIL_OUTBOX = outbox;
  for (const [name, id] of Object.entries(users)) {
    await env.dbs.platform.run(
      "INSERT INTO users(id,name,email,password_hash,email_verified_at,account_type) VALUES(?,?,?,?,NOW(),?)",
      [
        id,
        name,
        name + "@teams.test",
        await bcrypt.hash(password, 4),
        name === "support" ? "operator" : "user",
      ],
    );
    const r = await p(
      "/auth/login",
      { email: name + "@teams.test", password },
      "none",
    );
    assert.equal(r.status, 200);
    cookies[name] = r.headers.get("set-cookie")!.split(";")[0];
  }
  await env.dbs.platform.run(
    "INSERT INTO platform_grants(user_id,capability) VALUES(?,'sample.feedback:support')",
    [users.support],
  );
});
after(async () => {
  await env?.stop();
  if (outbox) await rm(outbox, { recursive: true, force: true });
});
test("个人注册与邮箱验证；未验证账号不能创建团队", async () => {
  assert.equal(
    (
      await p(
        "/auth/register",
        { name: "注册用户", email: "registered@teams.test", password },
        "none",
      )
    ).status,
    202,
  );
  const login = await p(
    "/auth/login",
    { email: "registered@teams.test", password },
    "none",
  );
  cookies.registered = login.headers.get("set-cookie")!.split(";")[0];
  assert.equal(
    (
      await p(
        "/teams",
        { request_key: randomUUID(), name: "未验证团队" },
        "registered",
      )
    ).status,
    403,
  );
  const files = await readdir(outbox);
  assert.equal(files.length, 1);
  const mail = JSON.parse(await readFile(join(outbox, files[0]), "utf8"));
  const token = mail.text.match(/token=([a-f0-9]{64})/)[1];
  assert.equal((await p("/auth/verify-email", { token }, "none")).status, 200);
  assert.equal((await p("/auth/verify-email", { token }, "none")).status, 200);
  assert.equal(
    (
      await p(
        "/teams",
        { request_key: randomUUID(), name: "已验证团队" },
        "registered",
      )
    ).status,
    201,
  );
});
test("创建多个团队；初始权限为普通使用者；无团队删除接口", async () => {
  a = (await good("/teams", { request_key: randomUUID(), name: "甲团队" })).id;
  b = (
    await good(
      "/teams",
      { request_key: randomUUID(), name: "乙团队" },
      "member",
    )
  ).id;
  const boot = await good(`/teams/${a}/bootstrap`);
  assert.equal(boot.team.role, "owner");
  assert.deepEqual(
    boot.modules.map((m: any) => m.id),
    ["marketplace", "team"],
  );
  for (const [team, actor] of [
    [a, "owner"],
    [b, "member"],
  ])
    for (const module of moduleIds) {
      await env.install(team, cookies[actor], module, "member");
    }
  const enabled = await good(`/teams/${a}/bootstrap`);
  assert.ok(
    enabled.modules
      .filter((m: any) => !["team", "marketplace"].includes(m.id))
      .every((m: any) => m.role === "member"),
  );
  assert.equal((await p(`/teams/${a}`, {}, "owner", "DELETE")).status, 404);
  assert.equal((await p(`/teams/${a}/leave`, {}, "owner")).status, 428);
  assert.equal((await change(a, "/leave", {})).status, 400);
  assert.equal(
    (await p(`/teams/${a}/bootstrap`, undefined, "member")).status,
    403,
  );
});
test("邀请绑定邮箱、重新邀请使旧链接失效；并发接受幂等", async () => {
  const old = await invite(a, "member@teams.test", { "sample.project": "member" });
  assert.equal(
    (await p(`/invitations/${old}/accept`, {}, "outsider")).status,
    404,
  );
  const token = await invite(a, "member@teams.test", {
    "sample.finance": "accountant",
    "sample.feedback": "member",
  });
  assert.equal(
    (await p(`/invitations/${old}/accept`, {}, "member")).status,
    409,
  );
  const result = await Promise.all([
    p(`/invitations/${token}/accept`, {}, "member"),
    p(`/invitations/${token}/accept`, {}, "member"),
  ]);
  assert.ok(
    result.every((r) => r.status === 200),
    JSON.stringify(result),
  );
  const boot = await good(`/teams/${a}/bootstrap`, undefined, "member");
  assert.equal(boot.team.role, "member");
  assert.equal(
    boot.modules.find((m: any) => m.id === "sample.finance").role,
    "accountant",
  );
  assert.equal(
    (await good(`/teams/${b}/bootstrap`, undefined, "member")).modules.find(
      (m: any) => m.id === "sample.finance",
    ).role,
    "member",
  );
});
test("普通成员只获取团队基本信息；应用处理权限不开放团队管理接口", async () => {
  const info = await good(`/teams/${a}`, undefined, "member");
  assert.equal(info.role, "member");
  assert.equal(info.team.id, a);
  assert.ok(Array.isArray(info.transfers));
  for (const key of ["members", "grants", "invitations", "audit"])
    assert.equal(
      key in info,
      false,
      key + " must remain private to team managers",
    );
  for (const [path, body, method] of [
    ["/invitations", { email: "outsider@teams.test", grants: {} }, "POST"],
    [`/members/${users.member}`, {}, "DELETE"],
    ["/ownership", { user_id: users.member }, "POST"],
  ] as const)
    assert.equal(
      (await change(a, path, body, "member", method)).status,
      403,
      path,
    );
  const ownerInfo = await good(`/teams/${a}`);
  assert.ok(Array.isArray(ownerInfo.members));
  assert.ok(Array.isArray(ownerInfo.grants));
});
test("团队角色独立、成员不能授权；所有者可自授权且记录审计", async () => {
  assert.equal(
    (await change(a, "", { name: "越权" }, "member", "PATCH")).status,
    403,
  );
  assert.equal(
    (
      await change(
        a,
        `/members/${users.member}`,
        { role: "admin", title: "", grants: { "sample.finance": "admin" } },
        "member",
        "PATCH",
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await change(
        a,
        `/members/${users.owner}`,
        {
          role: "member",
          title: "负责人",
          grants: {
            "sample.project": "admin",
            "sample.library": "admin",
            "sample.notices": "admin",
            "sample.finance": "admin",
            "sample.task-center": "admin",
            "sample.seals": "admin",
            "sample.feedback": "admin",
          },
        },
        "owner",
        "PATCH",
      )
    ).status,
    200,
  );
  const info = await good(`/teams/${a}`);
  assert.ok(info.audit.some((r: any) => r.action === "修改成员与应用授权"));
  assert.equal(
    (
      await p(`/teams/${a}`, { name: "过期编辑" }, "owner", "PATCH", {
        "If-Match": "1",
      })
    ).status,
    409,
  );
  const renamed = await change(
    a,
    "",
    { name: "甲团队新名称" },
    "owner",
    "PATCH",
  );
  assert.equal(renamed.status, 200);
  assert.equal((await good(`/teams/${a}/bootstrap`)).team.id, a);
});
test("过期、取消、拒绝及邀请人被撤权的邀请不能加入团队", async () => {
  const expired = await invite(a, "outsider@teams.test");
  await env.dbs.platform.run(
    "UPDATE team_invitations SET expires_at=DATE_SUB(NOW(),INTERVAL 1 DAY) WHERE team_id=? AND email=? AND status='pending'",
    [a, "outsider@teams.test"],
  );
  assert.equal(
    (await p(`/invitations/${expired}/accept`, {}, "outsider")).status,
    409,
  );
  const cancelled = await invite(a, "outsider@teams.test");
  const entry = await good(`/invitations/${cancelled}`, undefined, "outsider");
  assert.equal(
    (await change(a, `/invitations/${entry.id}`, {}, "owner", "DELETE")).status,
    200,
  );
  assert.equal(
    (await p(`/invitations/${cancelled}/accept`, {}, "outsider")).status,
    409,
  );
  const declined = await invite(a, "outsider@teams.test");
  assert.equal(
    (await p(`/invitations/${declined}/decline`, {}, "outsider")).status,
    200,
  );
  assert.equal(
    (await p(`/invitations/${declined}/accept`, {}, "outsider")).status,
    409,
  );
  assert.equal(
    (
      await change(
        a,
        `/members/${users.member}`,
        {
          role: "admin",
          title: "顾问",
          grants: { "sample.finance": "accountant", "sample.feedback": "member" },
        },
        "owner",
        "PATCH",
      )
    ).status,
    200,
  );
  const revoked = await invite(a, "outsider@teams.test", {}, "member");
  assert.equal(
    (
      await change(
        a,
        `/members/${users.member}`,
        {
          role: "member",
          title: "顾问",
          grants: { "sample.finance": "accountant", "sample.feedback": "member" },
        },
        "owner",
        "PATCH",
      )
    ).status,
    200,
  );
  assert.equal(
    (await p(`/invitations/${revoked}/accept`, {}, "outsider")).status,
    403,
  );
  assert.equal(
    (await p(`/teams/${a}/bootstrap`, undefined, "outsider")).status,
    403,
  );
});
test("管理员不能任免管理员或转交所有权；所有者可以取消转交", async () => {
  assert.equal(
    (
      await change(
        a,
        `/members/${users.member}`,
        {
          role: "admin",
          title: "顾问",
          grants: { "sample.finance": "accountant", "sample.feedback": "member" },
        },
        "owner",
        "PATCH",
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await change(
        a,
        `/members/${users.owner}`,
        { role: "admin", title: "负责人", grants: {} },
        "member",
        "PATCH",
      )
    ).status,
    403,
  );
  assert.equal(
    (await change(a, "/ownership", { user_id: users.owner }, "member")).status,
    403,
  );
  const transfer = await change(a, "/ownership", { user_id: users.member });
  assert.equal(transfer.status, 200);
  assert.equal(
    (await change(a, `/ownership/${transfer.body.id}`, {}, "owner", "DELETE"))
      .status,
    200,
  );
  assert.equal(
    (await p(`/teams/${a}/ownership/${transfer.body.id}/accept`, {}, "member"))
      .status,
    409,
  );
  assert.equal(
    (
      await change(
        a,
        `/members/${users.member}`,
        {
          role: "member",
          title: "顾问",
          grants: { "sample.finance": "accountant", "sample.feedback": "member" },
        },
        "owner",
        "PATCH",
      )
    ).status,
    200,
  );
});
test("不同团队相同主键、名称及子记录仍隔离；缺少上下文拒绝数据库访问", async () => {
  const cid = randomUUID(),
    file = randomUUID();
  for (const teamId of [a, b])
    await inTeam({ teamId, actorId: users.owner }, async () => {
      await env.dbs.library.run(
        "INSERT INTO folders(id,name,created_by) VALUES(?,?,?)",
        [cid, "同名目录", users.owner],
      );
      assert.equal(
        (await env.dbs.library.rows("SELECT * FROM folders")).length,
        1,
      );
    });
  await assert.rejects(env.dbs.library.rows("SELECT * FROM folders"));
  const onlyA = randomUUID();
  await inTeam({ teamId: a, actorId: users.owner }, () =>
    env.dbs.library.run(
      "INSERT INTO folders(id,name,created_by) VALUES(?,?,?)",
      [onlyA, "甲独有", users.owner],
    ),
  );
  await inTeam({ teamId: b, actorId: users.member }, async () => {
    assert.equal(
      await env.dbs.library.one("SELECT * FROM folders WHERE id=?", [onlyA]),
      undefined,
    );
    await assert.rejects(
      env.dbs.library.run(
        "INSERT INTO files(id,folder_id,name,created_by) VALUES(?,?,?,?)",
        [file, onlyA, "非法文件", users.member],
      ),
      (e: any) => e.code === "ER_NO_REFERENCED_ROW_2",
    );
  });
});
test("七个应用拒绝无团队接口与未加入团队；平台目录不泄漏其他团队", async () => {
  for (const module of [
    "project",
    "library",
    "notices",
    "finance",
    "task-center",
    "seals",
    "feedback",
  ]) {
    assert.equal(
      (await req(`/api/${module}/v1/bootstrap`)).status,
      404,
      module,
    );
    const path = module === "project" ? "/workspace" : "/bootstrap";
    assert.equal(
      (await req(`/api/${module}/v1/teams/${a}${path}`, undefined, "outsider"))
        .status,
      403,
      module,
    );
  }
  assert.equal((await p("/directory")).status, 404);
  assert.equal((await p("/operations/accounts/users", undefined, "member")).status, 403);
});
test("产品客服仅能跨团队处理已提交反馈，不能查看暂存附件或其他业务", async () => {
  const body = (title: string) => ({
    type: "issue",
    scope: "platform",
    title,
    description: "测试异常",
    request_key: randomUUID(),
    attachment_ids: [],
  });
  const fa = await req(`/api/feedback/v1/teams/${a}/feedback`, body("甲反馈"));
  assert.equal(fa.status, 201, JSON.stringify(fa.body));
  const fb = await req(
    `/api/feedback/v1/teams/${b}/feedback`,
    body("乙反馈"),
    "member",
  );
  assert.equal(fb.status, 201, JSON.stringify(fb.body));
  const queue = await req(
    "/api/feedback/v1/support/feedback",
    undefined,
    "support",
  );
  assert.equal(queue.status, 200, JSON.stringify(queue.body));
  assert.equal(queue.body.total, 1);
  const otherQueue=await env.market.request(cookies.support,"feedback",b,"/feedback",{},"support");
  assert.equal(otherQueue.status,200);
  assert.equal((await otherQueue.json()).total,1);
  assert.ok(queue.body.items.every((f: any) => f.team_name && f.creator_name));
  assert.equal(
    (await req("/api/feedback/v1/support/feedback", undefined, "owner")).status,
    403,
  );
  const path = `/api/feedback/v1/support/teams/${a}/feedback/${fa.body.id}`;
  const detail = await req(path, undefined, "support");
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  assert.equal(detail.body.permissions.withdraw, false);
  const action = {
    action: "reply",
    body: "产品客服答复",
    request_key: randomUUID(),
    attachment_ids: [],
  };
  const reply = await req(path + "/messages", action, "support", "POST", {
    "If-Match": "1",
  });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  const after = await req(`/api/feedback/v1/teams/${a}/feedback/${fa.body.id}`);
  assert.equal(after.body.messages.at(-1).author_role, "support");
  assert.equal(after.body.messages.at(-1).author_name, "support");
  assert.equal(
    (
      await req(
        path + "/messages",
        { ...action, request_key: randomUUID(), action: "withdraw" },
        "support",
        "POST",
        { "If-Match": "2" },
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await req(
        `/api/feedback/v1/support/teams/${b}/feedback/${fa.body.id}`,
        undefined,
        "support",
      )
    ).status,
    404,
  );
  const form = new FormData();
  form.set("file", new Blob(["暂存内容"]), "private.txt");
  const upload = await env.request(
    env.base + `/api/feedback/v1/teams/${a}/attachments`,
    { method: "POST", headers: { Cookie: cookies.owner }, body: form },
  );
  assert.equal(upload.status, 201);
  const attachment = await upload.json();
  assert.equal(
    (
      await req(
        `/api/feedback/v1/support/teams/${a}/attachments/${attachment.id}/content`,
        undefined,
        "support",
      )
    ).status,
    404,
  );
  for (const module of [
    "project",
    "library",
    "notices",
    "finance",
    "task-center",
    "seals",
  ])
    assert.equal(
      (
        await req(
          `/api/${module}/v1/teams/${a}/bootstrap`,
          undefined,
          "support",
        )
      ).status,
      403,
    );
  assert.equal((await p(`/teams/${a}`, undefined, "support")).status, 403);
  assert.equal(
    (
      await req(
        `/api/feedback/v1/support/teams/${a}/attachments`,
        {},
        "support",
      )
    ).status,
    403,
  );
  await inTeam({ teamId: a, actorId: users.owner }, async () =>
    assert.ok(
      (await env.dbs.feedback.rows("SELECT * FROM support_audit")).length >= 2,
    ),
  );
  await env.dbs.platform.run(
    "DELETE FROM platform_grants WHERE user_id=? AND capability='sample.feedback:support'",
    [users.support],
  );
  assert.equal((await req(path, undefined, "support")).status, 403);
});
test("普通用户即使残留客服权限也不能进入客服接口；独立客服不能代用户补充", async () => {
  await env.dbs.platform.run(
    "INSERT INTO platform_grants(user_id,capability) VALUES(?,'sample.feedback:support')",
    [users.owner],
  );
  await env.dbs.platform.run(
    "INSERT IGNORE INTO platform_grants(user_id,capability) VALUES(?,'sample.feedback:support')",
    [users.support],
  );
  try {
    const created = await req(`/api/feedback/v1/teams/${a}/feedback`, {
      type: "issue",
      scope: "platform",
      title: "独立客服回复验证",
      description: "用户与运维不能混用身份",
      request_key: randomUUID(),
      attachment_ids: [],
    });
    assert.equal(created.status, 201);
    const path = `/api/feedback/v1/support/teams/${a}/feedback/${created.body.id}`;
    assert.equal((await req(path)).status, 403);
    assert.deepEqual((await good("/bootstrap")).capabilities, []);
    const action = (kind: string, revision: number) =>
      req(
        path + "/messages",
        {
          action: kind,
          body: "客服说明",
          request_key: randomUUID(),
          attachment_ids: [],
        },
        "support",
        "POST",
        { "If-Match": String(revision) },
      );
    assert.equal((await action("request_info", 1)).body.status, "waiting");
    assert.equal((await action("reply", 2)).body.status, "waiting");
    const detail = await req(path, undefined, "support");
    assert.equal(detail.body.permissions.withdraw, false);
    assert.equal(detail.body.messages.at(-1).author_role, "support");
    assert.equal((await action("withdraw", 3)).status, 403);
    const own = await req(
      `/api/feedback/v1/teams/${a}/feedback/${created.body.id}/messages`,
      {
        action: "reply",
        body: "用户补充",
        request_key: randomUUID(),
        attachment_ids: [],
      },
      "owner",
      "POST",
      { "If-Match": "3" },
    );
    assert.equal(own.status, 200);
    assert.equal(own.body.status, "processing");
  } finally {
    await env.dbs.platform.run(
      "DELETE FROM platform_grants WHERE user_id=? AND capability='sample.feedback:support'",
      [users.owner],
    );
  }
});
test("退出只撤销目标团队；重新邀请不恢复旧授权", async () => {
  assert.equal((await change(a, "/leave", {}, "member")).status, 200);
  assert.equal(
    (await p(`/teams/${a}/bootstrap`, undefined, "member")).status,
    403,
  );
  assert.equal(
    (await p(`/teams/${b}/bootstrap`, undefined, "member")).status,
    200,
  );
  const token = await invite(a, "member@teams.test");
  await good(`/invitations/${token}/accept`, {}, "member");
  assert.equal(
    (await good(`/teams/${a}/bootstrap`, undefined, "member")).modules.length,
    2,
  );
});
test("转交须接任者确认、原所有者成为管理员，团队始终保留所有者", async () => {
  const r = await change(a, "/ownership", { user_id: users.member });
  assert.equal(r.status, 200);
  assert.equal((await good(`/teams/${a}`)).team.owner_user_id, users.owner);
  assert.equal(
    (await p(`/teams/${a}/ownership/${r.body.id}/accept`, {}, "outsider"))
      .status,
    403,
  );
  assert.equal(
    (await p(`/teams/${a}/ownership/${r.body.id}/accept`, {}, "member")).status,
    200,
  );
  assert.equal((await good(`/teams/${a}`)).role, "admin");
  assert.equal(
    (await change(a, `/members/${users.member}`, {}, "owner", "DELETE")).status,
    400,
  );
  assert.equal((await change(a, "/leave", {}, "owner")).status, 200);
  assert.equal(
    (await good(`/teams/${a}`, undefined, "member")).team.owner_user_id,
    users.member,
  );
});

test("正式团队编号在同名团队、改名、邀请与身份接口中保持一致，不提供公开入队入口", async () => {
  const t = (
    await good("/teams", { request_key: randomUUID(), name: "同名团队" })
  ).id;
  const other = (
    await good("/teams", { request_key: randomUUID(), name: "同名团队" })
  ).id;
  const info = await good(`/teams/${t}`);
  assert.match(info.team.code, /^T-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/);
  assert.notEqual(info.team.code, (await good(`/teams/${other}`)).team.code);
  const code = info.team.code;
  assert.equal(
    (await change(t, "", { name: "改名后团队" }, "owner", "PATCH")).status,
    200,
  );
  assert.equal((await good(`/teams/${t}/bootstrap`)).team.code, code);
  assert.equal(
    (await good("/bootstrap")).teams.find((x: any) => x.id === t).code,
    code,
  );
  assert.equal(
    (
      await change(
        t,
        "",
        { name: "任意", code: "T-CHANGED2" },
        "owner",
        "PATCH",
      )
    ).status,
    400,
  );
  await env.install(t,cookies.owner,"feedback","member");
  const token = await invite(t, "member@teams.test", { "sample.feedback": "member" });
  const invitation = await good(`/invitations/${token}`, undefined, "member");
  assert.equal(invitation.team.code, code);
  assert.equal((await p(`/teams/${code}`, undefined, "outsider")).status, 403);
  await good(`/invitations/${token}/accept`, {}, "member");
  const member = await good(`/teams/${t}`, undefined, "member");
  assert.deepEqual(member.contacts, [
    { name: "owner", email: "owner@teams.test", role: "owner" },
  ]);
  assert.deepEqual(member.ownModules, ["sample.feedback"]);
  assert.ok(!("members" in member));
  await assert.rejects(
    env.dbs.platform.run(
      "INSERT INTO teams(id,code,name,created_by,owner_user_id) VALUES(?,?,?,?,?)",
      [randomUUID(), code, "撞号团队", users.owner, users.owner],
    ),
    (e: any) =>
      e.code === "ER_DUP_ENTRY" && e.sqlMessage.includes("uq_team_code"),
  );
  const created = await req(
    `/api/feedback/v1/teams/${t}/feedback`,
    {
      type: "suggestion",
      scope: "platform",
      title: "编号快照",
      description: "说明",
      request_key: randomUUID(),
    },
    "member",
  );
  assert.equal(created.status, 201);
  const detail = await req(
    `/api/feedback/v1/teams/${t}/feedback/${created.body.id}`,
    undefined,
    "member",
  );
  assert.equal(detail.body.team_code, code);
});

test("邀请邮件由管理员显式发送，只投递到绑定邮箱，重复与失效链接受限", async () => {
  const t = (
    await good("/teams", { request_key: randomUUID(), name: "邀请邮件测试" })
  ).id;
  const before = new Set(await readdir(outbox));
  await env.install(t,cookies.owner,"feedback","member");
  const token = await invite(t, "member@teams.test", { "sample.feedback": "member" });
  assert.equal((await readdir(outbox)).length, before.size);
  const i = await good(`/invitations/${token}`, undefined, "member");
  const endpoint = `/teams/${t}/invitations/${i.id}/send`;
  assert.equal((await p(endpoint, { token }, "outsider")).status, 403);
  const send = await p(endpoint, { token });
  assert.equal(send.status, 200, JSON.stringify(send.body));
  const mailfile = (await readdir(outbox)).find((f) => !before.has(f))!;
  const mail = JSON.parse(await readFile(join(outbox, mailfile), "utf8"));
  assert.equal(mail.to, "member@teams.test");
  assert.ok(mail.text.includes(token) && mail.text.includes(i.team.code));
  assert.equal((await p(endpoint, { token })).status, 429);
  const entry = await env.dbs.platform.one(
    "SELECT * FROM team_invitations WHERE id=?",
    [i.id],
  );
  assert.equal(entry.delivery_status, "sent");
  assert.ok(!JSON.stringify(entry).includes(token));
  await invite(t, "member@teams.test");
  assert.equal((await p(endpoint, { token })).status, 409);
});

test("邀请邮件发送失败保留有效邀请，可修复邮件配置后重试", async () => {
  const t = (
    await good("/teams", { request_key: randomUUID(), name: "邮件恢复测试" })
  ).id;
  const token = await invite(t, "member@teams.test");
  const i = await good(`/invitations/${token}`, undefined, "member");
  const endpoint = `/teams/${t}/invitations/${i.id}/send`;
  const previous = process.env.OA_MAIL_OUTBOX;
  process.env.OA_MAIL_OUTBOX = join(outbox, "not-a-directory");
  const { writeFile, unlink } = await import("node:fs/promises");
  await writeFile(process.env.OA_MAIL_OUTBOX, "test");
  try {
    const response = await p(endpoint, { token });
    assert.equal(response.status, 502);
    assert.match(response.body.error, /链接仍然有效/);
    assert.equal(
      (await good(`/invitations/${token}`, undefined, "member")).status,
      "pending",
    );
    assert.equal(
      (
        await env.dbs.platform.one(
          "SELECT delivery_status FROM team_invitations WHERE id=?",
          [i.id],
        )
      ).delivery_status,
      "failed",
    );
  } finally {
    await unlink(process.env.OA_MAIL_OUTBOX);
    process.env.OA_MAIL_OUTBOX = previous;
  }
  await env.dbs.platform.run(
    "UPDATE team_invitations SET delivery_attempt_at=DATE_SUB(NOW(),INTERVAL 2 MINUTE) WHERE id=?",
    [i.id],
  );
  assert.equal((await p(endpoint, { token })).status, 200);
});

test("反馈认领并发受修订号保护；接手须说明，撤权处理人不阻断接手，用户仍可补充", async () => {
  const t = (
    await good("/teams", { request_key: randomUUID(), name: "处理分工" })
  ).id;
  await env.install(t,cookies.owner,"feedback","member");
  await change(
    t,
    `/members/${users.owner}`,
    { role: "member", title: "", grants: { "sample.feedback": "admin" } },
    "owner",
    "PATCH",
  );
  const token = await invite(t, "member@teams.test", { "sample.feedback": "member" });
  await good(`/invitations/${token}/accept`, {}, "member");
  await env.dbs.platform.run(
    "INSERT IGNORE INTO platform_grants(user_id,capability) VALUES(?,'sample.feedback:support')",
    [users.support],
  );
  const local = `/api/feedback/v1/teams/${t}/feedback`;
  const create = await req(
    local,
    {
      type: "issue",
      scope: "other",
      title: "多人处理测试",
      description: "待认领",
      request_key: randomUUID(),
    },
    "member",
  );
  assert.equal(create.status, 201);
  const path = local + "/" + create.body.id;
  const remote = `/api/feedback/v1/support/teams/${t}/feedback/${create.body.id}`;
  const act = (
    endpoint: string,
    action: string,
    who: string,
    revision: number,
    body = "",
  ) =>
    req(
      endpoint + "/messages",
      { action, body, request_key: randomUUID() },
      who,
      "POST",
      { "If-Match": String(revision) },
    );
  assert.equal((await act(path, "claim", "member", 1)).status, 403);
  const attempts = await Promise.all([
    act(path, "claim", "owner", 1),
    act(remote, "claim", "support", 1),
  ]);
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
  let d = (await req(path)).body;
  const loser = d.handler_id === users.owner ? "support" : "owner";
  const loserPath = loser === "support" ? remote : path;
  assert.equal(
    (await act(loserPath, "close", loser, 2, "不能重复办理")).status,
    400,
  );
  assert.equal((await act(loserPath, "start", loser, 2)).status, 403);
  assert.equal((await act(loserPath, "takeover", loser, 2)).status, 400);
  const winner = d.handler_id === users.owner ? "owner" : "support";
  if (winner === "owner")
    await change(
      t,
      `/members/${users.owner}`,
      { role: "member", title: "", grants: { "sample.feedback": "member" } },
      "owner",
      "PATCH",
    );
  else
    await env.dbs.platform.run(
      "DELETE FROM platform_grants WHERE user_id=? AND capability='sample.feedback:support'",
      [users.support],
    );
  assert.equal(
    (await act(loserPath, "takeover", loser, 2, "原处理人已离岗，接手跟进"))
      .status,
    200,
  );
  d = (await req(path, undefined, "member")).body;
  assert.equal(d.handler_id, users[loser]);
  assert.equal(d.messages.at(-1).action, "takeover");
  assert.equal(
    (await act(path, "reply", "member", 3, "继续补充信息")).status,
    200,
  );
  assert.equal(
    (await act(loserPath, "release", loser, 4, "等待重新安排处理人员")).status,
    200,
  );
  assert.equal((await req(path, undefined, "member")).body.handler_id, null);
  await env.dbs.platform.run(
    "INSERT IGNORE INTO platform_grants(user_id,capability) VALUES(?,'sample.feedback:support')",
    [users.support],
  );
  const teamCode = (await good(`/teams/${t}`)).team.code;
  const filtered = await req(
    `/api/feedback/v1/support/feedback?team=${teamCode}&assignment=unassigned`,
    undefined,
    "support",
  );
  assert.equal(filtered.body.total, 1);
  assert.equal(filtered.body.items[0].team_id, t);
  const wrong = await req(
    "/api/feedback/v1/support/feedback?team=T-ZZZZZZZZ",
    undefined,
    "support",
  );
  assert.equal(wrong.body.total, 0);
});

test("创建团队并发重试只生成一个团队，冲突请求拒绝且创建键按个人隔离", async () => {
  const request_key = randomUUID();
  const before = (await good("/teams")).length;
  const responses = await Promise.all(
    Array.from({ length: 4 }, () =>
      p("/teams", { name: "重复提交验收", request_key }),
    ),
  );
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 200, 200, 201]);
  assert.equal(new Set(responses.map((r) => r.body.id)).size, 1);
  assert.equal((await good("/teams")).length, before + 1);
  const team = responses[0].body.id;
  assert.equal(
    (
      await env.dbs.platform.rows(
        "SELECT * FROM audit_log WHERE team_id=? AND action='创建团队'",
        [team],
      )
    ).length,
    1,
  );
  assert.equal(
    (await p("/teams", { name: "不同内容", request_key })).status,
    409,
  );
  assert.equal((await p("/teams", { name: "缺少创建键" })).status, 400);
  const other = await p(
    "/teams",
    { name: "重复提交验收", request_key },
    "outsider",
  );
  assert.equal(other.status, 201);
  assert.notEqual(other.body.id, team);
});
