import { readFile } from "node:fs/promises";
import { marketplaceEnvironment } from "./marketplace-environment.ts";
import { repositoryMarket } from "./marketplace-apps.ts";
import { administrativeDatabase, resourceRead } from "../packages/app-worker/resources.ts";
import { startRuntime, stopRuntime } from "../packages/app-worker/runtime.ts";
let env: Awaited<ReturnType<typeof marketplaceEnvironment>>;
let market: Awaited<ReturnType<typeof repositoryMarket>>;
import bcrypt from "bcryptjs";
import "dotenv/config";
import mysql from "mysql2/promise";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, before } from "node:test";
import { envName } from "../packages/contracts/modules.ts";
import { inTeam } from "../packages/server/team-context.ts";
import { registerFeedbackTests } from "./feedback.integration.ts";
const teamId = "10000000-0000-4000-8000-000000000001";
const teamMembers = (uid: string) => `/teams/${teamId}/members/${uid}`;
const names = [
    "platform",
    "project",
    "library",
    "notices",
    "finance",
    "task-center",
    "seals",
    "feedback",
  ];
const uid = Object.fromEntries(
  ["admin", "alice", "bob", "carol", "publisher", "outsider", "ops"].map(
    (n) => [n, randomUUID()],
  ),
);
const cookies: Record<string, string> = {},
  dbs: Record<string, any> = {},
  servers: Record<string, any> = {},
  apps: Record<string, any> = {};
const password = "OnlyForIntegration2026!";
let base: string,
  projectId: string,
  template: any,
  category: string;
async function listen(resource:any,_port=0) {
  await startRuntime(resource);
  return {address:()=>({port:0}),closeAllConnections:()=>{},close:(callback:()=>void)=>void stopRuntime(resource).then(callback)};
}
async function testFetch(input:string,options:RequestInit={}) {
  const url=new URL(input),match=url.pathname.match(/^\/api\/([^/]+)\/v1\/teams\/([^/]+)(.*)$/);
  if(match && match[1]!=="platform")return market.request(new Headers(options.headers).get("Cookie") || "",match[1],match[2],match[3]+url.search,options);
  return fetch(input,options);
}
async function request(
  module: string,
  path: string,
  body?: any,
  as = "admin",
  method = body === undefined ? "GET" : "POST",
  headers: Record<string, string> = {},
) {
  if (module === "platform" && path === "/bootstrap")
    path = `/teams/${teamId}/bootstrap`;
  if (
    module === "platform" &&
    method === "PATCH" &&
    path.startsWith(`/teams/${teamId}/members/`)
  ) {
    const info = await request("platform", `/teams/${teamId}`, undefined, as);
    headers = { ...headers, "If-Match": String(info.body.team?.revision) };
  }
  if (
    module === "platform" &&
    method === "PATCH" &&
    path.startsWith("/operations/accounts/users/")
  ) {
    const row = await dbs.platform.one(
      "SELECT revision FROM users WHERE id=?",
      [path.split("/").at(-1)],
    );
    headers = { ...headers, "If-Match": String(row.revision) };
    body = { ...body, reason: "业务回归测试账号状态" };
  }
  const r = await testFetch(
    base +
      "/api/" +
      module +
      "/v1" +
      (module === "platform" ? "" : `/teams/${teamId}`) +
      path,
    {
      method,
      headers: {
        ...(cookies[as] ? { Cookie: cookies[as] } : {}),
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
    },
  );
  return {
    status: r.status,
    headers: r.headers,
    body: r.headers.get("content-type")?.includes("application/json")
      ? await r.json()
      : await r.text(),
  };
}
async function financeVersion(path: string) {
  let eid = path.match(/^\/expenses\/([^/?]+)/)?.[1];
  const rid = path.match(/^\/receipts\/([^/?]+)/)?.[1];
  if (!eid && rid)
    eid = (
      await dbs.finance.one("SELECT expense_id FROM receipts WHERE id=?", [rid])
    )?.expense_id;
  const row =
    eid &&
    (await dbs.finance.one(
      "SELECT COALESCE(MAX(sequence),0) AS revision FROM expense_history WHERE expense_id=?",
      [eid],
    ));
  return { "If-Match": String(row?.revision || 0) };
}
async function financeRequest(
  path: string,
  body?: any,
  as = "admin",
  method = body === undefined ? "GET" : "POST",
  headers?: Record<string, string>,
) {
  return request(
    "finance",
    path,
    body,
    as,
    method,
    headers || (method !== "GET" ? await financeVersion(path) : {}),
  );
}
async function ok(
  module: string,
  path: string,
  body?: any,
  as = "admin",
  method?: string,
) {
  const r =
    module === "finance"
      ? await financeRequest(path, body, as, method)
      : await request(module, path, body, as, method);
  assert.ok(
    r.status >= 200 && r.status < 300,
    `${module}${path}: ${r.status} ${JSON.stringify(r.body)}`,
  );
  return r.body;
}
const fileForm = (
  name = "凭证.txt",
  content = "费用与原始凭证",
  fields: Record<string, string> = {},
) => {
  const f = new FormData();
  f.set("file", new Blob([content], { type: "text/plain" }), name);
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const versionInput = (title = "研发任务") => ({
  description: "研发模板",
  notes: "初始版本",
  color: "#2563eb",
  statuses: [
    { name: "执行中", kind: "active", color: "#2563eb" },
    { name: "已验收", kind: "completed", color: "#059669" },
    { name: "已取消", kind: "cancelled", color: "#64748b" },
  ],
  tasks: [{ title, description: "完成核对后提交验收", priority: "medium" }],
});
const taskData = (title = "明确职责的任务") => ({
  title,
  owner_id: uid.alice,
  reviewer_id: uid.carol,
  start_date: "2026-01-01",
  due_date: "2026-12-31",
});
const expenseData = (extra: any = {}) => ({
  title: "试验材料报销",
  description: "采购测试耗材",
  items: [
    {
      category_id: category,
      expense_date: "2026-01-01",
      description: "材料 A",
      amount: "0.10",
    },
    {
      category_id: category,
      expense_date: "2026-01-02",
      description: "材料 B",
      amount: "0.20",
    },
  ],
  ...extra,
});
async function expense(extra: any = {}, as = "alice") {
  return (await ok("finance", "/expenses", expenseData(extra), as))
    .id as string;
}
async function submitExpense(eid: string, as = "alice") {
  await financeAct(eid, "receipts", fileForm(), as);
  await ok("finance", "/expenses/" + eid + "/submit", {}, as);
}
async function approvedExpense() {
  const eid = await expense();
  await submitExpense(eid);
  await ok(
    "finance",
    "/expenses/" + eid + "/review",
    { approve: true },
    "carol",
  );
  return eid;
}
async function grants(as: string, changes: any) {
  const d = await ok("platform", `/teams/${teamId}`);
  const u = d.members.find((u: any) => u.user_id === uid[as]),
    g = Object.fromEntries(
      d.grants
        .filter((g: any) => g.user_id === u.user_id)
        .map((g: any) => [g.module_id, g.role]),
    );
  for (const [k, v] of Object.entries(changes))
    if (v === null) delete g["sample."+k];
    else g["sample."+k] = v;
  return {
    title: u.title,
    role: u.role,
    grants: g,
  };
}
before(async () => {
  env=await marketplaceEnvironment();base=env.base;
  market=await repositoryMarket(env,names.slice(1));dbs.platform=env.db;
  const hash=await bcrypt.hash(password,4);
  for(const [name,id] of Object.entries(uid)){
    await env.db.run("INSERT INTO users(id,name,email,password_hash,email_verified_at,account_type) VALUES(?,?,?,?,NOW(),?)",[id,name,name+"@test.local",hash,name==="ops"?"operator":"user"]);
    if(name==="admin")await env.db.run("INSERT INTO teams(id,code,name,created_by,owner_user_id) VALUES(?,'T-TEST2345','测试团队',?,?)",[teamId,id,id]);
    if(name==="ops")await env.db.run("INSERT INTO platform_grants(user_id,capability) VALUES(?,'account_admin')",[id]);
    else await env.db.run("INSERT INTO team_memberships(id,team_id,user_id,role) VALUES(?,?,?,?)",[randomUUID(),teamId,id,name==="admin"?"admin":"member"]);
    const login=await env.call("","/auth/login",{email:name+"@test.local",password});assert.equal(login.status,200);cookies[name]=login.headers.get("set-cookie")!.split(";")[0];
  }
  for(const n of names.slice(1)){
    const installed=await market.install(teamId,cookies.admin,n);
    const resource=await resourceRead(installed.runtime.id);apps[n]=resource;servers[n]=await listen(resource);
    process.env["OA_"+envName(n)+"_DB_NAME"]=resource.database;
    const raw=await market.database(n,teamId);
    dbs[n]={...raw,adminQuery:async(sql:string)=>{const admin=await administrativeDatabase();try{await admin.query("USE "+mysql.escapeId(resource.database));return await admin.query(sql);}finally{await admin.end();}},objectsDirectory:resource.directory+"/objects",...Object.fromEntries(["rows","one","run","transaction"].map(key=>[key,(...args:any[])=>inTeam({teamId,actorId:"integration-fixture"},()=> (raw as any)[key](...args))]))};
    for(const [name,id] of Object.entries(uid).filter(([name])=>name!=="ops")){
      const role=name==="admin"?"admin":["finance","feedback","seals"].includes(n)&&name==="carol"?"admin":n==="finance"&&name==="bob"?"accountant":n==="seals"&&name==="bob"?"operator":n==="notices"&&name==="publisher"?"publisher":"member";
      await env.db.run("INSERT INTO team_module_grants(team_id,user_id,module_id,installation_id,role) VALUES(?,?,?,?,?) ON DUPLICATE KEY UPDATE role=VALUES(role)",[teamId,id,"sample."+n,installed.id,role]);
    }
  }
  template = await ok("project", "/templates", {
    name: "内部研发",
    ...versionInput(),
  });
  projectId = (
    await ok("project", "/projects", {
      name: "OA 集成验证项目",
      template_version_id: template.id,
      owner_id: uid.alice,
      reviewer_id: uid.carol,
      member_ids: [uid.admin, uid.alice, uid.carol],
      start_date: "2026-01-01",
      due_date: "2026-12-31",
    })
  ).id;
  category = (await ok("finance", "/categories", { name: "材料费" })).id;
});
after(async()=>{if(market)await market.close();if(env)await env.close();});

test("统一入口、会话与应用隔离", async (t) => {
  await t.test("电脑浏览器来源可以登录，旧手机来源不能创建会话", async () => {
    const login = { email: "alice@test.local", password };
    const web = await request(
      "platform",
      "/auth/login",
      login,
      "none",
      "POST",
      {
        Origin: process.env.APP_ORIGIN || "http://localhost:5173",
        "X-OA-Client": "native",
      },
    );
    assert.equal(web.status, 200);
    assert.match(web.headers.get("set-cookie") || "", /SameSite=Lax/i);
    for (const origin of ["capacitor://localhost", "https://localhost"]) {
      const denied = await request(
        "platform",
        "/auth/login",
        login,
        "none",
        "POST",
        {
          Origin: origin,
        },
      );
      assert.equal(denied.status, 403);
      assert.equal(denied.headers.get("set-cookie"), null);
    }
  });
  await t.test("个人资料仅更新姓名和岗位，不要求手机提醒设置", async () => {
    const original = await ok("platform", "/auth/me", undefined, "alice");
    try {
      await ok(
        "platform",
        "/auth/profile",
        { name: "电脑端资料验收" },
        "alice",
        "PATCH",
      );
      const updated = await ok("platform", "/auth/me", undefined, "alice");
      assert.equal(updated.name, "电脑端资料验收");
      assert.equal(updated.title, undefined);
      assert.ok(!("notify_enabled" in updated));
    } finally {
      await ok(
        "platform",
        "/auth/profile",
        { name: original.name },
        "alice",
        "PATCH",
      );
    }
  });
  await t.test("一次登录可以进入全部已授权应用", async () => {
    for (const n of names)
      assert.equal(
        (
          await request(
            n,
            n === "project" ? "/workspace" : "/bootstrap",
            undefined,
            "alice",
          )
        ).status,
        200,
      );
    assert.equal(
      (await ok("platform", "/bootstrap", undefined, "alice")).modules.length,
      names.length + 1,
    );
  });
  await t.test("匿名请求与伪造服务身份被拒绝，网关不暴露内部接口", async () => {
    for (const n of names)
      assert.equal(
        (
          await request(
            n,
            n === "project" ? "/workspace" : "/bootstrap",
            undefined,
            "none",
          )
        ).status,
        401,
      );
    assert.equal(
      (await testFetch(base + "/internal/identity", { method: "POST" })).status,
      404,
    );
    assert.equal(
      (
        await testFetch(process.env.OA_PLATFORM_URL + "/internal/app-runtime/identity", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-OA-Service": "finance",
            "X-OA-Worker-Key": "x".repeat(64),
          },
          body: "{}",
        })
      ).status,
      403,
    );
    assert.equal((await request("project", "/auth/login", {})).status, 404);
  });
  await t.test("普通成员不能管理平台账号或应用类别", async () => {
    assert.equal(
      (
        await request(
          "platform",
          "/operations/accounts/users",
          undefined,
          "alice",
        )
      ).status,
      403,
    );
    assert.equal(
      (await request("finance", "/categories", { name: "禁止创建" }, "alice"))
        .status,
      403,
    );
    assert.equal(
      (
        await request(
          "project",
          "/templates",
          { name: "禁止创建", ...versionInput() },
          "alice",
        )
      ).status,
      403,
    );
  });
  await t.test("应用权限撤销立即生效，不影响其他应用", async () => {
    await ok(
      "platform",
      teamMembers(uid.alice),
      await grants("alice", { library: null }),
      "admin",
      "PATCH",
    );
    assert.equal(
      (await request("library", "/bootstrap", undefined, "alice")).status,
      403,
    );
    assert.equal(
      (await request("finance", "/bootstrap", undefined, "alice")).status,
      200,
    );
    assert.equal(
      (await ok("platform", "/bootstrap", undefined, "alice")).modules.length,
      names.length,
    );
    await ok(
      "platform",
      teamMembers(uid.alice),
      await grants("alice", { library: "member" }),
      "admin",
      "PATCH",
    );
  });
  await t.test(
    "团队与业务管理员角色独立，可以显式撤销应用管理员角色",
    async () => {
      await ok(
        "platform",
        teamMembers(uid.outsider),
        await grants("outsider", { finance: "admin" }),
        "admin",
        "PATCH",
      );
      assert.equal(
        (
          await request(
            "platform",
            "/operations/accounts/users",
            undefined,
            "outsider",
          )
        ).status,
        403,
      );
      await ok(
        "platform",
        teamMembers(uid.outsider),
        await grants("outsider", { finance: "member" }),
        "admin",
        "PATCH",
      );
      await ok(
        "platform",
        teamMembers(uid.admin),
        await grants("admin", { project: "member" }),
        "admin",
        "PATCH",
      );
      await ok(
        "platform",
        teamMembers(uid.admin),
        await grants("admin", { project: "admin" }),
        "admin",
        "PATCH",
      );
      const invalid = await grants("alice", {});
      invalid.grants["sample.finance"] = "publisher";
      assert.equal(
        (
          await request(
            "platform",
            teamMembers(uid.alice),
            invalid,
            "admin",
            "PATCH",
          )
        ).status,
        409,
      );
    },
  );
  await t.test("账号停用使已有会话全应用失效", async () => {
    await grants("outsider", {});
    await ok(
      "platform",
      "/operations/accounts/users/" + uid.outsider,
      { active: false, capabilities: [] },
      "ops",
      "PATCH",
    );
    for (const n of names)
      assert.equal(
        (
          await request(
            n,
            n === "project" ? "/workspace" : "/bootstrap",
            undefined,
            "outsider",
          )
        ).status,
        401,
      );
    await ok(
      "platform",
      "/operations/accounts/users/" + uid.outsider,
      { active: true, capabilities: [] },
      "ops",
      "PATCH",
    );
    const r = await request(
      "platform",
      "/auth/login",
      { email: "outsider@test.local", password },
      "none",
    );
    cookies.outsider = r.headers.get("set-cookie")!.split(";")[0];
  });
  await t.test("六个数据库账户不能读取其他应用数据库", async () => {
    for (const n of names)
      for (const other of names.filter((x) => x !== n))
        await assert.rejects(
          dbs[n].pool.query(
            "SELECT 1 FROM " +
              mysql.escapeId(
                process.env["OA_" + envName(other) + "_DB_NAME"]!,
              ) +
              "." +
              (other === "platform"
                ? "users"
                : other === "project"
                  ? "projects"
                  : other === "library"
                    ? "folders"
                    : other === "notices"
                      ? "notices"
                      : other === "finance"
                        ? "expenses"
                        : "tasks"),
          ),
          /denied/i,
        );
    for (const n of names.slice(1))
      assert.equal(
        (await dbs[n].pool.query("SHOW TABLES LIKE 'users'"))[0].length,
        0,
      );
  });
  await t.test("跨站写请求被拒绝", async () => {
    assert.equal(
      (
        await request("finance", "/expenses", expenseData(), "alice", "POST", {
          Origin: "https://untrusted.example",
        })
      ).status,
      403,
    );
  });
  await t.test("通知服务停机时平台、项目、资料和财务仍可使用", async () => {
    const port = (servers.notices.address() as any).port;
    servers.notices.closeAllConnections();
    await new Promise<void>((r) => servers.notices.close(() => r()));
    assert.equal((await request("notices", "/bootstrap")).status, 503);
    for (const n of ["platform", "project", "library", "finance"])
      assert.equal(
        (await request(n, n === "project" ? "/workspace" : "/bootstrap"))
          .status,
        200,
      );
    servers.notices = await listen(apps.notices, port);
    assert.equal((await request("notices", "/bootstrap")).status, 200);
  });
});

test("项目应用回归：模板、任务、资料与聊天", async (t) => {
  await t.test(
    "创建新模板版本不改变已有项目，数据库禁止修改旧版本",
    async () => {
      const v2 = await ok(
        "project",
        "/templates/" + template.template_id + "/versions",
        versionInput("新版预置任务"),
      );
      assert.equal(v2.version_number, 2);
      assert.equal(
        (
          await dbs.project.one(
            "SELECT template_version_id FROM projects WHERE id=?",
            [projectId],
          )
        ).template_version_id,
        template.id,
      );
      await assert.rejects(
        dbs.project.run(
          "UPDATE template_versions SET description=? WHERE id=?",
          ["非法修改", template.id],
        ),
        /immutable/,
      );
      assert.equal(
        (
          await request(
            "project",
            "/templates/" + template.template_id,
            { name: "改旧版" },
            "admin",
            "PATCH",
          )
        ).status,
        404,
      );
    },
  );
  for (const missing of ["owner_id", "reviewer_id", "start_date", "due_date"])
    await t.test("创建任务必须包含 " + missing, async () => {
      const data: any = taskData();
      delete data[missing];
      assert.equal(
        (await request("project", "/projects/" + projectId + "/tasks", data))
          .status,
        400,
      );
    });
  await t.test("拒绝同人验收、非项目成员、日期倒置与旧阶段字段", async () => {
    for (const extra of [
      { reviewer_id: uid.alice },
      { owner_id: uid.outsider },
      { due_date: "2025-01-01" },
      { stage_id: randomUUID() },
    ])
      assert.equal(
        (
          await request("project", "/projects/" + projectId + "/tasks", {
            ...taskData(),
            ...extra,
          })
        ).status,
        400,
      );
  });
  await t.test("检查清单完成后才可提交，指定验收人才能完成任务", async () => {
    const task = await ok(
      "project",
      "/projects/" + projectId + "/tasks",
      taskData(),
    );
    await ok("project", "/tasks/" + task.id + "/checklist", {
      title: "核对资料",
    });
    const c = (await ok("project", "/workspace")).checklist.find(
      (c: any) => c.task_id === task.id,
    );
    assert.equal(
      (
        await request(
          "project",
          "/tasks/" + task.id + "/status",
          { status: "done" },
          "alice",
        )
      ).status,
      400,
    );
    await ok(
      "project",
      "/tasks/" + task.id + "/status",
      { status: "doing" },
      "alice",
    );
    assert.equal(
      (
        await request(
          "project",
          "/tasks/" + task.id + "/status",
          { status: "review" },
          "alice",
        )
      ).status,
      400,
    );
    await ok("project", "/checklist/" + c.id, { done: true }, "alice", "PATCH");
    await ok(
      "project",
      "/tasks/" + task.id + "/status",
      { status: "review" },
      "alice",
    );
    assert.equal(
      (
        await request(
          "project",
          "/tasks/" + task.id + "/status",
          { status: "done" },
          "admin",
        )
      ).status,
      403,
    );
    await ok(
      "project",
      "/tasks/" + task.id + "/status",
      { status: "done" },
      "carol",
    );
    assert.equal(
      (
        await request(
          "project",
          "/tasks/" + task.id,
          { ...taskData(), title: "修改已验收" },
          "alice",
          "PATCH",
        )
      ).status,
      409,
    );
  });
  await t.test("任务调整日期必须提供原因，应用撤权者不能再被指派", async () => {
    const task = await ok(
      "project",
      "/projects/" + projectId + "/tasks",
      taskData("日期变更"),
    );
    assert.equal(
      (
        await request(
          "project",
          "/tasks/" + task.id,
          { ...taskData(), due_date: "2026-12-30" },
          "alice",
          "PATCH",
        )
      ).status,
      400,
    );
    await ok(
      "project",
      "/tasks/" + task.id,
      { ...taskData(), due_date: "2026-12-30", reason: "调整测试计划" },
      "alice",
      "PATCH",
    );
    await ok(
      "platform",
      teamMembers(uid.carol),
      await grants("carol", { project: null }),
      "admin",
      "PATCH",
    );
    assert.equal(
      (
        await request(
          "project",
          "/projects/" + projectId + "/tasks",
          taskData(),
        )
      ).status,
      400,
    );
    await ok(
      "platform",
      teamMembers(uid.carol),
      await grants("carol", { project: "member" }),
      "admin",
      "PATCH",
    );
  });
  await t.test("项目内文件版本、受限目录与聊天附件权限", async () => {
    const f = await ok("project", "/projects/" + projectId + "/folders", {
      name: "受限设计",
      restricted: true,
      user_ids: [uid.carol],
    });
    const file = await ok(
      "project",
      "/projects/" + projectId + "/files",
      fileForm("设计.txt", "版本一", { folder_id: f.id }),
    );
    await ok(
      "project",
      "/projects/" + projectId + "/files",
      fileForm("设计.txt", "版本二", { folder_id: f.id, file_id: file.id }),
    );
    assert.equal(
      (await ok("project", "/workspace")).versions.filter(
        (v: any) => v.file_id === file.id,
      ).length,
      2,
    );
    const msg = {
      id: randomUUID(),
      body: "请审核设计文件",
      attachment_id: file.id,
    };
    await ok("project", "/projects/" + projectId + "/chat", msg);
    await ok("project", "/projects/" + projectId + "/chat", msg);
    assert.equal(
      (await ok("project", "/projects/" + projectId + "/chat")).messages.length,
      1,
    );
    assert.equal(
      (
        await request(
          "project",
          "/files/" + file.id + "/content",
          undefined,
          "outsider",
        )
      ).status,
      403,
    );
    assert.equal(
      (await request("library", "/files/" + file.id + "/content")).status,
      404,
    );
    assert.equal(
      (await request("project", "/library/files", fileForm())).status,
      404,
    );
  });
  await t.test("项目资料不能使用公共目录或其他项目任务", async () => {
    const f = await ok("project", "/projects/" + projectId + "/folders", {
      name: "公开项目资料",
    });
    assert.equal(
      (
        await request(
          "project",
          "/folders/" + f.id,
          {
            name: "公开项目资料",
            write_ids: [uid.alice],
          },
          "admin",
          "PATCH",
        )
      ).status,
      400,
    );
    await ok(
      "project",
      "/folders/" + f.id,
      {
        name: "项目资料",
        restricted: false,
        user_ids: [],
      },
      "admin",
      "PATCH",
    );
    assert.equal(
      (
        await request(
          "project",
          "/projects/" + projectId + "/files",
          fileForm("错关联.txt", "text", {
            folder_id: f.id,
            task_id: randomUUID(),
          }),
        )
      ).status,
      400,
    );
  });
});

test("独立资料中心：目录授权、版本、回收站", async (t) => {
  const pub = await ok("library", "/folders", {
      name: "公司制度",
      restricted: false,
      write_ids: [uid.alice],
    }),
    secret = await ok("library", "/folders", {
      name: "受限资料",
      restricted: true,
      user_ids: [uid.carol],
      write_ids: [uid.alice],
    });
  let fid: string;
  await t.test("所有成员可读公共目录，只有授权维护者可写", async () => {
    assert.equal(
      (
        await request(
          "library",
          "/files",
          fileForm("不能写.txt", "x", { folder_id: pub.id }),
          "bob",
        )
      ).status,
      403,
    );
    const file = await ok(
      "library",
      "/files",
      fileForm("制度.txt", "第一版", { folder_id: pub.id }),
      "alice",
    );
    fid = file.id;
    assert.equal(
      (await request("library", "/files/" + fid + "/content", undefined, "bob"))
        .body,
      "第一版",
    );
    assert.equal(
      (
        await request(
          "library",
          "/folders",
          { name: "禁止", restricted: false },
          "alice",
        )
      ).status,
      403,
    );
  });
  await t.test(
    "受限目录及文件不会出现在无权成员列表，直链不能越权",
    async () => {
      const file = await ok(
        "library",
        "/files",
        fileForm("权限文档.txt", "秘密", { folder_id: secret.id }),
        "alice",
      );
      assert.equal(
        (
          await request(
            "library",
            "/files/" + file.id + "/content",
            undefined,
            "bob",
          )
        ).status,
        403,
      );
      const b = await ok("library", "/bootstrap", undefined, "bob");
      assert.ok(!b.folders.some((f: any) => f.id === secret.id));
      assert.ok(!b.files.some((f: any) => f.id === file.id));
      assert.equal(
        (
          await request(
            "library",
            "/files/" + file.id + "/content",
            undefined,
            "carol",
          )
        ).status,
        200,
      );
      assert.equal(
        (
          await request(
            "library",
            "/files/" + file.id + "/trash",
            { restore: false },
            "carol",
          )
        ).status,
        403,
      );
    },
  );
  await t.test("重复名称受控，并发版本写入序号唯一且原始内容保留", async () => {
    assert.equal(
      (
        await request(
          "library",
          "/files",
          fileForm("制度.txt", "重复", { folder_id: pub.id }),
          "alice",
        )
      ).status,
      409,
    );
    const versions = await Promise.all([
      ok(
        "library",
        "/files",
        fileForm("制度.txt", "第二版", { folder_id: pub.id, file_id: fid }),
        "alice",
      ),
      ok(
        "library",
        "/files",
        fileForm("制度.txt", "第三版", { folder_id: pub.id, file_id: fid }),
        "alice",
      ),
    ]);
    assert.notEqual(versions[0].version_id, versions[1].version_id);
    const all = await ok("library", `/files/${fid}/versions`);
    assert.deepEqual(
      all.map((v: any) => v.version),
      [3, 2, 1],
    );
    assert.equal(
      (
        await request(
          "library",
          "/files/" + fid + "/content?version=" + all[2].id,
        )
      ).body,
      "第一版",
    );
    assert.equal(
      (
        await request(
          "library",
          "/files",
          fileForm("制度.pdf", "pdf", { folder_id: pub.id, file_id: fid }),
          "alice",
        )
      ).status,
      400,
    );
  });
  await t.test("跨目录移动需要两侧维护权限，重命名不能修改格式", async () => {
    const other = await ok("library", "/folders", {
      name: "只读目录",
      restricted: false,
    });
    assert.equal(
      (
        await request(
          "library",
          "/files/" + fid,
          { name: "制度.txt", folder_id: other.id },
          "alice",
          "PATCH",
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await request(
          "library",
          "/files/" + fid,
          { name: "制度.exe", folder_id: pub.id },
          "alice",
          "PATCH",
        )
      ).status,
      400,
    );
    await ok(
      "library",
      "/files/" + fid,
      {
        name: "报销制度.txt",
        folder_id: secret.id,
        tags: "制度",
        official: true,
      },
      "alice",
      "PATCH",
    );
    assert.equal(
      (await request("library", "/files/" + fid + "/content", undefined, "bob"))
        .status,
      403,
    );
  });
  await t.test(
    "回收文件不可下载，只有维护者可见，恢复保留所有版本",
    async () => {
      await ok(
        "library",
        "/files/" + fid + "/trash",
        { restore: false },
        "alice",
      );
      assert.equal(
        (
          await request(
            "library",
            "/files/" + fid + "/content",
            undefined,
            "alice",
          )
        ).status,
        404,
      );
      assert.ok(
        !(await ok("library", "/bootstrap", undefined, "carol")).files.some(
          (f: any) => f.id === fid,
        ),
      );
      await ok(
        "library",
        "/files/" + fid + "/trash",
        { restore: true },
        "alice",
      );
      assert.equal(
        (await ok("library", `/files/${fid}/versions`, undefined, "alice"))
          .length,
        3,
      );
    },
  );
  await t.test("目录权限撤销立即保护历史版本和下载", async () => {
    await ok(
      "library",
      "/folders/" + secret.id,
      { name: "受限资料", restricted: true, write_ids: [uid.alice] },
      "admin",
      "PATCH",
    );
    assert.equal(
      (
        await request(
          "library",
          "/files/" + fid + "/content",
          undefined,
          "carol",
        )
      ).status,
      403,
    );
  });
});

test("通知公告：发布、阅读范围与版本已读记录", async (t) => {
  const data = {
    title: "试验室通知",
    body: "周五完成试验设备盘点。",
    audience: "selected",
    user_ids: [uid.alice],
    pinned: true,
  };
  let notice: any, attachment: any;
  await t.test("普通读者不能发布，发布者草稿仅本人及管理员可见", async () => {
    assert.equal(
      (await request("notices", "/notices", data, "alice")).status,
      403,
    );
    notice = await ok("notices", "/notices", data, "publisher");
    assert.equal(
      (await request("notices", "/notices/" + notice.id, undefined, "alice"))
        .status,
      404,
    );
    assert.ok(
      !(await ok("notices", "/bootstrap", undefined, "alice")).notices.some(
        (n: any) => n.id === notice.id,
      ),
    );
    attachment = await ok(
      "notices",
      "/notices/" + notice.id + "/attachments",
      fileForm("通知附件.txt", "附件内容"),
      "publisher",
    );
  });
  await t.test("发布后只有指定阅读人可访问正文与附件", async () => {
    await ok("notices", "/notices/" + notice.id + "/publish", {}, "publisher");
    assert.equal(
      (await request("notices", "/notices/" + notice.id, undefined, "alice"))
        .status,
      200,
    );
    assert.equal(
      (await request("notices", "/notices/" + notice.id, undefined, "bob"))
        .status,
      404,
    );
    assert.equal(
      (
        await request(
          "notices",
          "/attachments/" + attachment.id + "/content",
          undefined,
          "bob",
        )
      ).status,
      404,
    );
    assert.equal(
      (
        await request(
          "notices",
          "/attachments/" + attachment.id + "/content",
          undefined,
          "alice",
        )
      ).body,
      "附件内容",
    );
    assert.equal(
      (
        await request(
          "notices",
          "/notices/" + notice.id,
          data,
          "publisher",
          "PATCH",
        )
      ).status,
      409,
    );
  });
  await t.test("重复阅读只记一次，读者不能看他人阅读明细", async () => {
    await Promise.all([
      ok(
        "notices",
        "/notices/" + notice.id + "/read",
        { revision: 1 },
        "alice",
      ),
      ok(
        "notices",
        "/notices/" + notice.id + "/read",
        { revision: 1 },
        "alice",
      ),
    ]);
    assert.equal(
      (await ok("notices", "/notices/" + notice.id, undefined, "publisher"))
        .readers.length,
      1,
    );
    assert.equal(
      (await ok("notices", "/notices/" + notice.id, undefined, "alice")).readers
        .length,
      0,
    );
  });
  await t.test("撤回后正文和附件均不可读，重新发布重置已读", async () => {
    await ok("notices", "/notices/" + notice.id + "/withdraw", {}, "publisher");
    assert.equal(
      (
        await request(
          "notices",
          "/attachments/" + attachment.id + "/content",
          undefined,
          "alice",
        )
      ).status,
      404,
    );
    await ok(
      "notices",
      "/notices/" + notice.id,
      { ...data, body: "变更后的安排" },
      "publisher",
      "PATCH",
    );
    await ok("notices", "/notices/" + notice.id + "/publish", {}, "publisher");
    const n = await ok("notices", "/notices/" + notice.id, undefined, "alice");
    assert.equal(n.revision, 2);
    assert.ok(!n.read_at);
    assert.equal(
      (
        await request(
          "notices",
          "/notices/" + notice.id + "/read",
          { revision: 1 },
          "alice",
        )
      ).status,
      409,
    );
    assert.equal(
      (
        await dbs.notices.rows("SELECT * FROM publications WHERE notice_id=?", [
          notice.id,
        ])
      ).length,
      2,
    );
  });
  await t.test("不能用空阅读范围或无应用权限成员发布", async () => {
    assert.equal(
      (
        await request(
          "notices",
          "/notices",
          { ...data, user_ids: [] },
          "publisher",
        )
      ).status,
      400,
    );
    await ok(
      "platform",
      teamMembers(uid.outsider),
      await grants("outsider", { notices: null }),
      "admin",
      "PATCH",
    );
    assert.equal(
      (
        await request(
          "notices",
          "/notices",
          { ...data, user_ids: [uid.outsider] },
          "publisher",
        )
      ).status,
      400,
    );
    await ok(
      "platform",
      teamMembers(uid.outsider),
      await grants("outsider", { notices: "member" }),
      "admin",
      "PATCH",
    );
  });
});

const payment = {
  posting_date: "2026-01-10",
  payment_date: "2026-01-10",
  payment_reference: "集成测试付款流水",
};
const financeDetail = (id: string, as = "alice") =>
  ok("finance", "/expenses/" + id, undefined, as);
const financeAct = async (
  id: string,
  action: string,
  body: any,
  as = "alice",
) => {
  if (action !== "receipts")
    return ok("finance", "/expenses/" + id + "/" + action, body, as);
  const detail = await financeDetail(id, as);
  let first: any;
  for (const item of detail.items) {
    const result = await ok(
      "finance",
      `/expenses/${id}/items/${item.id}/receipts`,
      body,
      as,
    );
    first ||= result;
  }
  return first;
};
const receiptPath = async (id: string) =>
  `/expenses/${id}/items/${(await financeDetail(id)).items[0].id}/receipts`;
const editExpenseData = async (id: string, extra: any = {}) => {
  const current = await financeDetail(id);
  const result = expenseData(extra);
  result.items = result.items.map((item: any, index: number) => ({
    ...item,
    id: current.items[index]?.id,
  }));
  return result;
};
test("智慧财务六状态：可见范围、职责分离与完整流程", async (t) => {
  await t.test(
    "处理记录只展示状态变化，日常操作仍更新版本并保护并发",
    async () => {
      const eid = await expense();
      const expected: string[] = [];
      const checkHistory = async () => {
        const detail = await financeDetail(eid);
        assert.deepEqual(
          detail.history.map((entry: any) => entry.action),
          expected,
        );
        return detail;
      };
      const transition = async (
        action: string,
        body: any,
        label: string,
        as = "alice",
      ) => {
        await financeAct(eid, action, body, as);
        expected.push(label);
        return checkHistory();
      };
      const created = await checkHistory();
      await ok(
        "finance",
        `/expenses/${eid}`,
        await editExpenseData(eid, { title: "仅记录状态流转" }),
        "alice",
        "PATCH",
      );
      assert.ok((await checkHistory()).revision > created.revision);
      await financeAct(eid, "receipts", fileForm());
      const beforeUpload = await checkHistory();
      const extra = await ok(
        "finance",
        await receiptPath(eid),
        fileForm("附加凭证.txt"),
        "alice",
      );
      assert.ok((await checkHistory()).revision > beforeUpload.revision);
      assert.equal(
        (
          await financeRequest(`/expenses/${eid}/submit`, {}, "alice", "POST", {
            "If-Match": String(beforeUpload.revision),
          })
        ).status,
        409,
      );
      await ok("finance", `/receipts/${extra.id}`, {}, "alice", "DELETE");
      await checkHistory();
      await transition("submit", {}, "提交审核");
      let detail = await transition(
        "review",
        { approve: false, note: "请调整申请" },
        "退回修改",
        "carol",
      );
      assert.equal(detail.history.at(-1).note, "请调整申请");
      assert.equal(detail.history.at(-1).actor_id, uid.carol);
      assert.ok(detail.history.at(-1).created_at);
      await transition("submit", {}, "提交审核");
      await transition("review", { approve: true }, "审核通过", "admin");
      await transition(
        "return",
        { mode: "draft", reason: "重新核对金额" },
        "财务退回草稿（需重新审核）",
        "bob",
      );
      await transition("submit", {}, "提交审核");
      await transition("review", { approve: true }, "审核通过", "carol");
      await transition(
        "return",
        { mode: "supplement", reason: "补充行程" },
        "财务退回补充材料（无需重审）",
        "bob",
      );
      await financeAct(eid, "receipts", fileForm("补充行程.txt"));
      await checkHistory();
      await transition(
        "supplement",
        { note: "行程已补充" },
        "提交补充材料，交财务办理",
      );
      await transition("post", payment, "完成报销并记账", "bob");
      detail = await transition("confirm", {}, "申请人确认到账，单据归档");
      assert.equal(detail.status, "archived");
      const audit = await dbs.finance.rows(
        "SELECT action FROM expense_history WHERE expense_id=? ORDER BY sequence",
        [eid],
      );
      for (const action of [
        "创建报销单",
        "修改报销单",
        "上传凭证",
        "移除凭证",
        "上传补充材料",
      ])
        assert.ok(audit.some((entry: any) => entry.action === action));
    },
  );
  await t.test("金额按分计算，拒绝指定审核人、非法日期与负数", async () => {
    const eid = await expense();
    assert.equal((await financeDetail(eid)).total, "0.30");
    for (const extra of [
      { reviewer_id: uid.alice },
      { reviewer_id: uid.bob },
      { items: [{ ...expenseData().items[0], amount: "-1" }] },
      { items: [{ ...expenseData().items[0], expense_date: "2026-02-30" }] },
      { items: [{ ...expenseData().items[0], expense_date: "2999-01-01" }] },
    ]) {
      assert.equal(
        (await financeRequest("/expenses", expenseData(extra), "alice")).status,
        400,
      );
    }
  });
  await t.test("逐一验证六个状态的列表、详情和附件可见矩阵", async () => {
    const eid = await expense(),
      r = await financeAct(eid, "receipts", fileForm());
    const check = async (status: string) => {
      assert.equal((await financeDetail(eid)).status, status);
      for (const as of ["alice", "carol", "admin", "bob", "publisher"]) {
        const visible =
          as === "alice" ||
          (["carol", "admin"].includes(as) && status !== "draft") ||
          (as === "bob" && !["draft", "submitted"].includes(status));
        assert.equal(
          (await ok("finance", "/expenses?size=100", undefined, as)).items.some(
            (e: any) => e.id === eid,
          ),
          visible,
          `${as} ${status} list`,
        );
        assert.equal(
          (await financeRequest("/expenses/" + eid, undefined, as)).status,
          visible ? 200 : 403,
          `${as} ${status} detail`,
        );
        assert.equal(
          (
            await financeRequest(
              "/receipts/" + r.id + "/content",
              undefined,
              as,
            )
          ).status,
          visible ? 200 : 403,
          `${as} ${status} receipt`,
        );
      }
    };
    await check("draft");
    await financeAct(eid, "submit", {});
    await check("submitted");
    await financeAct(eid, "review", { approve: true }, "carol");
    await check("approved");
    await financeAct(
      eid,
      "return",
      { mode: "supplement", reason: "补充用途说明" },
      "bob",
    );
    await check("supplement");
    await financeAct(eid, "supplement", { note: "已补充用途" });
    await check("approved");
    await financeAct(eid, "post", payment, "bob");
    await check("posted");
    await financeAct(eid, "confirm", {});
    await check("archived");
  });
  await t.test("未上传凭证不能提交，提交后原申请和附件冻结", async () => {
    const eid = await expense();
    assert.equal(
      (await financeRequest(`/expenses/${eid}/submit`, {}, "alice")).status,
      400,
    );
    const r = await financeAct(eid, "receipts", fileForm());
    await financeAct(eid, "submit", {});
    for (const [path, body, method] of [
      [`/expenses/${eid}`, expenseData(), "PATCH"],
      [await receiptPath(eid), fileForm(), "POST"],
      [`/receipts/${r.id}`, {}, "DELETE"],
    ] as const) {
      assert.equal(
        (await financeRequest(path, body, "alice", method)).status,
        409,
      );
    }
  });
  await t.test("所有审核人均可处理待审核单据，记录实际处理人", async () => {
    const eid = await expense();
    await submitExpense(eid);
    assert.equal(
      (
        await financeRequest(
          `/expenses/${eid}/review`,
          { approve: false, note: "" },
          "carol",
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await financeRequest(
          `/expenses/${eid}/return`,
          { mode: "supplement", reason: "不能由审核人补材料" },
          "carol",
        )
      ).status,
      403,
    );
    await financeAct(
      eid,
      "review",
      { approve: false, note: "请调整明细" },
      "admin",
    );
    assert.equal((await financeDetail(eid)).reviewed_by, uid.admin);
    assert.equal((await financeDetail(eid)).status, "draft");
    assert.equal(
      (await financeRequest(`/expenses/${eid}`, undefined, "carol")).status,
      403,
    );
    await ok(
      "finance",
      `/expenses/${eid}`,
      await editExpenseData(eid, { title: "修改后重审" }),
      "alice",
      "PATCH",
    );
    await financeAct(eid, "submit", {});
    await financeAct(eid, "review", { approve: true }, "carol");
  });
  await t.test("财务退回草稿后必须重新审核，原审核快照与凭证保留", async () => {
    const eid = await approvedExpense(),
      before = await financeDetail(eid);
    await financeAct(
      eid,
      "return",
      { mode: "draft", reason: "金额需要调整" },
      "bob",
    );
    assert.equal((await financeDetail(eid)).reviewed_at, null);
    for (const as of ["bob", "carol", "admin"])
      assert.equal(
        (await financeRequest(`/expenses/${eid}`, undefined, as)).status,
        403,
      );
    await ok(
      "finance",
      `/expenses/${eid}`,
      await editExpenseData(eid, {
        items: [
          { ...expenseData().items[0], amount: "1.00" },
          expenseData().items[1],
        ],
      }),
      "alice",
      "PATCH",
    );
    await financeAct(eid, "submit", {});
    assert.equal(
      (await financeRequest(`/expenses/${eid}/post`, payment, "bob")).status,
      403,
    );
    await financeAct(eid, "review", { approve: true }, "carol");
    await financeAct(eid, "post", payment, "bob");
    assert.equal((await financeDetail(eid)).total, "1.20");
    assert.equal(
      (await financeDetail(eid)).receipts.length,
      before.receipts.length,
    );
    const snapshots = await dbs.finance.rows(
      "SELECT snapshot FROM expense_history WHERE expense_id=? AND action='提交审核' ORDER BY sequence",
      [eid],
    );
    assert.equal(snapshots.length, 2);
    assert.equal(snapshots[0].snapshot.total, "0.30");
  });
  await t.test("只补材料禁止修改原金额与凭证，补充后直接交财务", async () => {
    const eid = await approvedExpense(),
      before = await financeDetail(eid);
    await financeAct(
      eid,
      "return",
      { mode: "supplement", reason: "请补充行程" },
      "bob",
    );
    assert.equal(
      (await financeRequest(`/expenses/${eid}/supplement`, {}, "alice")).status,
      400,
    );
    assert.equal(
      (
        await financeRequest(
          `/expenses/${eid}`,
          expenseData(),
          "alice",
          "PATCH",
        )
      ).status,
      409,
    );
    assert.equal(
      (
        await financeRequest(
          `/receipts/${before.receipts[0].id}`,
          {},
          "alice",
          "DELETE",
        )
      ).status,
      409,
    );
    assert.equal(
      (
        await financeRequest(
          `/expenses/${eid}/supplement`,
          { note: "说明", items: [] },
          "alice",
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await financeRequest(
          `/expenses/${eid}/supplement`,
          { note: "冒充申请人" },
          "bob",
        )
      ).status,
      403,
    );
    const addition = await financeAct(
      eid,
      "receipts",
      fileForm("补充材料.txt", "补充行程"),
    );
    await financeAct(eid, "supplement", { note: "行程已附" });
    const after = await financeDetail(eid);
    assert.equal(after.status, "approved");
    assert.equal(after.total, before.total);
    assert.deepEqual(after.items, before.items);
    assert.equal(after.reviewed_at, before.reviewed_at);
    assert.ok(
      after.receipts.some(
        (r: any) => r.id === addition.id && r.kind === "supplement",
      ),
    );
    assert.equal(
      after.history.filter((h: any) => h.action === "审核通过").length,
      1,
    );
    await financeAct(eid, "post", payment, "bob");
  });
  await t.test(
    "多轮补材料不能重复使用旧材料空提交，可改退草稿重新审核",
    async () => {
      const eid = await approvedExpense();
      await financeAct(
        eid,
        "return",
        { mode: "supplement", reason: "第一轮" },
        "bob",
      );
      await financeAct(eid, "receipts", fileForm("第一轮.txt"));
      await financeAct(eid, "supplement", {});
      await financeAct(
        eid,
        "return",
        { mode: "supplement", reason: "第二轮" },
        "bob",
      );
      assert.equal(
        (await financeRequest(`/expenses/${eid}/supplement`, {}, "alice"))
          .status,
        400,
      );
      await financeAct(
        eid,
        "return",
        { mode: "draft", reason: "发现原金额有误，改为重审" },
        "bob",
      );
      assert.equal((await financeDetail(eid)).status, "draft");
      assert.equal((await financeDetail(eid)).reviewed_at, null);
    },
  );
  await t.test(
    "仅财务可记账，审核管理不得记账，财务可办理本人单据",
    async () => {
      const eid = await approvedExpense();
      for (const as of ["admin", "carol", "alice", "publisher"])
        assert.equal(
          (await financeRequest(`/expenses/${eid}/post`, payment, as)).status,
          403,
        );
      for (const as of ["bob", "carol", "admin"])
        assert.equal(
          (await financeRequest("/expenses", expenseData(), as)).status,
          201,
        );
      const own = await approvedExpense();
      await dbs.finance.run("UPDATE expenses SET applicant_id=? WHERE id=?", [
        uid.bob,
        own,
      ]);
      assert.equal(
        (await financeRequest(`/expenses/${own}/post`, payment, "bob")).status,
        200,
      );
      const posted = await financeDetail(own, "bob");
      assert.equal(posted.status, "posted");
      assert.equal(posted.ledger.length, 1);
      assert.equal(
        (await financeRequest(`/expenses/${own}/confirm`, {}, "alice")).status,
        403,
      );
      assert.equal(
        (await financeRequest(`/expenses/${own}/confirm`, {}, "bob")).status,
        200,
      );
      assert.equal((await financeDetail(own, "bob")).status, "archived");
      const returned = await approvedExpense();
      await dbs.finance.run("UPDATE expenses SET applicant_id=? WHERE id=?", [
        uid.bob,
        returned,
      ]);
      assert.equal(
        (
          await financeRequest(
            `/expenses/${returned}/return`,
            { mode: "draft", reason: "本人检查后修改金额" },
            "bob",
          )
        ).status,
        200,
      );
      assert.equal((await financeDetail(returned, "bob")).status, "draft");
      assert.equal(
        (
          await financeRequest(
            `/expenses/${eid}/post`,
            { ...payment, payment_reference: "" },
            "bob",
          )
        ).status,
        400,
      );
      assert.equal(
        (
          await financeRequest(
            `/expenses/${eid}/post`,
            { ...payment, payment_date: "2999-01-01" },
            "bob",
          )
        ).status,
        400,
      );
    },
  );
  await t.test("记账后等待本人确认归档，未到账不提供线上反馈路径", async () => {
    const eid = await approvedExpense();
    await financeAct(eid, "post", payment, "bob");
    let e = await financeDetail(eid);
    assert.equal(e.status, "posted");
    assert.equal(e.confirmed_at, null);
    assert.equal(e.ledger.length, 1);
    for (const as of ["admin", "bob", "carol", "publisher"])
      assert.equal(
        (await financeRequest(`/expenses/${eid}/confirm`, {}, as)).status,
        403,
      );
    const before = await financeVersion(`/expenses/${eid}`);
    assert.equal(
      (
        await financeRequest(
          `/expenses/${eid}/report-payment`,
          {
            note: "未到账",
          },
          "alice",
        )
      ).status,
      404,
    );
    assert.deepEqual(await financeVersion(`/expenses/${eid}`), before);
    for (const as of ["alice", "carol", "bob"]) {
      const detail = await financeDetail(eid, as);
      assert.equal(detail.status, "posted");
      assert.equal(Object.hasOwn(detail, "payment_feedback"), false);
      assert.equal(detail.confirmed_at, null);
      assert.equal(detail.history.at(-1).action, "完成报销并记账");
    }
    assert.equal(
      (
        await financeRequest(
          `/expenses/${eid}/return`,
          { mode: "draft", reason: "已记账不能退回" },
          "bob",
        )
      ).status,
      409,
    );
    await financeAct(eid, "confirm", {});
    e = await financeDetail(eid);
    assert.equal(e.status, "archived");
    assert.ok(e.confirmed_at);
    assert.equal(e.ledger.length, 1);
    assert.equal(e.history.at(-1).action, "申请人确认到账，单据归档");
    assert.equal(
      (
        await financeRequest(
          `/expenses/${eid}`,
          expenseData(),
          "alice",
          "PATCH",
        )
      ).status,
      409,
    );
    assert.equal(
      (await financeRequest(await receiptPath(eid), fileForm(), "alice"))
        .status,
      409,
    );
    assert.equal(
      (await financeRequest(`/expenses/${eid}/confirm`, {}, "alice")).status,
      409,
    );
  });
  await t.test("并发审核、记账和确认各只能成功一次", async () => {
    const eid = await expense();
    await submitExpense(eid);
    for (const [action, body, as] of [
      ["review", { approve: true }, "carol"],
      ["post", payment, "bob"],
      ["confirm", {}, "alice"],
    ] as const) {
      const headers = await financeVersion(`/expenses/${eid}`);
      const results = await Promise.all(
        [1, 2].map(() =>
          financeRequest(
            `/expenses/${eid}/${action}`,
            body,
            as,
            "POST",
            headers,
          ),
        ),
      );
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    }
    const e = await financeDetail(eid);
    assert.equal(e.ledger.length, 1);
    assert.equal(
      e.history.filter((h: any) => h.action === "申请人确认到账，单据归档")
        .length,
      1,
    );
    await assert.rejects(
      dbs.finance.run("UPDATE ledger SET amount=2 WHERE expense_id=?", [eid]),
    );
    await assert.rejects(
      dbs.finance.run("DELETE FROM ledger WHERE expense_id=?", [eid]),
    );
    await assert.rejects(
      dbs.finance.run("DELETE FROM expense_history WHERE expense_id=?", [eid]),
    );
  });
  await t.test(
    "所有新写入口拒绝缺失、非法和过期版本，失败不增加历史",
    async () => {
      const eid = await expense();
      const r = await financeAct(eid, "receipts", fileForm());
      const verify = async (
        path: string,
        body: any,
        as: string,
        method = "POST",
      ) => {
        const before = await financeVersion(`/expenses/${eid}`);
        for (const [headers, status] of [
          [{}, 428],
          [{ "If-Match": "bad" }, 428],
          [{ "If-Match": "0" }, 409],
        ] as const)
          assert.equal(
            (await request("finance", path, body, as, method, headers)).status,
            status,
            path,
          );
        assert.deepEqual(await financeVersion(`/expenses/${eid}`), before);
      };
      await verify(`/expenses/${eid}`, expenseData(), "alice", "PATCH");
      await verify(`/receipts/${r.id}`, {}, "alice", "DELETE");
      await verify(await receiptPath(eid), fileForm(), "alice");
      await verify(`/expenses/${eid}/submit`, {}, "alice");
      await financeAct(eid, "submit", {});
      await verify(`/expenses/${eid}/review`, { approve: true }, "carol");
      await financeAct(eid, "review", { approve: true }, "carol");
      await verify(
        `/expenses/${eid}/return`,
        { mode: "supplement", reason: "补充" },
        "bob",
      );
      await verify(`/expenses/${eid}/post`, payment, "bob");
      await financeAct(
        eid,
        "return",
        { mode: "supplement", reason: "补充" },
        "bob",
      );
      await verify(`/expenses/${eid}/supplement`, { note: "说明" }, "alice");
      await financeAct(eid, "supplement", { note: "说明" });
      await financeAct(eid, "post", payment, "bob");
      await verify(`/expenses/${eid}/confirm`, {}, "alice");
    },
  );
  await t.test("审核人撤权立即失效，其他审核人直接接续处理", async () => {
    const eid = await expense();
    await submitExpense(eid);
    await ok(
      "platform",
      teamMembers(uid.carol),
      await grants("carol", { finance: "member" }),
      "admin",
      "PATCH",
    );
    try {
      assert.equal(
        (
          await financeRequest(
            `/expenses/${eid}/review`,
            { approve: true },
            "carol",
          )
        ).status,
        403,
      );
      await financeAct(eid, "review", { approve: true }, "admin");
      assert.equal((await financeDetail(eid)).reviewed_by, uid.admin);
    } finally {
      await ok(
        "platform",
        teamMembers(uid.carol),
        await grants("carol", { finance: "admin" }),
        "admin",
        "PATCH",
      );
    }
  });
  await t.test(
    "台账查询与导出向审核管理和财务开放，普通申请人拒绝",
    async () => {
      const eid = await approvedExpense();
      await financeAct(eid, "post", payment, "bob");
      assert.equal(
        (
          await financeRequest(
            "/spending-ledger?source=expenses",
            undefined,
            "alice",
          )
        ).status,
        403,
      );
      for (const as of ["admin", "carol", "bob"]) {
        const result = await financeRequest(
          "/spending-ledger?source=expenses&applicant_id=" + uid.alice,
          undefined,
          as,
        );
        assert.equal(result.status, 200);
        assert.ok(result.body.entries.some((e: any) => e.request_id === eid));
        const csv = await financeRequest(
          "/spending-ledger?source=expenses&format=csv",
          undefined,
          as,
        );
        assert.equal(csv.status, 200);
        assert.match(csv.body, /集成测试付款流水|试验材料报销/);
      }
      assert.equal(
        (
          await financeRequest(
            "/spending-ledger?source=expenses&from=2026-02-01&to=2026-01-01",
            undefined,
            "bob",
          )
        ).status,
        400,
      );
    },
  );
  await t.test(
    "权限按当前状态判断，退回后旧详情与附件链接立即不可用",
    async () => {
      const eid = await approvedExpense(),
        e = await financeDetail(eid),
        r = e.receipts[0];
      await financeAct(
        eid,
        "return",
        { mode: "draft", reason: "请修改" },
        "bob",
      );
      // Simulate an existing accounting entry: query/export must still obey visibility.
      await dbs.finance.run(
        "INSERT INTO ledger(id,expense_id,amount,posting_date,actor_id) VALUES(?,?,'0.30','2026-01-10',?)",
        [randomUUID(), eid, uid.bob],
      );
      for (const as of ["admin", "carol", "bob"]) {
        assert.equal(
          (
            await financeRequest(
              `/receipts/${r.id}/content?download=1`,
              undefined,
              as,
            )
          ).status,
          403,
        );
        assert.ok(
          !(
            await ok(
              "finance",
              "/spending-ledger?source=expenses",
              undefined,
              as,
            )
          ).entries.some((r: any) => r.request_id === eid),
        );
      }
    },
  );
  await t.test(
    "费用类别停用不改变已提交费用，报销不接受项目关联字段",
    async () => {
      const eid = await expense();
      assert.ok(!("project_id" in (await financeDetail(eid))));
      assert.equal(
        (
          await financeRequest(
            "/expenses",
            expenseData({ project_id: projectId }),
            "alice",
          )
        ).status,
        400,
      );
      await ok(
        "finance",
        `/categories/${category}`,
        { name: "材料费", active: false },
        "admin",
        "PATCH",
      );
      try {
        assert.equal(
          (await financeRequest("/expenses", expenseData(), "alice")).status,
          400,
        );
        assert.equal(
          (await financeDetail(eid)).items[0].category_name,
          "材料费",
        );
      } finally {
        await ok(
          "finance",
          `/categories/${category}`,
          { name: "材料费", active: true },
          "admin",
          "PATCH",
        );
      }
    },
  );
  await t.test("旧撤回、作废和冲销入口不再绕过六状态流程", async () => {
    const eid = await expense();
    for (const action of ["withdraw", "cancel", "reverse", "reassign"])
      assert.equal(
        (await financeRequest(`/expenses/${eid}/${action}`, {}, "alice"))
          .status,
        404,
      );
  });
  await t.test("财务仅有三种角色，旧审核角色不可再授权", async () => {
    const platform = await ok("platform", `/teams/${teamId}`);
    assert.deepEqual(Object.keys(platform.modules["sample.finance"].roles).sort(), [
      "accountant",
      "admin",
      "member",
    ]);
    assert.equal(
      (
        await request(
          "platform",
          teamMembers(uid.publisher),
          await grants("publisher", { finance: "reviewer" }),
          "admin",
          "PATCH",
        )
      ).status,
      409,
    );
  });
  await t.test(
    "所有财务岗位均可新建，应用授权撤销后不能继续编辑提交",
    async () => {
      for (const as of ["admin", "carol", "bob"])
        assert.equal(
          (await financeRequest("/expenses", expenseData(), as)).status,
          201,
        );
      const eid = await expense();
      await ok(
        "platform",
        teamMembers(uid.alice),
        await grants("alice", { finance: null }),
        "admin",
        "PATCH",
      );
      try {
        assert.equal(
          (await financeRequest(`/expenses/${eid}/submit`, {}, "alice")).status,
          403,
        );
        assert.equal(
          (
            await financeRequest(
              `/expenses/${eid}`,
              expenseData(),
              "alice",
              "PATCH",
            )
          ).status,
          403,
        );
        assert.equal(
          (await financeRequest("/expenses?size=100", undefined, "alice"))
            .status,
          403,
        );
      } finally {
        await ok(
          "platform",
          teamMembers(uid.alice),
          await grants("alice", { finance: "member" }),
          "admin",
          "PATCH",
        );
      }
    },
  );
  await t.test("不同审核人并发处理同一单据，只记录先成功的一人", async () => {
    const eid = await expense();
    await submitExpense(eid);
    const headers = await financeVersion(`/expenses/${eid}`);
    const actors = ["admin", "carol"];
    const results = await Promise.all(
      actors.map((as) =>
        financeRequest(
          `/expenses/${eid}/review`,
          { approve: true },
          as,
          "POST",
          headers,
        ),
      ),
    );
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const detail = await financeDetail(eid);
    assert.equal(
      detail.reviewed_by,
      uid[actors[results.findIndex((r) => r.status === 200)]],
    );
    assert.equal(
      detail.history.filter((h: any) => h.action === "审核通过").length,
      1,
    );
  });
  await t.test(
    "凭证分别归属于车票和酒店明细，调整金额及顺序不会串项",
    async () => {
      const eid = await expense({
        items: [
          {
            ...expenseData().items[0],
            description: "高铁车票",
            amount: "280.00",
          },
          {
            ...expenseData().items[1],
            description: "酒店住宿",
            amount: "620.00",
          },
        ],
      });
      let detail = await financeDetail(eid);
      const [ticket, hotel] = detail.items;
      const ticketReceipt = await ok(
        "finance",
        `/expenses/${eid}/items/${ticket.id}/receipts`,
        fileForm("车票.txt", "车票"),
        "alice",
      );
      assert.equal(
        (await financeRequest(`/expenses/${eid}/submit`, {}, "alice")).status,
        400,
      );
      const hotelReceipt = await ok(
        "finance",
        `/expenses/${eid}/items/${hotel.id}/receipts`,
        fileForm("酒店.txt", "酒店"),
        "alice",
      );
      detail = await financeDetail(eid);
      const payload = expenseData({
        items: [
          {
            ...expenseData().items[1],
            id: hotel.id,
            description: "酒店住宿",
            amount: "600.00",
          },
          {
            ...expenseData().items[0],
            id: ticket.id,
            description: "高铁车票",
            amount: "280.00",
          },
        ],
      });
      await ok("finance", `/expenses/${eid}`, payload, "alice", "PATCH");
      detail = await financeDetail(eid);
      assert.deepEqual(
        detail.items.map((i: any) => i.id),
        [hotel.id, ticket.id],
      );
      assert.equal(detail.total, "880.00");
      assert.equal(
        detail.receipts.find((r: any) => r.id === ticketReceipt.id)
          .expense_item_id,
        ticket.id,
      );
      assert.equal(
        detail.receipts.find((r: any) => r.id === hotelReceipt.id)
          .expense_item_id,
        hotel.id,
      );
      const foreign = await expense();
      const foreignItem = (await financeDetail(foreign)).items[0];
      assert.equal(
        (
          await financeRequest(
            `/expenses/${eid}/items/${foreignItem.id}/receipts`,
            fileForm(),
            "alice",
          )
        ).status,
        404,
      );
      assert.equal(
        (
          await financeRequest(
            `/expenses/${eid}/items/${hotel.id}/receipts`,
            fileForm(),
            "publisher",
          )
        ).status,
        403,
      );
      assert.equal(
        (await financeRequest(`/expenses/${eid}/receipts`, fileForm(), "alice"))
          .status,
        404,
      );
      await assert.rejects(
        dbs.finance.run("UPDATE receipts SET expense_item_id=? WHERE id=?", [
          foreignItem.id,
          ticketReceipt.id,
        ]),
      );
      await financeAct(eid, "submit", {});
    },
  );
  await t.test(
    "带凭证的明细不可直接删除或替换，移除凭证后才能删除",
    async () => {
      const eid = await expense();
      const detail = await financeDetail(eid);
      const [first, second] = detail.items;
      const receipt = await ok(
        "finance",
        `/expenses/${eid}/items/${first.id}/receipts`,
        fileForm(),
        "alice",
      );
      const payload = expenseData({
        items: [{ ...expenseData().items[1], id: second.id }],
      });
      assert.equal(
        (await financeRequest(`/expenses/${eid}`, payload, "alice", "PATCH"))
          .status,
        409,
      );
      const foreign = (await financeDetail(await expense())).items[0];
      assert.equal(
        (
          await financeRequest(
            `/expenses/${eid}`,
            expenseData({
              items: [{ ...expenseData().items[0], id: foreign.id }],
            }),
            "alice",
            "PATCH",
          )
        ).status,
        403,
      );
      assert.equal(
        (
          await financeRequest(
            `/expenses/${eid}`,
            expenseData({
              items: [
                { ...expenseData().items[0], id: first.id },
                { ...expenseData().items[1], id: first.id },
              ],
            }),
            "alice",
            "PATCH",
          )
        ).status,
        400,
      );
      await ok("finance", `/receipts/${receipt.id}`, {}, "alice", "DELETE");
      await ok("finance", `/expenses/${eid}`, payload, "alice", "PATCH");
      assert.deepEqual(
        (await financeDetail(eid)).items.map((i: any) => i.id),
        [second.id],
      );
    },
  );
  await t.test("凭证必须绑定本单明细，数据库拒绝空绑定和跨单绑定", async () => {
    const eid = await expense();
    const item = (await financeDetail(eid)).items[0];
    const receipt = await ok(
      "finance",
      `/expenses/${eid}/items/${item.id}/receipts`,
      fileForm(),
      "alice",
    );
    const foreign = (await financeDetail(await expense())).items[0];
    for (const itemId of [null, foreign.id])
      await assert.rejects(
        dbs.finance.run("UPDATE receipts SET expense_item_id=? WHERE id=?", [
          itemId,
          receipt.id,
        ]),
      );
    assert.equal(
      (await financeDetail(eid)).receipts[0].expense_item_id,
      item.id,
    );
  });
});

const sealPayload = (type = "purchase", extra: any = {}) => ({
  type,
  title: "集成验证采购合同",
  partner: type === "other" ? "" : "测试供应商有限公司",
  amount: type === "other" ? "" : "100.00",
  bank_name: type === "purchase" ? "测试银行科技支行" : "",
  bank_account: type === "purchase" ? "10010203040506070809" : "",
  purpose: type === "other" ? "项目验收材料" : "",
  seal_type: "contract",
  copies: 2,
  signature_required: true,
  ...extra,
});
async function sealRequest(
  path: string,
  body?: any,
  as = "alice",
  method = body === undefined ? "GET" : "POST",
  header?: any,
) {
  let version: any = header || {};
  if (method !== "GET" && path !== "/requests" && !header) {
    let pid = path.match(/^\/requests\/([^/]+)/)?.[1];
    if (!pid && path.startsWith("/attachments/"))
      pid = (
        await dbs.seals.one("SELECT request_id FROM attachments WHERE id=?", [
          path.split("/")[2],
        ])
      )?.request_id;
    if (pid)
      version = {
        "If-Match": String(
          (
            await dbs.seals.one("SELECT revision FROM requests WHERE id=?", [
              pid,
            ])
          ).revision,
        ),
      };
  }
  return request("seals", path, body, as, method, version);
}
async function sealGood(
  path: string,
  body?: any,
  as = "alice",
  method?: string,
) {
  const r = await sealRequest(path, body, as, method);
  assert.ok(
    r.status >= 200 && r.status < 300,
    `${path}: ${r.status} ${JSON.stringify(r.body)}`,
  );
  return r.body;
}
async function newSeal(type = "purchase", extra: any = {}) {
  return (await sealGood("/requests", sealPayload(type, extra))).id;
}
async function submitSeal(pid: string) {
  await sealGood(`/requests/${pid}/attachments/original`, fileForm());
  await sealGood(`/requests/${pid}/submit`, {});
}
async function approveSeal(pid: string) {
  await sealGood(`/requests/${pid}/review`, { approve: true }, "carol");
}
async function stampedSeal(pid: string) {
  await sealGood(`/requests/${pid}/attachments/scan`, fileForm(), "bob");
  await sealGood(`/requests/${pid}/stamp`, { note: "" }, "bob");
}

test("印鉴申请：三流程、三角色、五状态和独立归档", async (t) => {
  await t.test(
    "各印鉴岗位可新建；严格字段、金额、材料和收款信息校验",
    async () => {
      for (const role of ["admin", "carol", "bob"])
        assert.equal(
          (await sealRequest("/requests", sealPayload(), role)).status,
          201,
        );
      for (const data of [
        sealPayload("purchase", { amount: "-1" }),
        sealPayload("purchase", { amount: "0.001" }),
        sealPayload("other", { amount: "1" }),
        sealPayload("sale", { bank_name: "银行" }),
        { ...sealPayload(), reviewer_id: uid.carol },
      ])
        assert.equal((await sealRequest("/requests", data)).status, 400);
      const pid = await newSeal();
      assert.equal(
        (await sealRequest(`/requests/${pid}/submit`, {})).status,
        400,
      );
      await sealGood(`/requests/${pid}/attachments/original`, fileForm());
      assert.equal(
        (await sealRequest(`/requests/${pid}/submit`, {}, "alice", "POST", {}))
          .status,
        428,
      );
      assert.equal(
        (await sealRequest(`/requests/${pid}`, undefined, "publisher")).status,
        403,
      );
    },
  );
  for (const type of ["purchase", "sale", "other"])
    await t.test(`${type} 五状态角色可见范围、操作权限和归档`, async () => {
      const pid = await newSeal(type);
      for (const [status, advance] of [
        ["draft", () => submitSeal(pid)],
        ["submitted", () => approveSeal(pid)],
        ["stamping", () => stampedSeal(pid)],
        [
          "confirming",
          () => sealGood(`/requests/${pid}/confirm`, { approve: true }),
        ],
        ["archived", async () => {}],
      ] as const) {
        assert.equal((await sealGood("/requests/" + pid)).status, status);
        for (const [as, visible] of [
          ["alice", true],
          ["publisher", false],
          ["carol", status !== "draft"],
          ["bob", ["stamping", "confirming", "archived"].includes(status)],
        ] as const)
          assert.equal(
            (await sealRequest("/requests/" + pid, undefined, as)).status,
            visible ? 200 : 403,
            `${type} ${status} ${as}`,
          );
        if (status === "submitted") {
          assert.equal(
            (
              await sealRequest(
                `/requests/${pid}/review`,
                { approve: true },
                "bob",
              )
            ).status,
            403,
          );
          assert.equal(
            (
              await sealRequest(
                `/requests/${pid}/review`,
                { approve: true },
                "alice",
              )
            ).status,
            403,
          );
        }
        if (status === "stamping") {
          assert.equal(
            (
              await sealRequest(
                `/requests/${pid}`,
                sealPayload(type, { title: "篡改合同" }),
                "alice",
                "PATCH",
              )
            ).status,
            403,
          );
          assert.equal(
            (await sealRequest(`/requests/${pid}/stamp`, { note: "" }, "bob"))
              .status,
            400,
          );
          assert.equal(
            (
              await sealRequest(
                `/requests/${pid}/attachments/scan`,
                fileForm(),
                "alice",
              )
            ).status,
            403,
          );
        }
        if (status === "confirming")
          assert.equal(
            (
              await sealRequest(
                `/requests/${pid}/confirm`,
                { approve: true },
                "bob",
              )
            ).status,
            403,
          );
        await advance();
      }
      const p = await sealGood("/requests/" + pid);
      assert.equal(p.history.length, 4);
      assert.ok(p.history.every((h: any) => !h.action.includes("上传")));
      assert.equal(p.attachments.length, 2);
      const f = p.attachments.find((a: any) => a.kind === "scan");
      assert.equal(
        (await sealRequest(`/attachments/${f.id}/content`)).status,
        200,
      );
      assert.equal(
        (
          await sealRequest(
            `/attachments/${f.id}/content`,
            undefined,
            "publisher",
          )
        ).status,
        403,
      );
      assert.equal(
        (await sealRequest(`/requests/${pid}/confirm`, { approve: true }))
          .status,
        403,
      );
    });
  await t.test(
    "任一审核人可审核；退回草稿重新审核，扫描件退回只重做材料",
    async () => {
      const pid = await newSeal();
      await submitSeal(pid);
      await sealGood(
        `/requests/${pid}/review`,
        { approve: false, note: "修改采购清单" },
        "admin",
      );
      assert.equal((await sealGood("/requests/" + pid)).status, "draft");
      await sealGood(
        "/requests/" + pid,
        sealPayload("purchase", { title: "重新审核合同" }),
        "alice",
        "PATCH",
      );
      await sealGood(`/requests/${pid}/submit`, {});
      await sealGood(`/requests/${pid}/review`, { approve: true }, "admin");
      await stampedSeal(pid);
      await sealGood(`/requests/${pid}/confirm`, {
        approve: false,
        note: "缺少盖章页",
      });
      const p = await sealGood("/requests/" + pid);
      assert.equal(p.status, "stamping");
      assert.equal(p.scan_round, 2);
      assert.equal(
        (await sealRequest(`/requests/${pid}/stamp`, {}, "bob")).status,
        400,
      );
      const old = p.attachments.find((a: any) => a.kind === "scan");
      assert.equal(
        (await sealRequest("/attachments/" + old.id, {}, "bob", "DELETE"))
          .status,
        403,
      );
      await stampedSeal(pid);
      await sealGood(`/requests/${pid}/confirm`, { approve: true });
      assert.equal(
        (await sealGood("/requests/" + pid)).attachments.filter(
          (a: any) => a.kind === "scan",
        ).length,
        2,
      );
    },
  );
  await t.test(
    "资料中心与项目服务停用后，印鉴可审核归档；并发确认只执行一次",
    async () => {
      const stopped = ["library", "project", "finance"];
      const ports = Object.fromEntries(
        stopped.map((n) => [n, (servers[n].address() as any).port]),
      );
      for (const n of stopped)
        await new Promise<void>((resolve) => servers[n].close(() => resolve()));
      try {
        const pid = await newSeal("sale");
        await submitSeal(pid);
        await approveSeal(pid);
        await stampedSeal(pid);
        const h = {
          "If-Match": String((await sealGood("/requests/" + pid)).revision),
        };
        const results = await Promise.all([
          sealRequest(
            `/requests/${pid}/confirm`,
            { approve: true },
            "alice",
            "POST",
            h,
          ),
          sealRequest(
            `/requests/${pid}/confirm`,
            { approve: true },
            "alice",
            "POST",
            h,
          ),
        ]);
        assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
        assert.equal((await sealGood("/requests/" + pid)).status, "archived");
        assert.equal(
          (
            await dbs.seals.one(
              "SELECT COUNT(*) n FROM history WHERE request_id=? AND action='确认并归档'",
              [pid],
            )
          ).n,
          1,
        );
      } finally {
        for (const n of stopped) {
          servers[n] = await listen(apps[n], ports[n]);
          process.env["OA_" + envName(n) + "_URL"] =
            "http://127.0.0.1:" + (servers[n].address() as any).port;
        }
      }
    },
  );
});

test("对公支付：独立资料、无合同累计额度、六状态、发票冲账和报销回归", async (t) => {
  const reimbursementBefore = await dbs.finance.rows(
    "SELECT * FROM expenses ORDER BY id",
  );
  const payload = (extra: any = {}) => ({
    purpose: "设备采购付款",
    payee_name: "测试供应商有限公司",
    bank_name: "测试银行科技支行",
    bank_account: "10010203040506070809",
    invoice_mode: "with_invoice",
    expected_date: null,
    invoice_number: "FP-001",
    category_id: category,
    amount: "10.00",
    ...extra,
  });
  const version = async (pid: string) => ({
    "If-Match": String(
      (
        await dbs.finance.one(
          "SELECT COALESCE(MAX(sequence),0) revision FROM payment_history WHERE payment_id=?",
          [pid],
        )
      ).revision,
    ),
  });
  async function req(
    path: string,
    body?: any,
    as = "alice",
    method = body === undefined ? "GET" : "POST",
    header?: any,
  ) {
    let pid = path.match(/^\/payments\/([^/]+)/)?.[1];
    if (!pid && path.startsWith("/payment-attachments/"))
      pid = (
        await dbs.finance.one(
          "SELECT payment_id FROM payment_attachments WHERE id=?",
          [path.split("/")[2]],
        )
      )?.payment_id;
    return request(
      "finance",
      path,
      body,
      as,
      method,
      header || (pid && method !== "GET" ? await version(pid) : {}),
    );
  }
  async function good(path: string, body?: any, as = "alice", method?: string) {
    const r = await req(path, body, as, method);
    assert.ok(
      r.status >= 200 && r.status < 300,
      `${path}: ${r.status} ${JSON.stringify(r.body)}`,
    );
    return r.body;
  }
  const bankForm = () => {
    const f = new FormData();
    f.append(
      "files",
      new Blob(["银行回单"], { type: "text/plain" }),
      "回单.txt",
    );
    return f;
  };
  const make = async (extra: any = {}) => {
    const p = await good("/payments", payload(extra));
    await good(`/payments/${p.id}/attachments/contract`, fileForm());
    return p.id;
  };
  const attach = async (pid: string, type = "invoice", as = "alice") =>
    good(`/payments/${pid}/attachments/${type}`, fileForm(), as);
  async function pay(pid: string) {
    const f = bankForm();
    f.set("payment_date", "2026-01-02");
    f.set("posting_date", "2026-01-03");
    f.set("payment_reference", "BANK-001");
    return good(`/payments/${pid}/pay`, f, "bob");
  }
  await t.test(
    "每笔独立填写收款信息和上传合同，不需审核且不限制合同累计额度",
    async () => {
      for (const as of ["bob", "carol", "admin"])
        assert.equal((await req("/payments", payload(), as)).status, 201);
      assert.equal(
        (await req("/payments", payload({ contract_id: randomUUID() }))).status,
        400,
      );
      const empty = await good("/payments", payload());
      await attach(empty.id);
      assert.equal(
        (await req(`/payments/${empty.id}/submit`, {})).status,
        400,
        "没有合同不能提交",
      );
      await attach(empty.id, "contract");
      await good(`/payments/${empty.id}/submit`, {});
      assert.equal(
        (await req(`/payments/${empty.id}/review`, { approve: true }, "carol"))
          .status,
        404,
      );
      const results = await Promise.all([
        req("/payments", payload({ amount: "9999999.99" })),
        req("/payments", payload({ amount: "9999999.99" })),
      ]);
      assert.deepEqual(
        results.map((r) => r.status),
        [201, 201],
      );
      const pid = results[0].body.id;
      await good(
        `/payments/${pid}`,
        payload({ payee_name: "另一家收款单位", amount: "99999999.99" }),
        "alice",
        "PATCH",
      );
      const d = await good(`/payments/${pid}`);
      assert.equal(d.payee_name, "另一家收款单位");
      assert.ok(!("contract_id" in d));
      await good(`/payments/${pid}`, {}, "alice", "DELETE");
      assert.equal((await req(`/payments/${pid}`)).status, 404);
      const f = (await good(`/payments/${empty.id}`)).attachments.find(
        (a: any) => a.document_type === "contract",
      );
      assert.equal(
        (
          await req(
            `/payment-attachments/${f.id}/content`,
            undefined,
            "publisher",
          )
        ).status,
        403,
      );
      await good(
        `/payments/${empty.id}/return`,
        { mode: "draft", reason: "核对付款金额" },
        "bob",
      );
      assert.equal(
        (await req(`/payments/${empty.id}`, {}, "alice", "DELETE")).status,
        403,
      );
      await good(`/payments/${empty.id}/submit`, {});
    },
  );
  await t.test(
    "关闭印鉴、资料中心和项目服务后，对公提交与付款和报销仍可独立完成",
    async () => {
      const stopped = ["library", "seals", "project"];
      const ports = Object.fromEntries(
        stopped.map((n) => [n, (servers[n].address() as any).port]),
      );
      for (const n of stopped)
        await new Promise<void>((resolve) => servers[n].close(() => resolve()));
      try {
        const pid = await make();
        await attach(pid);
        await good(`/payments/${pid}/submit`, {});
        await pay(pid);
        assert.equal((await good(`/payments/${pid}`)).status, "archived");
        const e = reimbursementBefore.find(
          (row: any) => row.applicant_id === uid.alice,
        );
        assert.ok(e, "隔离验证必须使用当前申请人可访问的报销单");
        assert.equal((await financeDetail(e.id)).id, e.id);
      } finally {
        for (const n of stopped) {
          servers[n] = await listen(apps[n], ports[n]);
          process.env["OA_" + envName(n) + "_URL"] =
            "http://127.0.0.1:" + (servers[n].address() as any).port;
        }
      }
    },
  );
  await t.test(
    "三角色六状态可见性和操作权限；补件不改资金信息，有票付款即归档",
    async () => {
      const pid = await make();
      for (const [status, advance] of [
        [
          "draft",
          async () => {
            await attach(pid);
            await good(`/payments/${pid}/submit`, {});
          },
        ],
        [
          "approved",
          () =>
            good(
              `/payments/${pid}/return`,
              { mode: "supplement", reason: "补充验收页" },
              "bob",
            ),
        ],
        [
          "supplement",
          async () => {
            assert.equal(
              (
                await req(
                  "/payments/" + pid,
                  payload({ amount: "20" }),
                  "alice",
                  "PATCH",
                )
              ).status,
              403,
            );
            await attach(pid, "support");
            await good(`/payments/${pid}/supplement`, { note: "验收页齐全" });
          },
        ],
        ["approved", () => pay(pid)],
        ["archived", async () => {}],
      ] as const) {
        assert.equal((await good("/payments/" + pid)).status, status);
        for (const [as, visible] of [
          ["alice", true],
          ["publisher", false],
          ["carol", status !== "draft"],
          ["bob", status !== "draft"],
        ] as const)
          assert.equal(
            (await req("/payments/" + pid, undefined, as)).status,
            visible ? 200 : 403,
            `${status} ${as}`,
          );
        if (status === "approved")
          assert.equal(
            (
              await req(
                `/payments/${pid}/return`,
                { mode: "draft", reason: "不许审核人退款" },
                "carol",
              )
            ).status,
            403,
          );
        await advance();
      }
      const p = await good("/payments/" + pid);
      assert.equal(p.ledger.length, 1);
      assert.equal(p.total, "10.00");
      assert.ok(p.history.every((h: any) => !h.action.includes("上传")));
      assert.equal(
        (await req(`/payments/${pid}/pay`, bankForm(), "bob")).status,
        400,
      );
      assert.equal(
        (await req("/payments/" + pid, {}, "alice", "DELETE")).status,
        403,
      );
    },
  );
  await t.test(
    "无票付款进入补票，退回发票、再次提交及并发冲账均不再次付款记账",
    async () => {
      const pid = await make({
        invoice_mode: "after_payment",
        invoice_number: "",
      });
      assert.equal(
        (await req(`/payments/${pid}/attachments/invoice`, fileForm())).status,
        409,
      );
      await good(`/payments/${pid}/submit`, {});
      await pay(pid);
      assert.equal((await good("/payments/" + pid)).status, "invoice_pending");
      assert.equal(
        (
          await req(
            `/payments/${pid}/return`,
            { mode: "draft", reason: "不能退" },
            "bob",
          )
        ).status,
        409,
      );
      assert.equal(
        (await req(`/payments/${pid}/invoice`, { invoice_number: "FP-002" }))
          .status,
        400,
      );
      await attach(pid);
      await good(`/payments/${pid}/invoice`, { invoice_number: "FP-002" });
      assert.equal((await good("/payments/" + pid)).status, "writeoff");
      for (const as of ["bob", "carol"])
        assert.equal(
          (await req("/payments/" + pid, undefined, as)).status,
          200,
        );
      assert.equal(
        (await req(`/payments/${pid}/writeoff`, { approve: true }, "carol"))
          .status,
        403,
      );
      await good(
        `/payments/${pid}/writeoff`,
        { approve: false, note: "发票需更正" },
        "bob",
      );
      const d = await good("/payments/" + pid);
      const old = d.attachments.find((a: any) => a.kind === "writeoff");
      await good("/payment-attachments/" + old.id, {}, "alice", "DELETE");
      await attach(pid);
      await good(`/payments/${pid}/invoice`, { invoice_number: "FP-003" });
      const h = await version(pid);
      const results = await Promise.all([
        req(`/payments/${pid}/writeoff`, { approve: true }, "bob", "POST", h),
        req(`/payments/${pid}/writeoff`, { approve: true }, "bob", "POST", h),
      ]);
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
      assert.equal((await good("/payments/" + pid)).ledger.length, 1);
    },
  );
  await t.test("独立支付并发付款只记一次；源文件和台账权限边界", async () => {
    const pid = await make();
    await attach(pid);
    await good(`/payments/${pid}/submit`, {});
    const h = await version(pid),
      form = () => {
        const f = bankForm();
        f.set("payment_date", "2026-01-02");
        f.set("posting_date", "2026-01-03");
        f.set("payment_reference", "BANK-CONCURRENT");
        return f;
      };
    const r = await Promise.all([
      req(`/payments/${pid}/pay`, form(), "bob", "POST", h),
      req(`/payments/${pid}/pay`, form(), "bob", "POST", h),
    ]);
    assert.deepEqual(r.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await good("/payments/" + pid)).ledger.length, 1);
    const ledger = await good(
      "/spending-ledger?source=payments",
      undefined,
      "bob",
    );
    assert.ok(
      ledger.entries.filter((e: any) => e.source === "payments").length >= 4,
    );
    assert.equal((await req("/spending-ledger")).status, 403);
    assert.equal((await req("/payment-contracts")).status, 404);
  });
  assert.deepEqual(
    await dbs.finance.rows("SELECT * FROM expenses ORDER BY id"),
    reimbursementBefore,
  );
});

test("项目、印鉴和财务停用时，资料中心仍可独立维护目录、上传和下载", async () => {
  const stopped = ["project", "seals", "finance"];
  const ports = Object.fromEntries(
    stopped.map((n) => [n, (servers[n].address() as any).port]),
  );
  for (const n of stopped)
    await new Promise<void>((resolve) => servers[n].close(() => resolve()));
  try {
    const folder = await ok("library", "/folders", {
      name: "独立资料目录",
      restricted: false,
      user_ids: [],
      write_ids: [],
    });
    const form = fileForm();
    form.set("folder_id", folder.id);
    const file = await ok("library", "/files", form);
    assert.equal(
      (await request("library", `/files/${file.id}/content`)).status,
      200,
    );
    const data = await ok("library", "/bootstrap");
    assert.ok(data.files.some((f: any) => f.id === file.id));
    assert.ok(!("documents" in data));
  } finally {
    for (const n of stopped) servers[n] = await listen(apps[n], ports[n]);
  }
});

test("登录限制按账号计数，单个账号失败不会封锁统一网关下的其他成员", async () => {
  for (let i = 0; i < 25; i++) {
    const r = await request(
      "platform",
      "/auth/login",
      { email: "login-limit@example.test", password: "incorrect" },
      "none",
    );
    assert.equal(r.status, 401);
  }
  assert.equal(
    (
      await request(
        "platform",
        "/auth/login",
        { email: "LOGIN-LIMIT@example.test", password: "incorrect" },
        "none",
      )
    ).status,
    429,
  );
  assert.equal(
    (
      await request(
        "platform",
        "/auth/login",
        { email: "admin@test.local", password },
        "none",
      )
    ).status,
    200,
  );
});

test(
  "项目和公共资料的 Office 原件保持不变，预览单独保存为 PDF",
  { skip: !process.env.LIBREOFFICE_BIN },
  async () => {
    const bytes = await readFile(
      new URL("./fixtures/office-preview.docx", import.meta.url),
    );
    for (const module of ["project", "library"]) {
      const folder = await ok(
        module,
        module === "project"
          ? "/projects/" + projectId + "/folders"
          : "/folders",
        { name: "Office 预览验证", restricted: false },
      );
      const form = new FormData();
      form.set("folder_id", folder.id);
      form.set(
        "file",
        new Blob([new Uint8Array(bytes)], {
          type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        }),
        "预览检查.docx",
      );
      const file = await ok(
        module,
        module === "project" ? "/projects/" + projectId + "/files" : "/files",
        form,
      );
      const route =
        base +
        "/api/" +
        module +
        `/v1/teams/${teamId}/files/` +
        file.id +
        "/content";
      const original = await testFetch(route + "?download=1", {
        headers: { Cookie: cookies.admin },
      });
      assert.equal(original.status, 200);
      assert.deepEqual(Buffer.from(await original.arrayBuffer()), bytes);
      const preview = await testFetch(route + "?preview=1", {
        headers: { Cookie: cookies.admin },
      });
      assert.equal(preview.status, 200);
      assert.match(preview.headers.get("content-type")!, /application\/pdf/);
      assert.equal(
        Buffer.from(await preview.arrayBuffer())
          .subarray(0, 5)
          .toString(),
        "%PDF-",
      );
      const version = await dbs[module].one(
        "SELECT object_key,preview_key FROM file_versions WHERE id=?",
        [file.version_id],
      );
      assert.ok(
        version.preview_key && version.preview_key !== version.object_key,
      );
    }
  },
);

const dailyData = (extra: any = {}) => ({
  title: "日常设备维护",
  description: "完成维护并整理检查结果",
  owner_id: uid.alice,
  reviewer_id: uid.carol,
  start_date: "2026-01-01",
  due_date: "2026-12-31",
  priority: "normal",
  ...extra,
});
async function daily(extra: any = {}, as = "admin") {
  return (await ok("task-center", "/tasks", dailyData(extra), as)).id as string;
}
async function dailyDetail(tid: string, as = "admin") {
  return ok("task-center", "/tasks/" + tid, undefined, as);
}
async function dailyAction(
  tid: string,
  action: string,
  as = "alice",
  note = "",
) {
  const t = await dailyDetail(tid, as);
  return ok(
    "task-center",
    "/tasks/" + tid + "/action",
    { revision: t.revision, action, note },
    as,
  );
}
async function dailyFile(
  tid: string,
  purpose = "requirement",
  as = "admin",
  aid = randomUUID(),
  name = "工作要求.txt",
) {
  const t = await dailyDetail(tid, as),
    f = fileForm(name, "任务要求与执行结果", {
      purpose,
      revision: String(t.revision),
      id: aid,
    });
  return ok("task-center", "/tasks/" + tid + "/attachments", f, as);
}

test("任务中心：独立日常任务、执行、验收与权限", async (t) => {
  const previousProjectTasks = (
    await dbs.project.one("SELECT COUNT(*) AS n FROM tasks")
  ).n;
  for (let round = 0; round < 3; round++)
    await t.test(
      "第 " +
        (round + 1) +
        " 轮缺失责任人与日期、同人验收、反序和非法日期均拒绝",
      async () => {
        for (const field of [
          "owner_id",
          "reviewer_id",
          "start_date",
          "due_date",
        ]) {
          const data: any = dailyData();
          delete data[field];
          assert.equal(
            (await request("task-center", "/tasks", data)).status,
            400,
          );
          assert.equal(
            (await request("task-center", "/tasks", dailyData({ [field]: "" })))
              .status,
            400,
          );
        }
        for (const extra of [
          { owner_id: uid.carol },
          { owner_id: randomUUID() },
          { start_date: "2026-12-31", due_date: "2026-01-01" },
          { start_date: "2026-02-30" },
          { due_date: "2026-13-01" },
          { project_id: projectId },
          { stage_id: randomUUID() },
          { priority: "invalid" },
        ])
          assert.equal(
            (await request("task-center", "/tasks", dailyData(extra))).status,
            400,
          );
      },
    );
  await t.test(
    "普通成员可以分配任务，同日日期允许，重复创建标识不生成第二项任务",
    async () => {
      const taskId = randomUUID(),
        body = dailyData({
          id: taskId,
          owner_id: uid.bob,
          start_date: "2026-01-01",
          due_date: "2026-01-01",
        });
      const first = await ok("task-center", "/tasks", body, "alice"),
        second = await ok("task-center", "/tasks", body, "alice");
      assert.equal(first.id, second.id);
      const detail = await dailyDetail(first.id, "alice");
      assert.equal(detail.creator_id, uid.alice);
      assert.equal(detail.status, "todo");
      assert.ok(!("project_id" in detail));
      assert.equal(
        (
          await dbs["task-center"].one(
            "SELECT COUNT(*) AS n FROM history WHERE task_id=? AND action=?",
            [first.id, "创建任务"],
          )
        ).n,
        1,
      );
      assert.equal(
        (await request("task-center", "/tasks", body, "outsider")).status,
        409,
      );
    },
  );
  await t.test(
    "列表、详情、操作、讨论和附件均限制在任务相关人员范围",
    async () => {
      const tid = await daily();
      const boot = await ok("task-center", "/bootstrap", undefined, "outsider");
      assert.ok(!boot.tasks.some((x: any) => x.id === tid));
      assert.equal(
        (await request("task-center", "/tasks/" + tid, undefined, "outsider"))
          .status,
        403,
      );
      assert.equal(
        (
          await request(
            "task-center",
            "/tasks/" + tid + "/comments",
            { id: randomUUID(), body: "越权内容" },
            "outsider",
          )
        ).status,
        403,
      );
      assert.equal(
        (
          await request(
            "task-center",
            "/tasks/" + tid,
            {},
            "outsider",
            "DELETE",
          )
        ).status,
        404,
      );
      const a = await dailyFile(tid);
      assert.equal(
        (
          await request(
            "task-center",
            "/attachments/" + a.id + "/content",
            undefined,
            "outsider",
          )
        ).status,
        403,
      );
      assert.equal(
        (await request("library", "/files/" + a.id + "/content")).status,
        404,
      );
      assert.equal(
        (await request("project", "/files/" + a.id + "/content")).status,
        404,
      );
      assert.ok(
        (await ok("task-center", "/bootstrap")).tasks.some(
          (x: any) => x.id === tid,
        ),
      );
    },
  );
  await t.test(
    "只有创建人或管理员可调整任务要求，修改责任人及日期后保留记录",
    async () => {
      const tid = await daily({}, "bob"),
        d = await dailyDetail(tid),
        change = dailyData({
          revision: d.revision,
          title: "更新后的维护任务",
          owner_id: uid.admin,
          start_date: "2026-01-02",
        });
      assert.equal(
        (
          await request(
            "task-center",
            "/tasks/" + tid,
            change,
            "alice",
            "PATCH",
          )
        ).status,
        403,
      );
      await ok("task-center", "/tasks/" + tid, change, "bob", "PATCH");
      const after = await dailyDetail(tid);
      assert.equal(after.owner_id, uid.admin);
      assert.equal(after.start_date, "2026-01-02");
      assert.match(after.history.at(-1).note, /负责人/);
      assert.match(after.history.at(-1).note, /开始日期/);
      assert.equal(
        (await request("task-center", "/tasks/" + tid, change, "bob", "PATCH"))
          .status,
        409,
      );
    },
  );
  for (let round = 0; round < 3; round++)
    await t.test(
      "第 " + (round + 1) + " 轮完整清单、提交、退回、重提与独立验收",
      async () => {
        const tid = await daily({
            checklist: ["核对设备状态", "整理维护结果"],
          }),
          d = await dailyDetail(tid);
        assert.equal(
          (
            await request(
              "task-center",
              "/tasks/" + tid + "/action",
              { revision: d.revision, action: "start" },
              "admin",
            )
          ).status,
          403,
        );
        assert.equal(
          (
            await request(
              "task-center",
              "/checklist/" + d.checklist[0].id,
              { revision: d.revision, done: true },
              "alice",
              "PATCH",
            )
          ).status,
          409,
        );
        await dailyAction(tid, "start");
        let current = await dailyDetail(tid);
        assert.equal(
          (
            await request(
              "task-center",
              "/tasks/" + tid + "/action",
              { revision: current.revision, action: "submit" },
              "alice",
            )
          ).status,
          400,
        );
        assert.equal(
          (
            await request(
              "task-center",
              "/checklist/" + current.checklist[0].id,
              { revision: current.revision, done: true },
              "admin",
              "PATCH",
            )
          ).status,
          403,
        );
        for (const item of current.checklist) {
          current = await dailyDetail(tid);
          await ok(
            "task-center",
            "/checklist/" + item.id,
            { revision: current.revision, done: true },
            "alice",
            "PATCH",
          );
        }
        await dailyFile(tid, "result", "alice");
        await dailyAction(tid, "submit");
        current = await dailyDetail(tid);
        assert.equal(current.status, "review");
        const snap = await dbs["task-center"].one(
          "SELECT snapshot FROM history WHERE task_id=? AND action='提交验收' ORDER BY sequence DESC LIMIT 1",
          [tid],
        );
        assert.equal(snap.snapshot.checklist.length, 2);
        assert.equal(snap.snapshot.attachments.length, 1);
        assert.equal(
          (
            await request(
              "task-center",
              "/tasks/" + tid + "/action",
              { revision: current.revision, action: "approve" },
              "admin",
            )
          ).status,
          403,
        );
        assert.equal(
          (
            await request(
              "task-center",
              "/tasks/" + tid + "/action",
              { revision: current.revision, action: "approve" },
              "alice",
            )
          ).status,
          403,
        );
        assert.equal(
          (
            await request(
              "task-center",
              "/tasks/" + tid + "/action",
              { revision: current.revision, action: "reject" },
              "carol",
            )
          ).status,
          400,
        );
        await dailyAction(tid, "reject", "carol", "请补充设备编号");
        assert.equal((await dailyDetail(tid)).status, "doing");
        await dailyAction(tid, "submit");
        await dailyAction(tid, "approve", "carol", "执行结果已确认");
        const done = await dailyDetail(tid);
        assert.equal(done.status, "done");
        assert.ok(done.completed_at);
        assert.deepEqual(
          done.history
            .filter((h: any) =>
              ["提交验收", "退回修改", "验收通过"].includes(h.action),
            )
            .map((h: any) => h.action),
          ["提交验收", "退回修改", "提交验收", "验收通过"],
        );
        assert.equal(
          (
            await request(
              "task-center",
              "/tasks/" + tid,
              dailyData({ revision: done.revision }),
              "admin",
              "PATCH",
            )
          ).status,
          409,
        );
        assert.equal(
          (
            await request(
              "task-center",
              "/tasks/" + tid + "/action",
              { revision: done.revision, action: "cancel", note: "变更" },
              "admin",
            )
          ).status,
          409,
        );
      },
    );
  await t.test(
    "待验收时要求、清单和附件锁定，负责人撤回后恢复维护",
    async () => {
      const tid = await daily(),
        a = await dailyFile(tid);
      await dailyAction(tid, "start");
      await dailyAction(tid, "submit");
      let d = await dailyDetail(tid);
      assert.equal(
        (
          await request(
            "task-center",
            "/tasks/" + tid,
            dailyData({ revision: d.revision }),
            "admin",
            "PATCH",
          )
        ).status,
        409,
      );
      assert.equal(
        (
          await request("task-center", "/tasks/" + tid + "/checklist", {
            revision: d.revision,
            title: "不能追加",
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await request(
            "task-center",
            "/attachments/" + a.id,
            { revision: d.revision },
            "admin",
            "DELETE",
          )
        ).status,
        409,
      );
      assert.equal(
        (
          await request(
            "task-center",
            "/tasks/" + tid + "/attachments",
            fileForm("锁定.txt", "text", {
              revision: String(d.revision),
              purpose: "requirement",
            }),
          )
        ).status,
        409,
      );
      assert.equal(
        (
          await request(
            "task-center",
            "/tasks/" + tid + "/action",
            { revision: d.revision, action: "cancel", note: "不能取消" },
            "admin",
          )
        ).status,
        409,
      );
      assert.equal(
        (
          await request(
            "task-center",
            "/tasks/" + tid + "/action",
            { revision: d.revision, action: "withdraw" },
            "carol",
          )
        ).status,
        403,
      );
      await dailyAction(tid, "withdraw");
      d = await dailyDetail(tid);
      assert.equal(d.status, "doing");
      await ok(
        "task-center",
        "/tasks/" + tid + "/checklist",
        { revision: d.revision, title: "补充核对" },
        "alice",
      );
    },
  );
  await t.test("检查项增删与执行权限，编辑后的清单显示完整", async () => {
    const tid = await daily();
    let d = await dailyDetail(tid);
    assert.equal(
      (
        await request(
          "task-center",
          "/tasks/" + tid + "/checklist",
          { revision: d.revision, title: "验收人不能改" },
          "carol",
        )
      ).status,
      403,
    );
    await ok("task-center", "/tasks/" + tid + "/checklist", {
      revision: d.revision,
      title: "核对编号",
    });
    d = await dailyDetail(tid);
    await ok(
      "task-center",
      "/checklist/" + d.checklist[0].id,
      { revision: d.revision, title: "核对全部编号" },
      "alice",
      "PATCH",
    );
    d = await dailyDetail(tid);
    assert.equal(d.checklist[0].title, "核对全部编号");
    await ok(
      "task-center",
      "/checklist/" + d.checklist[0].id,
      { revision: d.revision },
      "alice",
      "DELETE",
    );
    assert.equal((await dailyDetail(tid)).checklist.length, 0);
  });
  await t.test(
    "取消必须有原因且限定创建人或管理员，终态没有删除或重启接口",
    async () => {
      const tid = await daily({}, "bob");
      let d = await dailyDetail(tid);
      assert.equal(
        (
          await request(
            "task-center",
            "/tasks/" + tid + "/action",
            { revision: d.revision, action: "cancel", note: "越权" },
            "alice",
          )
        ).status,
        403,
      );
      assert.equal(
        (
          await request(
            "task-center",
            "/tasks/" + tid + "/action",
            { revision: d.revision, action: "cancel" },
            "bob",
          )
        ).status,
        400,
      );
      await dailyAction(tid, "cancel", "bob", "安排已调整");
      d = await dailyDetail(tid);
      assert.equal(d.status, "cancelled");
      assert.equal(d.history.at(-1).note, "安排已调整");
      assert.equal(
        (
          await request(
            "task-center",
            "/tasks/" + tid + "/action",
            { revision: d.revision, action: "start" },
            "alice",
          )
        ).status,
        409,
      );
      assert.equal(
        (await request("task-center", "/tasks/" + tid, {}, "admin", "DELETE"))
          .status,
        404,
      );
    },
  );
  for (let round = 0; round < 3; round++)
    await t.test(
      "第 " + (round + 1) + " 轮并发调整与验收仅允许一次有效结果",
      async () => {
        const tid = await daily(),
          d = await dailyDetail(tid),
          results = await Promise.all(
            ["变更 A", "变更 B", "变更 C"].map((title) =>
              request(
                "task-center",
                "/tasks/" + tid,
                dailyData({ revision: d.revision, title }),
                "admin",
                "PATCH",
              ),
            ),
          );
        assert.equal(results.filter((r) => r.status === 200).length, 1);
        assert.equal(results.filter((r) => r.status === 409).length, 2);
        await dailyAction(tid, "start");
        await dailyAction(tid, "submit");
        const review = await dailyDetail(tid);
        const approvals = await Promise.all(
          [1, 2, 3].map(() =>
            request(
              "task-center",
              "/tasks/" + tid + "/action",
              { revision: review.revision, action: "approve" },
              "carol",
            ),
          ),
        );
        assert.equal(approvals.filter((r) => r.status === 200).length, 1);
        assert.equal(
          (await dailyDetail(tid)).history.filter(
            (h: any) => h.action === "验收通过",
          ).length,
          1,
        );
      },
    );
  await t.test(
    "附件按要求/结果分权，重试去重、移除后旧链接失效而审核快照仍保留",
    async () => {
      const tid = await daily(),
        d = await dailyDetail(tid);
      assert.equal(
        (
          await request(
            "task-center",
            "/tasks/" + tid + "/attachments",
            fileForm("要求.txt", "x", {
              revision: String(d.revision),
              purpose: "requirement",
            }),
            "alice",
          )
        ).status,
        403,
      );
      assert.equal(
        (
          await request(
            "task-center",
            "/tasks/" + tid + "/attachments",
            fileForm("结果.txt", "x", {
              revision: String(d.revision),
              purpose: "result",
            }),
            "alice",
          )
        ).status,
        409,
      );
      const a = await dailyFile(tid),
        retry = await dailyFile(tid, "requirement", "admin", a.id);
      assert.equal(a.id, retry.id);
      assert.equal((await dailyDetail(tid)).attachments.length, 1);
      const content = await request(
        "task-center",
        "/attachments/" + a.id + "/content",
        undefined,
        "alice",
      );
      assert.equal(content.body, "任务要求与执行结果");
      assert.match(content.headers.get("cache-control")!, /no-store/);
      await dailyAction(tid, "start");
      await dailyAction(tid, "submit");
      await dailyAction(tid, "withdraw");
      const current = await dailyDetail(tid);
      await ok(
        "task-center",
        "/attachments/" + a.id,
        { revision: current.revision },
        "admin",
        "DELETE",
      );
      assert.equal(
        (await request("task-center", "/attachments/" + a.id + "/content"))
          .status,
        404,
      );
      const snap = await dbs["task-center"].one(
        "SELECT snapshot FROM history WHERE task_id=? AND action='提交验收'",
        [tid],
      );
      assert.equal(snap.snapshot.attachments[0].id, a.id);
      assert.ok(
        (
          await dbs["task-center"].one(
            "SELECT object_key FROM attachments WHERE id=?",
            [a.id],
          )
        ).object_key.startsWith("task-center/"),
      );
    },
  );
  await t.test(
    "讨论重复发送不重复保存，冒用标识及非相关人员发送被拒绝",
    async () => {
      const tid = await daily(),
        message = { id: randomUUID(), body: "维护结果已整理" };
      await ok("task-center", "/tasks/" + tid + "/comments", message, "alice");
      await ok("task-center", "/tasks/" + tid + "/comments", message, "alice");
      assert.equal((await dailyDetail(tid)).comments.length, 1);
      assert.equal(
        (
          await request(
            "task-center",
            "/tasks/" + tid + "/comments",
            message,
            "carol",
          )
        ).status,
        409,
      );
      assert.equal(
        (
          await request(
            "task-center",
            "/tasks/" + tid + "/comments",
            { ...message, body: "不同内容" },
            "alice",
          )
        ).status,
        409,
      );
    },
  );
  await t.test(
    "撤销应用权限立即阻止访问和新分配，管理员移交待验收任务后重新提交",
    async () => {
      const tid = await daily();
      await dailyAction(tid, "start");
      await dailyAction(tid, "submit");
      await ok(
        "platform",
        teamMembers(uid.carol),
        await grants("carol", { "task-center": null }),
        "admin",
        "PATCH",
      );
      assert.equal(
        (await request("task-center", "/tasks/" + tid, undefined, "carol"))
          .status,
        403,
      );
      assert.equal(
        (await request("task-center", "/tasks", dailyData())).status,
        400,
      );
      let d = await dailyDetail(tid);
      assert.equal(d.needs_transfer, true);
      assert.equal(d.permissions.transfer, true);
      assert.equal(
        (
          await request(
            "task-center",
            "/tasks/" + tid + "/transfer",
            {
              revision: d.revision,
              owner_id: uid.alice,
              reviewer_id: uid.bob,
              note: "重新分配",
            },
            "alice",
          )
        ).status,
        403,
      );
      assert.equal(
        (
          await request("task-center", "/tasks/" + tid + "/transfer", {
            revision: d.revision,
            owner_id: uid.alice,
            reviewer_id: uid.alice,
            note: "错误移交",
          })
        ).status,
        400,
      );
      await ok("task-center", "/tasks/" + tid + "/transfer", {
        revision: d.revision,
        owner_id: uid.alice,
        reviewer_id: uid.bob,
        note: "原验收人已撤销权限",
      });
      d = await dailyDetail(tid);
      assert.equal(d.status, "doing");
      assert.equal(d.needs_transfer, false);
      await dailyAction(tid, "submit");
      await dailyAction(tid, "approve", "bob");
      assert.equal((await dailyDetail(tid)).status, "done");
      await ok(
        "platform",
        teamMembers(uid.carol),
        await grants("carol", { "task-center": "member" }),
        "admin",
        "PATCH",
      );
      assert.equal(
        (await request("task-center", "/tasks/" + tid, undefined, "carol"))
          .status,
        403,
        "移交后原验收人不再具有任务权限",
      );
    },
  );
  await t.test(
    "停用负责人使任务需要移交，旧会话立即失效且新负责人可继续执行",
    async () => {
      const tid = await daily();
      await dailyAction(tid, "start");
      await grants("alice", {});
      await ok(
        "platform",
        "/operations/accounts/users/" + uid.alice,
        { active: false, capabilities: [] },
        "ops",
        "PATCH",
      );
      try {
        assert.equal(
          (await request("task-center", "/tasks/" + tid, undefined, "alice"))
            .status,
          401,
        );
        const d = await dailyDetail(tid);
        assert.equal(d.needs_transfer, true);
        assert.equal(
          (await request("task-center", "/tasks", dailyData())).status,
          400,
        );
        await ok("task-center", "/tasks/" + tid + "/transfer", {
          revision: d.revision,
          owner_id: uid.bob,
          reviewer_id: uid.carol,
          note: "原负责人停用，重新分配执行人",
        });
        assert.equal((await dailyDetail(tid)).needs_transfer, false);
        await dailyAction(tid, "submit", "bob");
        await dailyAction(tid, "approve", "carol");
        assert.equal((await dailyDetail(tid)).status, "done");
      } finally {
        await ok(
          "platform",
          "/operations/accounts/users/" + uid.alice,
          { active: true, capabilities: [] },
          "ops",
          "PATCH",
        );
        const login = await request("platform", "/auth/login", {
          email: "alice@test.local",
          password,
        });
        assert.equal(login.status, 200);
        cookies.alice = login.headers.get("set-cookie")!.split(";")[0];
      }
      assert.equal(
        (await request("task-center", "/tasks/" + tid, undefined, "alice"))
          .status,
        403,
      );
    },
  );
  await t.test(
    "任务中心没有项目外键，实际数据库阻止同人验收、日期倒置和修改历史",
    async () => {
      const tid = await daily(),
        d = await dailyDetail(tid);
      await assert.rejects(
        dbs["task-center"].run(
          "UPDATE tasks SET reviewer_id=owner_id WHERE id=?",
          [tid],
        ),
        /check constraint/i,
      );
      await assert.rejects(
        dbs["task-center"].run(
          "UPDATE tasks SET due_date='2025-01-01' WHERE id=?",
          [tid],
        ),
        /check constraint/i,
      );
      await assert.rejects(
        dbs["task-center"].run("UPDATE history SET note=? WHERE id=?", [
          "非法改动",
          d.history[0].id,
        ]),
        /immutable/i,
      );
      await assert.rejects(
        dbs["task-center"].run("DELETE FROM history WHERE id=?", [
          d.history[0].id,
        ]),
        /immutable/i,
      );
      assert.equal(
        (await dbs.project.one("SELECT COUNT(*) AS n FROM tasks")).n,
        previousProjectTasks,
      );
      assert.equal(
        (
          await dbs["task-center"].pool.query(
            "SHOW COLUMNS FROM tasks LIKE 'project_id'",
          )
        )[0].length,
        0,
      );
    },
  );
  await t.test(
    "任务中心停止时其余应用和平台正常，恢复后继续读取任务",
    async () => {
      const port = (servers["task-center"].address() as any).port;
      servers["task-center"].closeAllConnections();
      await new Promise<void>((r) => servers["task-center"].close(() => r()));
      assert.equal((await request("task-center", "/bootstrap")).status, 503);
      for (const module of names.filter((n) => n !== "task-center"))
        assert.equal(
          (
            await request(
              module,
              module === "project" ? "/workspace" : "/bootstrap",
            )
          ).status,
          200,
        );
      servers["task-center"] = await listen(apps["task-center"], port);
      assert.equal((await request("task-center", "/bootstrap")).status, 200);
    },
  );
});

test("全面解耦：手填项目不依赖项目记录，修改与冻结均在本应用内生效", async () => {
  const name = "独立填写验收项目";
  const payload = {
    purpose: "独立验收付款",
    project_name: "  " + name + "  ",
    payee_name: "独立供应商",
    bank_name: "测试银行",
    bank_account: "123456789",
    expected_date: null,
    invoice_mode: "after_payment",
    invoice_number: "",
    category_id: category,
    amount: "10.00",
  };
  const p = await ok("finance", "/payments", payload, "alice");
  const e = await expense({ project_name: "  " + name + "  " });
  const s = await newSeal("purchase", { project_name: "  " + name + "  " });
  const t = await daily({ project_name: "  " + name + "  " });
  const details = async () =>
    Promise.all([
      ok("finance", "/payments/" + p.id, undefined, "alice"),
      financeDetail(e),
      sealGood("/requests/" + s),
      dailyDetail(t),
    ]);
  assert.deepEqual(
    (await details()).map((d) => d.project_name),
    Array(4).fill(name),
  );
  const project = await ok("project", "/projects", {
    name,
    template_version_id: template.id,
    owner_id: uid.alice,
    reviewer_id: uid.carol,
    member_ids: [uid.admin, uid.alice, uid.carol],
    start_date: "2026-01-01",
    due_date: "2026-12-31",
  });
  await ok(
    "project",
    "/projects/" + project.id,
    {
      name: "项目应用已改名",
      description: "",
      organization: "",
      start_date: "2026-01-01",
      due_date: "2026-12-31",
    },
    "admin",
    "PATCH",
  );
  assert.deepEqual(
    (await details()).map((d) => d.project_name),
    Array(4).fill(name),
  );
  let detail = await ok("finance", "/payments/" + p.id, undefined, "alice");
  assert.equal(
    (
      await request(
        "finance",
        "/payments/" + p.id,
        { ...payload, project_name: "本单修改" },
        "alice",
        "PATCH",
        { "If-Match": String(detail.revision) },
      )
    ).status,
    200,
  );
  assert.deepEqual(
    (await details()).map((d) => d.project_name),
    ["本单修改", name, name, name],
  );
  await ok(
    "finance",
    "/expenses/" + e,
    expenseData({ project_name: "" }),
    "alice",
    "PATCH",
  );
  await sealGood(
    "/requests/" + s,
    sealPayload("purchase", { project_name: "" }),
    "alice",
    "PATCH",
  );
  await ok(
    "task-center",
    "/tasks/" + t,
    dailyData({ project_name: "", revision: (await dailyDetail(t)).revision }),
    "admin",
    "PATCH",
  );
  assert.deepEqual(
    (await details()).map((d) => d.project_name),
    ["本单修改", "", "", ""],
  );
  for (const invalid of ["x".repeat(161), 123, null]) {
    assert.equal(
      (
        await financeRequest(
          "/expenses",
          expenseData({ project_name: invalid }),
          "alice",
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await request(
          "finance",
          "/payments",
          { ...payload, project_name: invalid },
          "alice",
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await sealRequest(
          "/requests",
          sealPayload("other", { project_name: invalid }),
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await request(
          "task-center",
          "/tasks",
          dailyData({ project_name: invalid }),
        )
      ).status,
      400,
    );
  }
  for (const [module, path, body, as] of [
    ["finance", "/expenses", expenseData(), "alice"],
    ["finance", "/payments", payload, "alice"],
    ["seals", "/requests", sealPayload(), "alice"],
    ["task-center", "/tasks", dailyData(), "admin"],
  ] as const)
    assert.equal(
      (await request(module, path, { ...body, project_id: project.id }, as))
        .status,
      400,
    );
  await submitExpense(e);
  assert.equal(
    (
      await financeRequest(
        "/expenses/" + e,
        expenseData({ project_name: "不能修改" }),
        "alice",
        "PATCH",
      )
    ).status,
    409,
  );
  await submitSeal(s);
  await approveSeal(s);
  assert.equal(
    (
      await sealRequest(
        "/requests/" + s,
        sealPayload("purchase", { project_name: "不能修改" }),
        "alice",
        "PATCH",
      )
    ).status,
    403,
  );
  await dailyAction(t, "start");
  await dailyAction(t, "submit");
  assert.equal(
    (
      await request(
        "task-center",
        "/tasks/" + t,
        dailyData({
          project_name: "不能修改",
          revision: (await dailyDetail(t)).revision,
        }),
        "admin",
        "PATCH",
      )
    ).status,
    409,
  );
  detail = await ok("finance", "/payments/" + p.id, undefined, "alice");
  const uploaded = await request(
    "finance",
    `/payments/${p.id}/attachments/contract`,
    fileForm(),
    "alice",
    "POST",
    { "If-Match": String(detail.revision) },
  );
  assert.equal(uploaded.status, 201);
  assert.equal(
    (
      await request(
        "finance",
        `/payments/${p.id}/submit`,
        {},
        "alice",
        "POST",
        { "If-Match": String(uploaded.body.revision) },
      )
    ).status,
    200,
  );
  detail = await ok("finance", "/payments/" + p.id, undefined, "alice");
  assert.equal(
    (
      await request(
        "finance",
        "/payments/" + p.id,
        { ...payload, project_name: "不能修改" },
        "alice",
        "PATCH",
        { "If-Match": String(detail.revision) },
      )
    ).status,
    403,
  );
});

test("七个业务应用逐一独立运行：其余六个服务停止后仍可读写", async (t) => {
  const business = names.filter((n) => n !== "platform");
  for (const target of business)
    await t.test(target, async () => {
      const stopped = business.filter((n) => n !== target);
      const ports = Object.fromEntries(
        stopped.map((n) => [n, (servers[n].address() as any).port]),
      );
      for (const n of stopped) {
        servers[n].closeAllConnections();
        await new Promise<void>((resolve) => servers[n].close(() => resolve()));
      }
      try {
        assert.equal((await request("platform", "/bootstrap")).status, 200);
        for (const n of stopped)
          assert.equal(
            (await request(n, n === "project" ? "/workspace" : "/bootstrap"))
              .status,
            503,
          );
        assert.equal(
          (
            await request(
              target,
              target === "project" ? "/workspace" : "/bootstrap",
            )
          ).status,
          200,
        );
        if (target === "project")
          await ok(target, "/projects", {
            name: "独立运行项目",
            template_version_id: template.id,
            owner_id: uid.alice,
            reviewer_id: uid.carol,
            member_ids: [uid.admin, uid.alice, uid.carol],
            start_date: "2026-01-01",
            due_date: "2026-12-31",
          });
        if (target === "library") {
          const folder = await ok(target, "/folders", {
            name: "独立运行资料",
            restricted: false,
            user_ids: [],
            write_ids: [],
          });
          const form = fileForm();
          form.set("folder_id", folder.id);
          const file = await ok(target, "/files", form);
          assert.equal(
            (await request(target, `/files/${file.id}/content`)).status,
            200,
          );
        }
        if (target === "notices") {
          const notice = await ok(target, "/notices", {
            title: "独立运行公告",
            body: "独立发布内容",
            audience: "all",
            user_ids: [],
            pinned: false,
          });
          await ok(target, `/notices/${notice.id}/publish`, {});
        }
        if (target === "finance") {
          const eid = await expense({ project_name: "不存在于项目应用" });
          await submitExpense(eid);
        }
        if (target === "task-center") {
          const tid = await daily({ project_name: "不存在于项目应用" });
          await dailyAction(tid, "start");
        }
        if (target === "feedback") {
          const uploaded = await ok(
            target,
            "/attachments",
            fileForm("独立反馈.txt", "其他业务服务停机时仍可反馈"),
            "alice",
          );
          const f = await ok(
            target,
            "/feedback",
            {
              type: "issue",
              scope: "sample.finance",
              title: "财务暂时不可用",
              description: "无法进入财务页面",
              attachment_ids: [uploaded.id],
              request_key: randomUUID(),
            },
            "alice",
          );
          assert.equal(
            (
              await request(
                target,
                `/feedback/${f.id}/messages`,
                {
                  action: "reply",
                  body: "已收到，正在排查",
                  request_key: randomUUID(),
                },
                "admin",
                "POST",
                { "If-Match": "1" },
              )
            ).status,
            200,
          );
          assert.equal(
            (
              await request(
                target,
                `/attachments/${uploaded.id}/content`,
                undefined,
                "alice",
              )
            ).status,
            200,
          );
        }
        if (target === "seals") {
          const sid = await newSeal("other", {
            project_name: "不存在于项目应用",
          });
          await submitSeal(sid);
          await approveSeal(sid);
        }
      } finally {
        for (const n of stopped) servers[n] = await listen(apps[n], ports[n]);
      }
    });
});

test("首页专用业务摘要接口已删除", async () => {
  for (const module of ["finance", "seals", "task-center"])
    assert.equal((await request(module, "/summary")).status, 404);
});

registerFeedbackTests({
  teamId,
  request,
  ok,
  uid,
  dbs,
  grants,
});
