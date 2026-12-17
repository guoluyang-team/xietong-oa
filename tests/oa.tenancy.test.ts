import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, before } from "node:test";
import { inTeam } from "../packages/server/team-context.ts";
import { browserEnvironment } from "./browser-environment.ts";
const a = "10000000-0000-4000-8000-000000000001",
  b = "10000000-0000-4000-8000-000000000002";
let env: Awaited<ReturnType<typeof browserEnvironment>>,
  cookie: string,
  actor: string;
const modules = [
  "project",
  "library",
  "notices",
  "finance",
  "task-center",
  "seals",
  "feedback",
];
async function request(
  module: string,
  team: string,
  tail: string,
  body?: any,
  method = body ? "POST" : "GET",
) {
  const r = await env.request(env.base + `/api/${module}/v1/teams/${team}${tail}`, {
    method,
    headers: {
      Cookie: cookie,
      ...(body instanceof FormData
        ? {}
        : { "Content-Type": "application/json" }),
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
    body: r.headers.get("content-type")?.includes("application/json")
      ? await r.json()
      : await r.arrayBuffer(),
  };
}
before(async () => {
  env = await browserEnvironment();
  await env.seedTeam(b);
  const r = await env.request(env.base + "/api/platform/v1/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "admin@projectflow.local",
      password: process.env.DEMO_PASSWORD,
    }),
  });
  assert.equal(r.status, 200);
  cookie = r.headers.get("set-cookie")!.split(";")[0];
  actor = (
    await env.dbs.platform.one(
      "SELECT id FROM users WHERE email='admin@projectflow.local'",
    )
  ).id;
});
after(async () => await env?.stop());
for (const module of modules)
  test(`${module}: 同一账号获授权两个团队，所有表及列表仍严格隔离`, async () => {
    const db = env.dbs[module];
    const [tables] = await db.pool.query("SHOW TABLES");
    for (const table of (tables as any[]).map((r) =>
      String(Object.values(r)[0]),
    )) {
      for (const teamId of [a, b])
        await inTeam({ teamId, actorId: actor }, async () => {
          const rows = await db.rows(`SELECT * FROM ${table}`);
          assert.ok(
            rows.every((r: any) => r.team_id === teamId),
            `${module}.${table}`,
          );
          assert.equal(
            Number((await db.one(`SELECT COUNT(*) AS n FROM ${table}`)).n),
            rows.length,
          );
        });
    }
    const endpoint =
      module === "project"
        ? "/workspace"
        : module === "feedback"
          ? "/feedback"
          : "/bootstrap";
    for (const team of [a, b]) {
      const response = await request(module, team, endpoint);
      assert.equal(response.status, 200, JSON.stringify(response.body));
      function verify(value: any) {
        if (value && typeof value === "object") {
          if (value.team_id) assert.equal(value.team_id, team, module);
          Object.values(value).forEach(verify);
        }
      }
      verify(response.body);
    }
  });
test("跨团队详情、附件、预览、项目导出、聊天及变更均拒绝猜测其他团队 ID", async () => {
  const targets: [string, string, string, string?][] = [
    ["project", "SELECT id FROM projects LIMIT 1", "/projects/{id}/export"],
    ["project", "SELECT id FROM projects LIMIT 1", "/projects/{id}/chat"],
    ["project", "SELECT id FROM files LIMIT 1", "/files/{id}/content"],
    ["library", "SELECT id FROM files LIMIT 1", "/files/{id}/content"],
    [
      "notices",
      "SELECT id FROM notices WHERE status='published' LIMIT 1",
      "/notices/{id}",
    ],
    [
      "finance",
      "SELECT id FROM expenses WHERE status='submitted' LIMIT 1",
      "/expenses/{id}",
    ],
    [
      "finance",
      "SELECT r.id FROM receipts r JOIN expenses e ON e.id=r.expense_id WHERE e.status='submitted' LIMIT 1",
      "/receipts/{id}/content",
    ],
    [
      "finance",
      "SELECT id FROM payment_requests WHERE status='approved' LIMIT 1",
      "/payments/{id}",
    ],
    [
      "seals",
      "SELECT id FROM requests WHERE status='submitted' LIMIT 1",
      "/requests/{id}",
    ],
    ["task-center", "SELECT id FROM tasks LIMIT 1", "/tasks/{id}"],
    [
      "task-center",
      "SELECT id FROM attachments WHERE deleted_at IS NULL LIMIT 1",
      "/attachments/{id}/content",
    ],
    ["feedback", "SELECT id FROM feedback LIMIT 1", "/feedback/{id}"],
    [
      "feedback",
      "SELECT id FROM attachments WHERE feedback_id IS NOT NULL LIMIT 1",
      "/attachments/{id}/content",
    ],
  ];
  for (const [module, sql, route] of targets) {
    const row = await inTeam({ teamId: a, actorId: actor }, () =>
      env.dbs[module].one(sql),
    );
    assert.ok(row, module + sql);
    const tail = route.replace("{id}", row.id);
    assert.equal((await request(module, a, tail)).status, 200, module + tail);
    assert.ok(
      [403, 404].includes((await request(module, b, tail)).status),
      module + tail,
    );
    if (tail.endsWith("/content"))
      assert.ok(
        [403, 404].includes(
          (await request(module, b, tail + "?preview=1&download=1")).status,
        ),
      );
  }
  const folder = await inTeam({ teamId: a, actorId: actor }, () =>
    env.dbs.library.one("SELECT id FROM folders LIMIT 1"),
  );
  assert.equal(
    (
      await request(
        "library",
        b,
        `/folders/${folder.id}`,
        { name: "跨队修改", restricted: false },
        "PATCH",
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await request("library", a, "/folders", {
        name: "正文伪造",
        restricted: false,
        team_id: b,
      })
    ).status,
    400,
  );
});
test("暂存附件和幂等请求键按团队隔离，同一账号不可跨团队绑定", async () => {
  const file = new FormData();
  file.set("file", new Blob(["甲团队暂存附件"]), "private.txt");
  const upload = await request("feedback", a, "/attachments", file);
  assert.equal(upload.status, 201);
  const key = randomUUID(),
    payload = {
      type: "suggestion",
      scope: "platform",
      title: "跨队附件测试",
      description: "隔离校验",
      request_key: key,
      attachment_ids: [upload.body.id],
    };
  assert.equal(
    (await request("feedback", b, "/feedback", payload)).status,
    409,
  );
  const left = await request("feedback", a, "/feedback", payload);
  assert.equal(left.status, 201);
  const right = await request("feedback", b, "/feedback", {
    ...payload,
    title: "同键不同团队",
    attachment_ids: [],
  });
  assert.equal(right.status, 201);
  assert.notEqual(left.body.id, right.body.id);
  const saved = await inTeam({ teamId: a, actorId: actor }, () =>
    env.dbs.feedback.one(
      "SELECT feedback_id,object_key FROM attachments WHERE id=?",
      [upload.body.id],
    ),
  );
  assert.equal(saved.feedback_id, left.body.id);
  assert.ok(saved.object_key.startsWith(`feedback/teams/${a}/`));
});
test("全部业务复合外键在实际数据库拒绝绑定另一团队父记录", async () => {
  let checked = 0;
  for (const module of modules) {
    const db = env.dbs[module];
    const [refs] = await db.pool.query(
      "SELECT TABLE_NAME,CONSTRAINT_NAME,COLUMN_NAME,REFERENCED_TABLE_NAME,REFERENCED_COLUMN_NAME,ORDINAL_POSITION FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL ORDER BY TABLE_NAME,CONSTRAINT_NAME,ORDINAL_POSITION",
    );
    const groups = new Map<string, any[]>();
    for (const ref of refs as any[]) {
      const key = ref.TABLE_NAME + "/" + ref.CONSTRAINT_NAME;
      groups.set(key, [...(groups.get(key) || []), ref]);
    }
    for (const fk of groups.values()) {
      assert.equal(fk[0].COLUMN_NAME, "team_id");
      assert.equal(fk[0].REFERENCED_COLUMN_NAME, "team_id");
      const table = fk[0].TABLE_NAME,
        parent = fk[0].REFERENCED_TABLE_NAME;
      const row = await inTeam({ teamId: b, actorId: actor }, () =>
        db.one(`SELECT * FROM ${table} LIMIT 1`),
      );
      const target = await inTeam({ teamId: a, actorId: actor }, () =>
        db.one(`SELECT * FROM ${parent} LIMIT 1`),
      );
      if (!row || !target) continue;
      const [cols] = await db.pool.query(`SHOW COLUMNS FROM ${table}`);
      const value = { ...row };
      delete value.team_id;
      if (value.id) value.id = randomUUID();
      if (value.object_key)
        value.object_key = `${module}/teams/${b}/fk-probe/${randomUUID()}`;
      if (value.code) value.code = "PROBE-" + randomUUID().slice(0, 25);
      if (value.request_key) value.request_key = randomUUID();
      for (const [key, v] of Object.entries(value))
        if (v && typeof v === "object") value[key] = JSON.stringify(v);
      for (const c of cols as any[])
        if (c.Extra.includes("auto_increment")) delete value[c.Field];
      for (const ref of fk.slice(1))
        value[ref.COLUMN_NAME] = target[ref.REFERENCED_COLUMN_NAME];
      const keys = Object.keys(value),
        sql = `INSERT INTO ${table} (${keys.join(",")}) VALUES(${keys.map(() => "?").join(",")})`;
      // Immutable-template insertion triggers may reject before FK validation, which also preserves the boundary.
      await assert.rejects(
        inTeam({ teamId: b, actorId: actor }, () =>
          db.run(
            sql,
            keys.map((k) => value[k]),
          ),
        ),
        (e: any) =>
          ["ER_NO_REFERENCED_ROW_2", "ER_BAD_NULL_ERROR"].includes(e.code),
        module + "/" + table,
      );
      checked++;
    }
  }
  assert.ok(checked >= 35, `仅覆盖 ${checked} 组外键`);
});
