import { envName } from "../packages/contracts/modules.ts";
import "dotenv/config";
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import mysql from "mysql2/promise";
import bcrypt from "bcryptjs";
import type { Server } from "node:http";
import {
  S3Client,
  ListObjectsV2Command,
  DeleteObjectsCommand,
  DeleteBucketCommand,
} from "@aws-sdk/client-s3";
const names = [
    "platform",
    "project",
    "library",
    "notices",
    "finance",
    "task-center",
  ],
  stamp = Date.now().toString(36),
  bucket = "oa-test-" + stamp;
const uid = Object.fromEntries(
  ["admin", "alice", "bob", "carol", "publisher", "outsider"].map((n) => [
    n,
    randomUUID(),
  ]),
);
const cookies: Record<string, string> = {},
  dbs: Record<string, any> = {},
  servers: Record<string, Server> = {},
  apps: Record<string, any> = {};
const password = "OnlyForIntegration2026!";
let root: mysql.Connection,
  base: string,
  projectId: string,
  template: any,
  category: string;
process.env.NODE_ENV = "test";
process.env.STORAGE_DRIVER = "s3";
process.env.S3_BUCKET = bucket;
async function listen(app: any, port = 0) {
  const server = app.listen(port, "127.0.0.1");
  await new Promise<void>((r) => server.on("listening", r));
  return server as Server;
}
async function request(
  module: string,
  path: string,
  body?: any,
  as = "admin",
  method = body === undefined ? "GET" : "POST",
  headers: Record<string, string> = {},
) {
  const r = await fetch(base + "/api/" + module + "/v1" + path, {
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
  });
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
  project_id: null,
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
  const d = await ok("platform", "/admin/users");
  const u = d.users.find((u: any) => u.id === uid[as]),
    g = Object.fromEntries(
      d.grants
        .filter((g: any) => g.user_id === u.id)
        .map((g: any) => [g.module_id, g.role]),
    );
  for (const [k, v] of Object.entries(changes))
    if (v === null) delete g[k];
    else g[k] = v;
  return {
    name: u.name,
    title: u.title,
    role: u.role,
    active: !!u.active,
    grants: g,
  };
}
before(async () => {
  const socket =
    "/tmp/projectflow-" +
    createHash("sha256").update(process.cwd()).digest("hex").slice(0, 10) +
    ".sock";
  root = await mysql.createConnection(
    process.env.TEST_MYSQL_ROOT_PASSWORD
      ? {
          host: process.env.MYSQL_HOST,
          port: Number(process.env.MYSQL_PORT),
          user: "root",
          password: process.env.TEST_MYSQL_ROOT_PASSWORD,
        }
      : {
          socketPath: socket,
          user: "root",
          password: await readFile(".runtime/mysql-root-secret", "utf8"),
        },
  );
  for (const n of names) {
    const prefix = "OA_" + envName(n),
      db = "ot_" + stamp + "_" + n.replaceAll("-", "_"),
      user = "ot_" + stamp + "_" + n.replaceAll("-", "_");
    process.env[prefix + "_DB_NAME"] = db;
    process.env[prefix + "_DB_USER"] = user;
    process.env[prefix + "_DB_PASSWORD"] = randomBytes(16).toString("hex");
    process.env[prefix + "_SERVICE_KEY"] = randomBytes(32).toString("hex");
    await root.query(
      "CREATE DATABASE " +
        mysql.escapeId(db) +
        " CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci",
    );
    await root.query("CREATE USER ?@? IDENTIFIED BY ?", [
      user,
      "localhost",
      process.env[prefix + "_DB_PASSWORD"],
    ]);
    await root.query(
      "GRANT ALL PRIVILEGES ON " + mysql.escapeId(db) + ".* TO ?@?",
      [user, "localhost"],
    );
  }
  const { migrate } = await import("../scripts/oa-database.ts");
  for (const n of names) {
    await migrate(n);
    dbs[n] = await import(`../apps/${n}/server/db.ts`);
  }
  const { initStorage } = await import("../packages/server/storage.ts");
  await initStorage();
  const hash = await bcrypt.hash(password, 4);
  for (const [name, id] of Object.entries(uid)) {
    await dbs.platform.run(
      "INSERT INTO users(id,name,email,password_hash,role) VALUES(?,?,?,?,?)",
      [
        id,
        name,
        name + "@test.local",
        hash,
        name === "admin" ? "admin" : "member",
      ],
    );
    for (const n of names.slice(1))
      await dbs.platform.run(
        "INSERT INTO module_grants(user_id,module_id,role) VALUES(?,?,?)",
        [
          id,
          n,
          name === "admin"
            ? "admin"
            : n === "finance" && name === "carol"
              ? "admin"
              : n === "finance" && name === "bob"
                ? "accountant"
                : n === "notices" && name === "publisher"
                  ? "publisher"
                  : "member",
        ],
      );
  }
  for (const n of names) {
    apps[n] = (await import(`../apps/${n}/server/index.ts`)).app;
    servers[n] = await listen(apps[n]);
    process.env["OA_" + envName(n) + "_URL"] =
      "http://127.0.0.1:" + (servers[n].address() as any).port;
  }
  const gateway = (await import("../apps/gateway/index.ts")).app;
  servers.gateway = await listen(gateway);
  base = "http://127.0.0.1:" + (servers.gateway.address() as any).port;
  for (const name of Object.keys(uid)) {
    const r = await request(
      "platform",
      "/auth/login",
      { email: name + "@test.local", password },
      "none",
    );
    assert.equal(r.status, 200);
    cookies[name] = r.headers.get("set-cookie")!.split(";")[0];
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
after(async () => {
  for (const server of Object.values(servers)) {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
  for (const db of Object.values(dbs)) await db.pool.end();
  if (root) {
    for (const n of names) {
      await root.query(
        "DROP DATABASE IF EXISTS " +
          mysql.escapeId(process.env["OA_" + envName(n) + "_DB_NAME"]!),
      );
      await root.query("DROP USER IF EXISTS ?@?", [
        process.env["OA_" + envName(n) + "_DB_USER"],
        "localhost",
      ]);
    }
    await root.end();
  }
  const s3 = new S3Client({
    region: "us-east-1",
    endpoint: process.env.S3_ENDPOINT,
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY || "S3RVER",
      secretAccessKey: process.env.S3_SECRET_KEY || "S3RVER",
    },
  });
  let token: string | undefined;
  do {
    const list = await s3.send(
      new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }),
    );
    if (list.Contents?.length)
      await s3.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: { Objects: list.Contents.map((o) => ({ Key: o.Key! })) },
        }),
      );
    token = list.NextContinuationToken;
  } while (token);
  await s3.send(new DeleteBucketCommand({ Bucket: bucket }));
  s3.destroy();
});

test("统一入口、会话与模块隔离", async (t) => {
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
        { name: "电脑端资料验收", title: "测试岗位" },
        "alice",
        "PATCH",
      );
      const updated = await ok("platform", "/auth/me", undefined, "alice");
      assert.equal(updated.name, "电脑端资料验收");
      assert.equal(updated.title, "测试岗位");
      assert.ok(!("notify_enabled" in updated));
    } finally {
      await ok(
        "platform",
        "/auth/profile",
        { name: original.name, title: original.title },
        "alice",
        "PATCH",
      );
    }
  });
  await t.test("一次登录可以进入全部已授权模块", async () => {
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
      5,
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
      (await fetch(base + "/internal/identity", { method: "POST" })).status,
      404,
    );
    assert.equal(
      (
        await fetch(process.env.OA_PLATFORM_URL + "/internal/identity", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-OA-Service": "finance",
            "X-OA-Service-Key": "x".repeat(64),
          },
          body: "{}",
        })
      ).status,
      403,
    );
    assert.equal((await request("project", "/auth/login", {})).status, 404);
  });
  await t.test("普通成员不能管理平台账号或模块类别", async () => {
    assert.equal(
      (await request("platform", "/admin/users", undefined, "alice")).status,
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
  await t.test("模块权限撤销立即生效，不影响其他模块", async () => {
    await ok(
      "platform",
      "/admin/users/" + uid.alice,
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
      4,
    );
    await ok(
      "platform",
      "/admin/users/" + uid.alice,
      await grants("alice", { library: "member" }),
      "admin",
      "PATCH",
    );
  });
  await t.test("平台与业务管理员角色独立，最后一位管理员不可撤销", async () => {
    await ok(
      "platform",
      "/admin/users/" + uid.outsider,
      await grants("outsider", { finance: "admin" }),
      "admin",
      "PATCH",
    );
    assert.equal(
      (await request("platform", "/admin/users", undefined, "outsider")).status,
      403,
    );
    await ok(
      "platform",
      "/admin/users/" + uid.outsider,
      await grants("outsider", { finance: "member" }),
      "admin",
      "PATCH",
    );
    const p = await grants("admin", { project: "member" });
    assert.equal(
      (
        await request(
          "platform",
          "/admin/users/" + uid.admin,
          p,
          "admin",
          "PATCH",
        )
      ).status,
      400,
    );
    const invalid = await grants("alice", {});
    invalid.grants.finance = "publisher";
    assert.equal(
      (
        await request(
          "platform",
          "/admin/users/" + uid.alice,
          invalid,
          "admin",
          "PATCH",
        )
      ).status,
      400,
    );
  });
  await t.test("账号停用使已有会话全模块失效", async () => {
    const p = await grants("outsider", {});
    await ok(
      "platform",
      "/admin/users/" + uid.outsider,
      { ...p, active: false },
      "admin",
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
    await ok("platform", "/admin/users/" + uid.outsider, p, "admin", "PATCH");
    const r = await request(
      "platform",
      "/auth/login",
      { email: "outsider@test.local", password },
      "none",
    );
    cookies.outsider = r.headers.get("set-cookie")!.split(";")[0];
  });
  await t.test("六个数据库账户不能读取其他模块数据库", async () => {
    for (const n of names)
      for (const other of names.filter((x) => x !== n))
        await assert.rejects(
          dbs[n].rows(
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
      assert.equal((await dbs[n].rows("SHOW TABLES LIKE 'users'")).length, 0);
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

test("项目模块回归：模板、任务、资料与聊天", async (t) => {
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
  await t.test("任务调整日期必须提供原因，模块撤权者不能再被指派", async () => {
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
      "/admin/users/" + uid.carol,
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
      "/admin/users/" + uid.carol,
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
    const all = (await ok("library", "/bootstrap")).versions.filter(
      (v: any) => v.file_id === fid,
    );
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
        (await ok("library", "/bootstrap", undefined, "alice")).versions.filter(
          (v: any) => v.file_id === fid,
        ).length,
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
  await t.test("不能用空阅读范围或无模块权限成员发布", async () => {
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
      "/admin/users/" + uid.outsider,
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
      "/admin/users/" + uid.outsider,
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
      await financeAct(eid, "report-payment", { note: "请核对到账时间" });
      await checkHistory();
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
        "申请人反馈到账问题",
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
          (await ok("finance", "/bootstrap", undefined, as)).expenses.some(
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
  await t.test("仅财务可记账，审核管理不得记账，财务不得自办", async () => {
    const eid = await approvedExpense();
    for (const as of ["admin", "carol", "alice", "publisher"])
      assert.equal(
        (await financeRequest(`/expenses/${eid}/post`, payment, as)).status,
        403,
      );
    for (const as of ["bob", "carol", "admin"])
      assert.equal(
        (await financeRequest("/expenses", expenseData(), as)).status,
        403,
      );
    const own = await approvedExpense();
    await dbs.finance.run("UPDATE expenses SET applicant_id=? WHERE id=?", [
      uid.bob,
      own,
    ]);
    assert.equal(
      (await financeRequest(`/expenses/${own}/post`, payment, "bob")).status,
      403,
    );
    assert.equal(
      (
        await financeRequest(
          `/expenses/${own}/return`,
          { mode: "draft", reason: "不能自办" },
          "bob",
        )
      ).status,
      403,
    );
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
  });
  await t.test("记账与确认分开，到账反馈不改状态，只有本人可归档", async () => {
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
    await financeAct(eid, "report-payment", { note: "银行尚未显示到账" });
    assert.equal((await financeDetail(eid)).status, "posted");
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
      await verify(
        `/expenses/${eid}/report-payment`,
        { note: "未到账" },
        "alice",
      );
      await verify(`/expenses/${eid}/confirm`, {}, "alice");
    },
  );
  await t.test("审核人撤权立即失效，其他审核人直接接续处理", async () => {
    const eid = await expense();
    await submitExpense(eid);
    await ok(
      "platform",
      `/admin/users/${uid.carol}`,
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
        `/admin/users/${uid.carol}`,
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
        (await financeRequest("/ledger", undefined, "alice")).status,
        403,
      );
      for (const as of ["admin", "carol", "bob"]) {
        const result = await financeRequest(
          "/ledger?applicant_id=" + uid.alice,
          undefined,
          as,
        );
        assert.equal(result.status, 200);
        assert.ok(result.body.entries.some((e: any) => e.expense_id === eid));
        const csv = await financeRequest("/ledger?format=csv", undefined, as);
        assert.equal(csv.status, 200);
        assert.match(csv.body, /集成测试付款流水|试验材料报销/);
      }
      assert.equal(
        (
          await financeRequest(
            "/ledger?from=2026-02-01&to=2026-01-01",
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
        "INSERT INTO ledger(id,expense_id,kind,amount,posting_date,actor_id) VALUES(?,?,'posting','0.30','2026-01-10',?)",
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
          !(await ok("finance", "/ledger", undefined, as)).entries.some(
            (r: any) => r.expense_id === eid,
          ),
        );
      }
    },
  );
  await t.test("历史已记账先核对付款再确认，不重复生成台账", async () => {
    const eid = await approvedExpense();
    await financeAct(eid, "post", payment, "bob");
    await dbs.finance.run(
      "UPDATE expenses SET payment_date=NULL,legacy_status='posted' WHERE id=?",
      [eid],
    );
    assert.equal(
      (await financeRequest(`/expenses/${eid}/confirm`, {}, "alice")).status,
      409,
    );
    await financeAct(
      eid,
      "verify-payment",
      { payment_date: payment.payment_date, payment_reference: "核对历史付款" },
      "bob",
    );
    await financeAct(eid, "confirm", {});
    assert.equal((await financeDetail(eid)).ledger.length, 1);
  });
  await t.test("费用类别停用不改变历史，项目关联必须有访问权限", async () => {
    const eid = await expense({ project_id: projectId });
    assert.equal((await financeDetail(eid)).project_id, projectId);
    assert.equal(
      (
        await financeRequest(
          "/expenses",
          expenseData({ project_id: projectId }),
          "outsider",
        )
      ).status,
      403,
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
      assert.equal((await financeDetail(eid)).items[0].category_name, "材料费");
    } finally {
      await ok(
        "finance",
        `/categories/${category}`,
        { name: "材料费", active: true },
        "admin",
        "PATCH",
      );
    }
  });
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
    const platform = await ok("platform", "/admin/users");
    assert.deepEqual(Object.keys(platform.modules.finance.roles).sort(), [
      "accountant",
      "admin",
      "member",
    ]);
    assert.equal(
      (
        await request(
          "platform",
          `/admin/users/${uid.publisher}`,
          await grants("publisher", { finance: "reviewer" }),
          "admin",
          "PATCH",
        )
      ).status,
      400,
    );
  });
  await t.test(
    "财务和审核账号不能新建，申请权限撤销后不能继续编辑提交",
    async () => {
      for (const as of ["admin", "carol", "bob"])
        assert.equal(
          (await financeRequest("/expenses", expenseData(), as)).status,
          403,
        );
      const eid = await expense();
      await ok(
        "platform",
        `/admin/users/${uid.alice}`,
        await grants("alice", { finance: "accountant" }),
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
        assert.ok(
          !(
            await ok("finance", "/bootstrap", undefined, "alice")
          ).expenses.some((e: any) => e.id === eid),
        );
      } finally {
        await ok(
          "platform",
          `/admin/users/${uid.alice}`,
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
  await t.test("历史未归类凭证只允许本人在草稿中关联到本单明细", async () => {
    const eid = await expense();
    const item = (await financeDetail(eid)).items[0];
    const receipt = await ok(
      "finance",
      `/expenses/${eid}/items/${item.id}/receipts`,
      fileForm(),
      "alice",
    );
    await dbs.finance.run(
      "UPDATE receipts SET expense_item_id=NULL WHERE id=?",
      [receipt.id],
    );
    const path = `/receipts/${receipt.id}/assign`;
    const foreign = (await financeDetail(await expense())).items[0];
    assert.equal(
      (await financeRequest(path, { expense_item_id: foreign.id }, "alice"))
        .status,
      404,
    );
    for (const as of ["admin", "bob", "publisher"])
      assert.equal(
        (await financeRequest(path, { expense_item_id: item.id }, as)).status,
        403,
      );
    const version = await financeVersion(path);
    for (const headers of [
      {},
      { "If-Match": "bad" },
      { "If-Match": "0" },
    ] as Record<string, string>[])
      assert.ok(
        [428, 409].includes(
          (
            await request(
              "finance",
              path,
              { expense_item_id: item.id },
              "alice",
              "POST",
              headers,
            )
          ).status,
        ),
      );
    assert.deepEqual(await financeVersion(path), version);
    await ok("finance", path, { expense_item_id: item.id }, "alice");
    assert.equal(
      (await financeDetail(eid)).receipts[0].expense_item_id,
      item.id,
    );
    assert.equal(
      (await financeRequest(path, { expense_item_id: item.id }, "alice"))
        .status,
      409,
    );
  });
  await t.test("首页财务待办严格按本人及职责计数", async () => {
    for (const as of ["alice", "admin", "bob"]) {
      const summary = await ok("finance", "/summary", undefined, as);
      const list = (await ok("finance", "/bootstrap", undefined, as)).expenses;
      assert.equal(
        summary.mine,
        list.filter(
          (e: any) =>
            as === "alice" &&
            e.applicant_id === uid[as] &&
            ["draft", "supplement"].includes(e.status),
        ).length,
      );
      assert.equal(
        summary.confirmation,
        list.filter(
          (e: any) =>
            as === "alice" &&
            e.applicant_id === uid[as] &&
            e.status === "posted",
        ).length,
      );
      assert.equal(
        summary.review,
        as === "admin"
          ? list.filter(
              (e: any) =>
                e.applicant_id !== uid[as] && e.status === "submitted",
            ).length
          : 0,
      );
      assert.equal(
        summary.posting,
        as === "bob"
          ? list.filter(
              (e: any) => e.applicant_id !== uid[as] && e.status === "approved",
            ).length
          : 0,
      );
    }
  });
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
        base + "/api/" + module + "/v1/files/" + file.id + "/content";
      const original = await fetch(route + "?download=1", {
        headers: { Cookie: cookies.admin },
      });
      assert.equal(original.status, 200);
      assert.deepEqual(Buffer.from(await original.arrayBuffer()), bytes);
      const preview = await fetch(route + "?preview=1", {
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
    "撤销模块权限立即阻止访问和新分配，管理员移交待验收任务后重新提交",
    async () => {
      const tid = await daily();
      await dailyAction(tid, "start");
      await dailyAction(tid, "submit");
      await ok(
        "platform",
        "/admin/users/" + uid.carol,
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
        "/admin/users/" + uid.carol,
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
      const member = await grants("alice", {});
      await ok(
        "platform",
        "/admin/users/" + uid.alice,
        { ...member, active: false },
        "admin",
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
          "/admin/users/" + uid.alice,
          member,
          "admin",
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
          await dbs["task-center"].rows(
            "SHOW COLUMNS FROM tasks LIKE 'project_id'",
          )
        ).length,
        0,
      );
    },
  );
  await t.test(
    "办公入口待办汇总与实际分配一致，历史终态不计入待执行",
    async () => {
      for (const as of ["alice", "bob", "carol"]) {
        const data = await ok("task-center", "/bootstrap", undefined, as),
          summary = await ok("task-center", "/summary", undefined, as);
        assert.equal(
          summary.execution,
          data.tasks.filter(
            (x: any) =>
              x.owner_id === uid[as] && ["todo", "doing"].includes(x.status),
          ).length,
        );
        assert.equal(
          summary.review,
          data.tasks.filter(
            (x: any) => x.reviewer_id === uid[as] && x.status === "review",
          ).length,
        );
      }
    },
  );
  await t.test(
    "任务中心停止时其余模块和平台正常，恢复后继续读取任务",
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
