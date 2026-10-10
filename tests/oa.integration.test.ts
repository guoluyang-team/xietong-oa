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
  reviewer_id: uid.carol,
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
  await ok("finance", "/expenses/" + eid + "/receipts", fileForm(), as);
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
              ? "reviewer"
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

test("智慧财务：报销、审核、记账与冲销", async (t) => {
  await t.test("金额十进制精确汇总，支持多个明细且不可自审", async () => {
    const eid = await expense(),
      e = await ok("finance", "/expenses/" + eid, undefined, "alice");
    assert.equal(e.total, "0.30");
    assert.equal(e.items.length, 2);
    assert.equal(
      (
        await financeRequest(
          "/expenses",
          expenseData({ reviewer_id: uid.alice }),
          "alice",
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await financeRequest(
          "/expenses",
          expenseData({ reviewer_id: uid.bob }),
          "alice",
        )
      ).status,
      400,
    );
    assert.equal(
      (await financeRequest("/expenses/" + eid, undefined, "outsider")).status,
      403,
    );
  });
  for (const amount of ["-1", "0", "1.001", "NaN", "1e3", "100000000", ""])
    await t.test("拒绝非法金额 " + JSON.stringify(amount), async () => {
      assert.equal(
        (
          await financeRequest(
            "/expenses",
            expenseData({
              items: [
                {
                  category_id: category,
                  expense_date: "2026-01-01",
                  description: "材料",
                  amount,
                },
              ],
            }),
            "alice",
          )
        ).status,
        400,
      );
    });
  await t.test("日期无效或未来费用不能保存", async () => {
    for (const day of ["2026-02-30", "2099-01-01"])
      assert.equal(
        (
          await financeRequest(
            "/expenses",
            expenseData({
              items: [
                {
                  category_id: category,
                  expense_date: day,
                  description: "费用",
                  amount: "1.00",
                },
              ],
            }),
            "alice",
          )
        ).status,
        400,
      );
  });
  await t.test("必须有凭证才能提交；提交后锁定金额与附件", async () => {
    const eid = await expense();
    assert.equal(
      (await financeRequest("/expenses/" + eid + "/submit", {}, "alice"))
        .status,
      400,
    );
    await submitExpense(eid);
    assert.equal(
      (
        await financeRequest(
          "/expenses/" + eid,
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
          "/expenses/" + eid + "/receipts",
          fileForm(),
          "alice",
        )
      ).status,
      409,
    );
    const e = await ok("finance", "/expenses/" + eid, undefined, "alice");
    assert.equal(
      (
        await financeRequest(
          "/receipts/" + e.receipts[0].id,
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
          "/receipts/" + e.receipts[0].id + "/content",
          undefined,
          "outsider",
        )
      ).status,
      403,
    );
  });
  await t.test(
    "仅指定审核人可审核，退回必须填写原因且可修改再提交",
    async () => {
      const eid = await expense();
      await submitExpense(eid);
      assert.equal(
        (
          await financeRequest(
            "/expenses/" + eid + "/review",
            { approve: true },
            "admin",
          )
        ).status,
        403,
      );
      assert.equal(
        (
          await financeRequest(
            "/expenses/" + eid + "/review",
            { approve: false },
            "carol",
          )
        ).status,
        400,
      );
      await ok(
        "finance",
        "/expenses/" + eid + "/review",
        { approve: false, note: "补充用途" },
        "carol",
      );
      await ok(
        "finance",
        "/expenses/" + eid,
        expenseData({ title: "补充用途后的报销" }),
        "alice",
        "PATCH",
      );
      await ok("finance", "/expenses/" + eid + "/submit", {}, "alice");
      await ok(
        "finance",
        "/expenses/" + eid + "/review",
        { approve: true },
        "carol",
      );
      assert.equal(
        (await ok("finance", "/expenses/" + eid, undefined, "alice")).status,
        "approved",
      );
    },
  );
  await t.test("申请人可以撤回待审申请；已通过申请不可撤回", async () => {
    const eid = await expense();
    await submitExpense(eid);
    await ok("finance", "/expenses/" + eid + "/withdraw", {}, "alice");
    assert.equal(
      (await ok("finance", "/expenses/" + eid, undefined, "alice")).status,
      "draft",
    );
    await ok("finance", "/expenses/" + eid + "/submit", {}, "alice");
    await ok(
      "finance",
      "/expenses/" + eid + "/review",
      { approve: true },
      "carol",
    );
    assert.equal(
      (await financeRequest("/expenses/" + eid + "/withdraw", {}, "alice"))
        .status,
      409,
    );
  });
  await t.test("并发审核仅允许一个结果，不会重复产生审核记录", async () => {
    const eid = await expense();
    await submitExpense(eid);
    const headers = await financeVersion("/expenses/" + eid);
    const r = await Promise.all([
      financeRequest(
        "/expenses/" + eid + "/review",
        { approve: true },
        "carol",
        "POST",
        headers,
      ),
      financeRequest(
        "/expenses/" + eid + "/review",
        { approve: false, note: "退回" },
        "carol",
        "POST",
        headers,
      ),
    ]);
    assert.deepEqual(r.map((x) => x.status).sort(), [200, 409]);
    assert.equal(
      (
        await dbs.finance.rows(
          "SELECT id FROM expense_history WHERE expense_id=? AND action IN ('审核通过','退回修改')",
          [eid],
        )
      ).length,
      1,
    );
  });
  await t.test("只有财务角色能记账，审批通过是前置条件", async () => {
    const draft = await expense();
    assert.equal(
      (
        await financeRequest(
          "/expenses/" + draft + "/post",
          { posting_date: "2026-01-02" },
          "bob",
        )
      ).status,
      403,
    );
    const eid = await approvedExpense();
    assert.equal(
      (
        await financeRequest(
          "/expenses/" + eid + "/post",
          { posting_date: "2026-01-02" },
          "carol",
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await financeRequest(
          "/expenses/" + eid + "/post",
          { posting_date: "2099-01-01" },
          "bob",
        )
      ).status,
      400,
    );
    await ok(
      "finance",
      "/expenses/" + eid + "/post",
      { posting_date: "2026-01-02" },
      "bob",
    );
    assert.equal(
      (
        await financeRequest(
          "/expenses/" + eid,
          expenseData(),
          "alice",
          "PATCH",
        )
      ).status,
      409,
    );
  });
  await t.test(
    "并发记账只产生一笔台账，冲销保留原账且只能冲销一次",
    async () => {
      const eid = await approvedExpense(),
        headers = await financeVersion("/expenses/" + eid),
        r = await Promise.all([
          financeRequest(
            "/expenses/" + eid + "/post",
            { posting_date: "2026-01-03" },
            "bob",
            "POST",
            headers,
          ),
          financeRequest(
            "/expenses/" + eid + "/post",
            { posting_date: "2026-01-03" },
            "bob",
            "POST",
            headers,
          ),
        ]);
      assert.deepEqual(r.map((x) => x.status).sort(), [200, 409]);
      assert.equal(
        (
          await financeRequest(
            "/expenses/" + eid + "/reverse",
            { posting_date: "2026-01-04", reason: "" },
            "bob",
          )
        ).status,
        400,
      );
      assert.equal(
        (
          await financeRequest(
            "/expenses/" + eid + "/reverse",
            { posting_date: "2026-01-02", reason: "错误" },
            "bob",
          )
        ).status,
        400,
      );
      await ok(
        "finance",
        "/expenses/" + eid + "/reverse",
        { posting_date: "2026-01-04", reason: "重复登记，冲销更正" },
        "bob",
      );
      assert.equal(
        (
          await financeRequest(
            "/expenses/" + eid + "/reverse",
            { posting_date: "2026-01-04", reason: "重复" },
            "bob",
          )
        ).status,
        409,
      );
      const entries = await dbs.finance.rows(
        "SELECT * FROM ledger WHERE expense_id=?",
        [eid],
      );
      assert.equal(entries.length, 2);
      assert.deepEqual(entries.map((e: any) => e.amount).sort(), [
        "-0.30",
        "0.30",
      ]);
      await assert.rejects(
        dbs.finance.run("UPDATE ledger SET amount=2 WHERE expense_id=?", [eid]),
        /immutable/,
      );
      await assert.rejects(
        dbs.finance.run("DELETE FROM ledger WHERE expense_id=?", [eid]),
        /immutable/,
      );
    },
  );
  await t.test("费用类别停用不影响历史明细，但禁止用于新报销", async () => {
    await ok(
      "finance",
      "/categories/" + category,
      { name: "试验材料", active: false },
      "admin",
      "PATCH",
    );
    assert.equal(
      (await financeRequest("/expenses", expenseData(), "alice")).status,
      400,
    );
    const historic = await dbs.finance.one(
      "SELECT category_name FROM expense_items WHERE category_id=?",
      [category],
    );
    assert.equal(historic.category_name, "材料费");
    await ok(
      "finance",
      "/categories/" + category,
      { name: "材料费", active: true },
      "admin",
      "PATCH",
    );
  });
  await t.test("项目关联通过项目 API 校验权限，不可猜测他人项目", async () => {
    const eid = await expense({ project_id: projectId });
    assert.equal(
      (await ok("finance", "/expenses/" + eid, undefined, "alice"))
        .project_name,
      "OA 集成验证项目",
    );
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
      "platform",
      "/admin/users/" + uid.alice,
      await grants("alice", { project: null }),
      "admin",
      "PATCH",
    );
    assert.equal(
      (
        await financeRequest(
          "/expenses",
          expenseData({ project_id: projectId }),
          "alice",
        )
      ).status,
      403,
    );
    assert.ok(await expense({}, "alice"));
    await ok(
      "platform",
      "/admin/users/" + uid.alice,
      await grants("alice", { project: "member" }),
      "admin",
      "PATCH",
    );
  });
  await t.test("台账按日期、类别和人员筛选，金额净额与明细一致", async () => {
    assert.equal(
      (await financeRequest("/ledger", undefined, "alice")).status,
      403,
    );
    const ledger = await ok(
      "finance",
      "/ledger?from=2026-01-03&to=2026-01-04&category_id=" +
        category +
        "&applicant_id=" +
        uid.alice,
      undefined,
      "bob",
    );
    assert.equal(ledger.entries.length, 4);
    assert.equal(ledger.total, "0.00");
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
    const csv = await financeRequest("/ledger?format=csv", undefined, "bob");
    assert.equal(csv.status, 200);
    assert.match(csv.body, /记账日期/);
    assert.match(csv.body, /冲销/);
  });
  await t.test("草稿可以作废，已记账记录不能作废", async () => {
    const eid = await expense();
    await ok("finance", "/expenses/" + eid + "/cancel", {}, "alice");
    assert.equal(
      (await financeRequest("/expenses/" + eid + "/submit", {}, "alice"))
        .status,
      409,
    );
  });
  await t.test("撤销审核角色后不能审核已经分配的申请", async () => {
    const eid = await expense();
    await submitExpense(eid);
    await ok(
      "platform",
      "/admin/users/" + uid.carol,
      await grants("carol", { finance: "member" }),
      "admin",
      "PATCH",
    );
    assert.equal(
      (
        await financeRequest(
          "/expenses/" + eid + "/review",
          { approve: true },
          "carol",
        )
      ).status,
      403,
    );
    await ok(
      "platform",
      "/admin/users/" + uid.carol,
      await grants("carol", { finance: "reviewer" }),
      "admin",
      "PATCH",
    );
  });
});

test("财务重构：权限边界、版本协议与异常处理", async (t) => {
  await t.test("他人草稿和作废单在列表、详情及凭证中均不可见", async () => {
    const eid = await expense();
    const receipt = await ok(
      "finance",
      "/expenses/" + eid + "/receipts",
      fileForm(),
      "alice",
    );
    const privateToOwner = async () => {
      for (const as of ["admin", "bob", "carol", "outsider"]) {
        assert.ok(
          !(await ok("finance", "/bootstrap", undefined, as)).expenses.some(
            (e: any) => e.id === eid,
          ),
        );
        assert.equal(
          (await request("finance", "/expenses/" + eid, undefined, as)).status,
          403,
        );
        assert.equal(
          (
            await request(
              "finance",
              "/receipts/" + receipt.id + "/content",
              undefined,
              as,
            )
          ).status,
          403,
        );
      }
      assert.equal(
        (await request("finance", "/expenses/" + eid, undefined, "alice"))
          .status,
        200,
      );
    };
    await privateToOwner();
    await ok("finance", "/expenses/" + eid + "/submit", {}, "alice");
    for (const as of ["admin", "bob", "carol"])
      assert.equal(
        (await request("finance", "/expenses/" + eid, undefined, as)).status,
        200,
      );
    await ok("finance", "/expenses/" + eid + "/withdraw", {}, "alice");
    await privateToOwner();
    await ok("finance", "/expenses/" + eid + "/cancel", {}, "alice");
    await privateToOwner();
  });
  await t.test(
    "所有单据写入口都拒绝缺失、非法或过期版本且不产生记录",
    async () => {
      const check = async (
        path: string,
        body: any,
        as: string,
        method = "POST",
      ) => {
        const eid = path.startsWith("/expenses/")
          ? path.split("/")[2]
          : (
              await dbs.finance.one(
                "SELECT expense_id FROM receipts WHERE id=?",
                [path.split("/")[2]],
              )
            ).expense_id;
        const before = await financeVersion("/expenses/" + eid);
        assert.equal(
          (await request("finance", path, body, as, method)).status,
          428,
          path,
        );
        assert.equal(
          (
            await request("finance", path, body, as, method, {
              "If-Match": "bad",
            })
          ).status,
          428,
          path,
        );
        assert.equal(
          (
            await request("finance", path, body, as, method, {
              "If-Match": "0",
            })
          ).status,
          409,
          path,
        );
        assert.deepEqual(
          await financeVersion("/expenses/" + eid),
          before,
          path,
        );
      };
      const draft = await expense();
      const receipt = await ok(
        "finance",
        "/expenses/" + draft + "/receipts",
        fileForm(),
        "alice",
      );
      await check("/expenses/" + draft, expenseData(), "alice", "PATCH");
      await check("/expenses/" + draft + "/receipts", fileForm(), "alice");
      await check("/receipts/" + receipt.id, {}, "alice", "DELETE");
      await check("/expenses/" + draft + "/submit", {}, "alice");
      await check("/expenses/" + draft + "/cancel", {}, "alice");
      await ok("finance", "/expenses/" + draft + "/submit", {}, "alice");
      await check("/expenses/" + draft + "/withdraw", {}, "alice");
      await check("/expenses/" + draft + "/review", { approve: true }, "carol");
      await check(
        "/expenses/" + draft + "/reassign",
        { reviewer_id: uid.admin, reason: "审核移交" },
        "admin",
      );
      await ok(
        "finance",
        "/expenses/" + draft + "/review",
        { approve: true },
        "carol",
      );
      await check(
        "/expenses/" + draft + "/return",
        { reason: "核对原始单据" },
        "bob",
      );
      await check(
        "/expenses/" + draft + "/post",
        { posting_date: "2026-02-01" },
        "bob",
      );
      await ok(
        "finance",
        "/expenses/" + draft + "/post",
        { posting_date: "2026-02-01" },
        "bob",
      );
      await check(
        "/expenses/" + draft + "/reverse",
        { posting_date: "2026-02-02", reason: "更正" },
        "bob",
      );
    },
  );
  await t.test("财务退回必须说明原因，修改后须重新审核才能记账", async () => {
    const eid = await approvedExpense();
    const snapshot = await dbs.finance.one(
      "SELECT snapshot FROM expense_history WHERE expense_id=? AND action='提交审核'",
      [eid],
    );
    assert.equal(
      (
        await financeRequest(
          "/expenses/" + eid + "/return",
          { reason: " " },
          "bob",
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await financeRequest(
          "/expenses/" + eid + "/return",
          { reason: "补充" },
          "carol",
        )
      ).status,
      403,
    );
    await ok(
      "finance",
      "/expenses/" + eid + "/return",
      { reason: "用途与凭证不一致，请补充说明" },
      "bob",
    );
    const returned = await ok(
      "finance",
      "/expenses/" + eid,
      undefined,
      "alice",
    );
    assert.equal(returned.status, "rejected");
    assert.equal(returned.reviewed_at, null);
    assert.equal(returned.ledger.length, 0);
    assert.equal(
      (
        await financeRequest(
          "/expenses/" + eid + "/post",
          { posting_date: "2026-02-01" },
          "bob",
        )
      ).status,
      409,
    );
    await ok(
      "finance",
      "/expenses/" + eid,
      expenseData({ title: "补充说明后的材料费" }),
      "alice",
      "PATCH",
    );
    await ok("finance", "/expenses/" + eid + "/submit", {}, "alice");
    assert.equal(
      (
        await financeRequest(
          "/expenses/" + eid + "/post",
          { posting_date: "2026-02-01" },
          "bob",
        )
      ).status,
      409,
    );
    await ok(
      "finance",
      "/expenses/" + eid + "/review",
      { approve: true },
      "carol",
    );
    await ok(
      "finance",
      "/expenses/" + eid + "/post",
      { posting_date: "2026-02-01" },
      "bob",
    );
    assert.equal(
      (await ok("finance", "/expenses/" + eid, undefined, "alice")).status,
      "posted",
    );
    const snapshots = await dbs.finance.rows(
      "SELECT snapshot FROM expense_history WHERE expense_id=? AND action='提交审核' ORDER BY sequence",
      [eid],
    );
    assert.equal(snapshots.length, 2);
    assert.deepEqual(snapshots[0], snapshot);
    assert.equal(snapshots[1].snapshot.title, "补充说明后的材料费");
  });
  await t.test(
    "审核人员失效可移交，新审核人独立处理并保留原提交快照",
    async () => {
      const eid = await expense();
      await submitExpense(eid);
      const original = await dbs.finance.one(
        "SELECT snapshot FROM expense_history WHERE expense_id=? AND action='提交审核'",
        [eid],
      );
      await ok(
        "platform",
        "/admin/users/" + uid.carol,
        await grants("carol", { finance: null }),
        "admin",
        "PATCH",
      );
      try {
        const row = (await ok("finance", "/bootstrap")).expenses.find(
          (e: any) => e.id === eid,
        );
        assert.equal(row.needs_reassignment, true);
        assert.equal(
          (
            await financeRequest(
              "/expenses/" + eid + "/review",
              { approve: true },
              "carol",
            )
          ).status,
          403,
        );
        assert.equal(
          (
            await financeRequest(
              "/expenses/" + eid + "/reassign",
              { reviewer_id: uid.admin, reason: "移交" },
              "bob",
            )
          ).status,
          403,
        );
        assert.equal(
          (
            await financeRequest(
              "/expenses/" + eid + "/reassign",
              { reviewer_id: uid.admin, reason: " " },
              "admin",
            )
          ).status,
          400,
        );
        for (const reviewer_id of [uid.carol, uid.alice, uid.bob]) {
          assert.equal(
            (
              await financeRequest(
                "/expenses/" + eid + "/reassign",
                { reviewer_id, reason: "移交" },
                "admin",
              )
            ).status,
            400,
          );
        }
        await ok(
          "finance",
          "/expenses/" + eid + "/reassign",
          { reviewer_id: uid.admin, reason: "原审核人已离岗" },
          "admin",
        );
        const assigned = await ok(
          "finance",
          "/expenses/" + eid,
          undefined,
          "alice",
        );
        assert.equal(assigned.reviewer_id, uid.admin);
        assert.equal(assigned.status, "submitted");
        assert.ok(
          assigned.history.some(
            (h: any) =>
              h.action === "移交审核" && h.note.includes("原审核人已离岗"),
          ),
        );
        assert.deepEqual(
          await dbs.finance.one(
            "SELECT snapshot FROM expense_history WHERE expense_id=? AND action='提交审核'",
            [eid],
          ),
          original,
        );
        await ok(
          "finance",
          "/expenses/" + eid + "/review",
          { approve: true },
          "admin",
        );
      } finally {
        await ok(
          "platform",
          "/admin/users/" + uid.carol,
          await grants("carol", { finance: "reviewer" }),
          "admin",
          "PATCH",
        );
      }
    },
  );
  await t.test("会计和财务管理员也不能记账、退回或冲销自己的报销", async () => {
    for (const as of ["bob", "admin"]) {
      const eid = await expense({}, as);
      await submitExpense(eid, as);
      await ok(
        "finance",
        "/expenses/" + eid + "/review",
        { approve: true },
        "carol",
      );
      assert.equal(
        (
          await financeRequest(
            "/expenses/" + eid + "/post",
            { posting_date: "2026-02-01" },
            as,
          )
        ).status,
        403,
      );
      assert.equal(
        (
          await financeRequest(
            "/expenses/" + eid + "/return",
            { reason: "更正" },
            as,
          )
        ).status,
        409,
      );
      const other = as === "bob" ? "admin" : "bob";
      await ok(
        "finance",
        "/expenses/" + eid + "/post",
        { posting_date: "2026-02-01" },
        other,
      );
      assert.equal(
        (
          await financeRequest(
            "/expenses/" + eid + "/reverse",
            { posting_date: "2026-02-02", reason: "更正" },
            as,
          )
        ).status,
        403,
      );
      await ok(
        "finance",
        "/expenses/" + eid + "/reverse",
        { posting_date: "2026-02-02", reason: "更正" },
        other,
      );
    }
  });
  await t.test(
    "两页并发修改连续三轮只接受一个版本，旧表单不能覆盖新内容",
    async () => {
      for (let round = 0; round < 3; round++) {
        const eid = await expense(),
          path = "/expenses/" + eid;
        const headers = await financeVersion(path);
        const results = await Promise.all(
          ["A", "B"].map((title) =>
            financeRequest(
              path,
              expenseData({ title: title + round }),
              "alice",
              "PATCH",
              headers,
            ),
          ),
        );
        assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
        const winner = results[0].status === 200 ? "A" : "B";
        let detail = await ok("finance", path, undefined, "alice");
        assert.equal(detail.title, winner + round);
        assert.equal(
          (
            await request(
              "finance",
              path + "/submit",
              {},
              "alice",
              "POST",
              headers,
            )
          ).status,
          409,
        );
        assert.equal(
          detail.revision,
          Math.max(
            ...(
              await dbs.finance.rows(
                "SELECT sequence FROM expense_history WHERE expense_id=?",
                [eid],
              )
            ).map((h: any) => h.sequence),
          ),
        );
        assert.equal(detail.history.length, 2);
        const version = await financeVersion(path);
        const race = await Promise.all([
          financeRequest(
            path + "/receipts",
            fileForm(),
            "alice",
            "POST",
            version,
          ),
          financeRequest(
            path,
            expenseData({ title: "附件并发校验" }),
            "alice",
            "PATCH",
            version,
          ),
        ]);
        assert.equal(
          race.filter((r) => r.status >= 200 && r.status < 300).length,
          1,
        );
        assert.equal(race.filter((r) => r.status === 409).length, 1);
        detail = await ok("finance", path, undefined, "alice");
        assert.equal(detail.history.length, 3);
        assert.equal(detail.receipts.length, race[0].status === 201 ? 1 : 0);
      }
    },
  );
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
