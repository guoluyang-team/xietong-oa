import { exposeTelemetry } from "../../../packages/server/telemetry.ts";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { assert, id, textField } from "../../../packages/server/core.ts";
import {
  contentType,
  sendObject,
  upload,
  uploadName,
} from "../../../packages/server/files.ts";
import { createHttpApp, finishHttp } from "../../../packages/server/http.ts";
import {
  authenticate,
  checkPeople,
  directory,
  identity,
} from "../../../packages/server/identity.ts";
import {
  personName,
  sendRecord,
} from "../../../packages/server/record-export.ts";
import {
  deleteObject,
  initStorage,
  putObject,
} from "../../../packages/server/storage.ts";
import { teamObjectKey } from "../../../packages/server/team-context.ts";
import release from "../package.json";
import { one, rows, run, transaction, type DB } from "./db.ts";
export const app = createHttpApp(),
  base = "/api/notices/v1/teams/:teamId";
const publisher = () => ["admin", "publisher"].includes(identity().role);
const manages = (n: any) =>
  identity().role === "admin" ||
  (identity().role === "publisher" && n.author_id === identity().id);
exposeTelemetry(app, "notices", release.version, () => one("SELECT 1"), true);
app.get("/health", async (_req, res) => {
  await one("SELECT 1");
  res.json({
    ok: true,
    module: "notices",
    version: release.version,
    api_version: 1,
  });
});
app.use(base, authenticate("notices"));
async function access(nid: string, db?: DB, manage = false) {
  const n = await one(
    "SELECT * FROM notices WHERE id=?" + (manage ? " FOR UPDATE" : ""),
    [nid],
    db,
  );
  assert(n, "公告不存在", 404);
  if (manage) assert(manages(n), "无权管理此公告", 403);
  else if (!manages(n))
    assert(
      n.status === "published" &&
        (n.audience === "all" ||
          (await one(
            "SELECT 1 FROM recipients WHERE notice_id=? AND user_id=?",
            [nid, identity().id],
            db,
          ))),
      "公告不存在或没有阅读权限",
      404,
    );
  return n;
}
async function editable(nid: string, db: DB) {
  const n = await access(nid, db, true);
  assert(n.status !== "published", "已发布的公告须先撤回才能编辑", 409);
  return n;
}
const schema = z
  .object({
    title: textField(160),
    body: textField(30000),
    audience: z.enum(["all", "selected"]),
    user_ids: z.array(z.uuid()).max(200).default([]),
    pinned: z.boolean().default(false),
  })
  .strict();
async function saveRecipients(
  db: DB,
  nid: string,
  data: z.infer<typeof schema>,
) {
  const ids = [...new Set(data.user_ids)];
  checkPeople(ids);
  assert(data.audience !== "selected" || ids.length, "请选择至少一位阅读人");
  await run("DELETE FROM recipients WHERE notice_id=?", [nid], db);
  if (data.audience === "selected")
    for (const uid of ids)
      await run(
        "INSERT INTO recipients(notice_id,user_id) VALUES(?,?)",
        [nid, uid],
        db,
      );
}
async function audit(db: DB, nid: string, action: string) {
  await run(
    "INSERT INTO audit_log(id,notice_id,actor_id,action) VALUES(?,?,?,?)",
    [id(), nid, identity().id, action],
    db,
  );
}
app.get(base + "/bootstrap", async (_req, res) => {
  const notices = await rows(
    `SELECT n.*,r.read_at FROM notices n LEFT JOIN readings r ON r.notice_id=n.id AND r.revision=n.revision AND r.user_id=? WHERE (n.status='published' AND (n.audience='all' OR EXISTS(SELECT 1 FROM recipients x WHERE x.notice_id=n.id AND x.user_id=?))) OR ?='admin' OR (?='publisher' AND n.author_id=?) ORDER BY n.pinned DESC,n.published_at DESC,n.created_at DESC`,
    [
      identity().id,
      identity().id,
      identity().role,
      identity().role,
      identity().id,
    ],
  );
  res.json({
    user: identity(),
    users: publisher() ? directory() : [],
    notices: notices.map(({ body, ...n }) => ({
      ...n,
      excerpt: body.slice(0, 140),
      can_manage: manages(n),
    })),
  });
});
app.get(base + "/notices/:id", async (req, res) => {
  const n = await access(req.params.id as string),
    recipients = await rows(
      "SELECT user_id FROM recipients WHERE notice_id=?",
      [n.id],
    );
  const attachments = await rows(
    "SELECT id,name,size,mime_type FROM attachments WHERE notice_id=?",
    [n.id],
  );
  const read = await one(
    "SELECT read_at FROM readings WHERE notice_id=? AND revision=? AND user_id=?",
    [n.id, n.revision, identity().id],
  );
  const readers = manages(n)
    ? await rows(
        "SELECT user_id,read_at FROM readings WHERE notice_id=? AND revision=?",
        [n.id, n.revision],
      )
    : [];
  const audience = manages(n)
    ? directory()
        .filter(
          (u) =>
            u.active &&
            (n.audience === "all" ||
              recipients.some((r) => r.user_id === u.id)),
        )
        .map((u) => ({ id: u.id, name: u.name }))
    : [];
  if (req.query.format) {
    await sendRecord(
      req,
      res,
      {
        title: n.title,
        fields: {
          状态: (
            { draft: "草稿", published: "已发布", withdrawn: "已撤回" } as any
          )[n.status],
          发布人: personName(n.author_id),
          正文: n.body,
          发布时间: n.published_at,
        },
        sections: manages(n)
          ? [
              {
                title: "阅读记录",
                rows: readers.map((r) => ({
                  成员: personName(r.user_id),
                  阅读时间: r.read_at,
                })),
              },
            ]
          : [],
      },
      await rows(
        "SELECT name,object_key FROM attachments WHERE notice_id=? ORDER BY created_at,id",
        [n.id],
      ),
    );
    return;
  }
  res.json({
    ...n,
    read_at: read?.read_at,
    can_manage: manages(n),
    user_ids: manages(n) ? recipients.map((r) => r.user_id) : [],
    attachments,
    readers,
    audience_users: audience,
  });
});
app.post(base + "/notices", async (req, res) => {
  assert(publisher(), "没有公告发布权限", 403);
  const data = schema.parse(req.body),
    nid = id();
  await transaction(async (db) => {
    await run(
      "INSERT INTO notices(id,title,body,author_id,audience,pinned) VALUES(?,?,?,?,?,?)",
      [nid, data.title, data.body, identity().id, data.audience, data.pinned],
      db,
    );
    await saveRecipients(db, nid, data);
    await audit(db, nid, "创建草稿");
  });
  res.status(201).json({ id: nid });
});
app.patch(base + "/notices/:id", async (req, res) => {
  const data = schema.parse(req.body);
  await transaction(async (db) => {
    await editable(req.params.id as string, db);
    await run(
      "UPDATE notices SET title=?,body=?,audience=?,pinned=? WHERE id=?",
      [data.title, data.body, data.audience, data.pinned, req.params.id],
      db,
    );
    await saveRecipients(db, req.params.id as string, data);
    await audit(db, req.params.id as string, "编辑草稿");
  });
  res.json({ ok: true });
});
app.post(base + "/notices/:id/publish", async (req, res) => {
  await transaction(async (db) => {
    const n = await editable(req.params.id as string, db),
      recipients = await rows(
        "SELECT user_id FROM recipients WHERE notice_id=?",
        [n.id],
        db,
      );
    if (n.audience === "selected") {
      assert(recipients.length, "请选择阅读人");
      checkPeople(recipients.map((r) => r.user_id));
    }
    await run(
      "UPDATE notices SET status='published',revision=revision+1,published_at=NOW() WHERE id=?",
      [n.id],
      db,
    );
    const attachments = await rows(
      "SELECT id,name,object_key,mime_type,size FROM attachments WHERE notice_id=?",
      [n.id],
      db,
    );
    await run(
      "INSERT INTO publications(notice_id,revision,snapshot,actor_id) VALUES(?,?,?,?)",
      [
        n.id,
        n.revision + 1,
        JSON.stringify({ ...n, recipients, attachments }),
        identity().id,
      ],
      db,
    );
    await audit(db, n.id, "发布公告");
  });
  res.json({ ok: true });
});
app.post(base + "/notices/:id/withdraw", async (req, res) => {
  await transaction(async (db) => {
    const n = await access(req.params.id as string, db, true);
    assert(n.status === "published", "只有已发布公告可以撤回", 409);
    await run("UPDATE notices SET status='withdrawn' WHERE id=?", [n.id], db);
    await audit(db, n.id, "撤回公告");
  });
  res.json({ ok: true });
});
app.post(base + "/notices/:id/read", async (req, res) => {
  const { revision } = z
    .object({ revision: z.number().int().positive() })
    .strict()
    .parse(req.body);
  await transaction(async (db) => {
    await one(
      "SELECT id FROM notices WHERE id=? FOR UPDATE",
      [req.params.id],
      db,
    );
    const n = await access(req.params.id as string, db);
    assert(
      n.status === "published" && n.revision === revision,
      "公告已更新，请重新打开",
      409,
    );
    await run(
      "INSERT IGNORE INTO readings(notice_id,revision,user_id) VALUES(?,?,?)",
      [n.id, revision, identity().id],
      db,
    );
  });
  res.json({ ok: true });
});
app.post(
  base + "/notices/:id/attachments",
  upload.single("file"),
  async (req, res) => {
    assert(req.file, "请选择附件");
    const aid = id(),
      name = uploadName(req.file),
      key = teamObjectKey("notices", `${req.params.id}/${aid}/${name}`);
    let stored = false;
    try {
      await transaction(async (db) => {
        const n = await editable(req.params.id as string, db);
        const count = await one(
          "SELECT COUNT(*) AS n FROM attachments WHERE notice_id=?",
          [n.id],
          db,
        );
        assert(count.n < 10, "每份公告最多 10 个附件");
        await putObject(key, req.file!.buffer, contentType(name));
        stored = true;
        await run(
          "INSERT INTO attachments(id,notice_id,name,object_key,mime_type,size) VALUES(?,?,?,?,?,?)",
          [aid, n.id, name, key, contentType(name), req.file!.size],
          db,
        );
      });
    } catch (e) {
      if (stored) await deleteObject(key).catch(() => {});
      throw e;
    }
    res.status(201).json({ id: aid });
  },
);
app.delete(base + "/attachments/:id", async (req, res) => {
  await transaction(async (db) => {
    const f = await one(
      "SELECT * FROM attachments WHERE id=?",
      [req.params.id],
      db,
    );
    assert(f, "附件不存在", 404);
    await editable(f.notice_id, db);
    await run("DELETE FROM attachments WHERE id=?", [f.id], db);
  });
  res.json({ ok: true });
});
app.get(base + "/attachments/:id/content", async (req, res) => {
  const f = await one("SELECT * FROM attachments WHERE id=?", [req.params.id]);
  assert(f, "附件不存在", 404);
  await access(f.notice_id);
  await sendObject(
    res,
    f.object_key,
    f.name,
    f.mime_type,
    req.query.download === "1",
  );
});
finishHttp(app);
if (process.argv[1] === fileURLToPath(import.meta.url))
  void (async () => {
    await initStorage();
    app.listen(
      Number(process.env.PORT || 3005),
      process.env.HOST || "127.0.0.1",
      () => console.log("通知公告服务已启动"),
    );
  })();
