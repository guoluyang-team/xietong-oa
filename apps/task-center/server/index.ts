import { exposeTelemetry } from "../../../packages/server/telemetry.ts";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import {
  assert,
  date,
  id,
  localDay,
  textField,
} from "../../../packages/server/core.ts";
import {
  contentType,
  makePreview,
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
  historyRows,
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
  base = "/api/task-center/v1/teams/:teamId";
const admin = () => identity().role === "admin";
const manages = (t: any) => admin() || t.creator_id === identity().id;
const executes = (t: any) => t.owner_id === identity().id;
const accepts = (t: any) => t.reviewer_id === identity().id;
const ended = (t: any) => ["done", "cancelled"].includes(t.status);
const transferNeeded = (t: any) =>
  !ended(t) &&
  [t.owner_id, t.reviewer_id].some(
    (uid) => !directory().some((u) => u.id === uid && u.active),
  );
const permissions = (t: any) => ({
  manage: manages(t) && ["todo", "doing"].includes(t.status),
  execute: executes(t) && !ended(t),
  accept: accepts(t) && t.status === "review",
  cancel: manages(t) && ["todo", "doing"].includes(t.status),
  transfer: admin() && transferNeeded(t),
});
const safeTask = (t: any) => ({
  ...t,
  needs_transfer: transferNeeded(t),
  permissions: permissions(t),
});
exposeTelemetry(
  app,
  "task-center",
  release.version,
  () => one("SELECT 1"),
  true,
);
app.get("/health", async (_req, res) => {
  await one("SELECT 1");
  res.json({
    ok: true,
    module: "task-center",
    version: release.version,
    api_version: 1,
  });
});
app.use(base, authenticate("task-center"));
async function access(tid: string, db?: DB, lock = false) {
  const t = await one(
    "SELECT * FROM tasks WHERE id=?" + (lock ? " FOR UPDATE" : ""),
    [tid],
    db,
  );
  assert(t, "任务不存在", 404);
  assert(
    admin() ||
      [t.creator_id, t.owner_id, t.reviewer_id].includes(identity().id),
    "没有此任务的访问权限",
    403,
  );
  return t;
}
function mutable(t: any) {
  assert(
    ["todo", "doing"].includes(t.status),
    "待验收或已结束任务不能修改，请先撤回验收",
    409,
  );
}
function revision(t: any, value: number) {
  assert(t.revision === value, "任务已被更新，请重新打开后操作", 409);
}
async function audit(
  db: DB,
  tid: string,
  action: string,
  note = "",
  snapshot: any = null,
) {
  await run(
    "INSERT INTO history(id,task_id,actor_id,action,note,snapshot) VALUES(?,?,?,?,?,?)",
    [
      id(),
      tid,
      identity().id,
      action,
      note,
      snapshot ? JSON.stringify(snapshot) : null,
    ],
    db,
  );
}
async function bump(db: DB, tid: string) {
  await run(
    "UPDATE tasks SET revision=revision+1,updated_at=NOW() WHERE id=?",
    [tid],
    db,
  );
}
const input = z.object({
  title: textField(160),
  project_name: z.string().trim().max(160).default(""),
  description: z.string().trim().max(10000).default(""),
  owner_id: z.uuid(),
  reviewer_id: z.uuid(),
  start_date: date,
  due_date: date,
  priority: z.enum(["normal", "high", "urgent"]).default("normal"),
});
function validate(data: z.infer<typeof input>) {
  checkPeople([data.owner_id, data.reviewer_id]);
  assert(data.owner_id !== data.reviewer_id, "负责人和验收人必须是不同的人");
  assert(data.start_date <= data.due_date, "截止日期不能早于开始日期");
}
const version = z.object({ revision: z.number().int().positive() });
const actionSchema = version
  .extend({
    action: z.enum([
      "start",
      "submit",
      "withdraw",
      "approve",
      "reject",
      "cancel",
    ]),
    note: z.string().trim().max(2000).default(""),
  })
  .strict();
app.get(base + "/bootstrap", async (_req, res) => {
  const uid = identity().id;
  const tasks = await rows(
    `SELECT id,code,title,project_name,creator_id,owner_id,reviewer_id,start_date,due_date,priority,status,revision,created_at,updated_at,completed_at FROM tasks WHERE ?=1 OR creator_id=? OR owner_id=? OR reviewer_id=? ORDER BY created_at DESC,id`,
    [admin(), uid, uid, uid],
  );
  res.setHeader("Cache-Control", "no-store");
  res.json({
    user: identity(),
    users: directory(),
    tasks: tasks.map(safeTask),
    counts: {
      execution: tasks.filter(
        (t) => t.owner_id === uid && ["todo", "doing"].includes(t.status),
      ).length,
      review: tasks.filter(
        (t) => t.reviewer_id === uid && t.status === "review",
      ).length,
      transfer: tasks.filter(transferNeeded).length,
    },
  });
});
app.post(base + "/tasks", async (req, res) => {
  const data = input
    .extend({
      id: z.uuid().optional(),
      checklist: z.array(textField(300)).max(100).default([]),
    })
    .strict()
    .parse(req.body);
  validate(data);
  const tid = data.id || id();
  let existing = false;
  await transaction(async (db) => {
    const previous = await one(
      "SELECT id,creator_id FROM tasks WHERE id=? FOR UPDATE",
      [tid],
      db,
    );
    if (previous) {
      assert(previous.creator_id === identity().id, "任务创建标识冲突", 409);
      existing = true;
      return;
    }
    await run(
      "INSERT INTO tasks(id,code,title,project_name,description,creator_id,owner_id,reviewer_id,start_date,due_date,priority) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
      [
        tid,
        "RW-" +
          localDay().replaceAll("-", "") +
          "-" +
          tid.slice(0, 8).toUpperCase(),
        data.title,
        data.project_name,
        data.description,
        identity().id,
        data.owner_id,
        data.reviewer_id,
        data.start_date,
        data.due_date,
        data.priority,
      ],
      db,
    );
    for (const [position, title] of data.checklist.entries())
      await run(
        "INSERT INTO checklist_items(id,task_id,title,position) VALUES(?,?,?,?)",
        [id(), tid, title, position],
        db,
      );
    await audit(db, tid, "创建任务", "", data);
  });
  res.status(existing ? 200 : 201).json({ id: tid });
});
app.get(base + "/tasks/:id", async (req, res) => {
  const t = await access(req.params.id as string);
  const [checklist, attachments, comments, history] = await Promise.all([
    rows("SELECT * FROM checklist_items WHERE task_id=? ORDER BY position,id", [
      t.id,
    ]),
    rows(
      "SELECT id,task_id,name,purpose,mime_type,size,uploaded_by,created_at,(preview_key IS NOT NULL) AS has_preview FROM attachments WHERE task_id=? AND deleted_at IS NULL ORDER BY created_at,id",
      [t.id],
    ),
    rows(
      "SELECT id,author_id,body,created_at FROM comments WHERE task_id=? ORDER BY sequence",
      [t.id],
    ),
    rows(
      "SELECT id,actor_id,action,note,created_at FROM history WHERE task_id=? ORDER BY sequence",
      [t.id],
    ),
  ]);
  res.setHeader("Cache-Control", "no-store");
  if (req.query.format) {
    await sendRecord(
      req,
      res,
      {
        title: "任务 " + t.code,
        fields: {
          名称: t.title,
          状态: (
            {
              todo: "未开始",
              doing: "进行中",
              review: "待验收",
              done: "已完成",
              cancelled: "已取消",
            } as any
          )[t.status],
          负责人: personName(t.owner_id),
          验收人: personName(t.reviewer_id),
          项目名称: t.project_name || "—",
          说明: t.description,
          截止日期: t.due_date,
        },
        sections: [
          {
            title: "检查项",
            rows: checklist.map((i) => ({
              事项: i.title,
              完成: i.done ? "是" : "否",
            })),
          },
          {
            title: "讨论",
            rows: comments.map((c) => ({
              时间: c.created_at,
              成员: personName(c.author_id),
              内容: c.body,
            })),
          },
          { title: "处理记录", rows: historyRows(history) },
        ],
      },
      await rows(
        "SELECT name,object_key FROM attachments WHERE task_id=? AND deleted_at IS NULL ORDER BY created_at,id",
        [t.id],
      ),
    );
    return;
  }
  res.json({ ...safeTask(t), checklist, attachments, comments, history });
});
app.patch(base + "/tasks/:id", async (req, res) => {
  const data = input
    .extend({ revision: z.number().int().positive() })
    .strict()
    .parse(req.body);
  validate(data);
  await transaction(async (db) => {
    const t = await access(req.params.id as string, db, true);
    assert(manages(t), "只有创建人或任务管理员可以修改任务", 403);
    mutable(t);
    revision(t, data.revision);
    await run(
      "UPDATE tasks SET title=?,project_name=?,description=?,owner_id=?,reviewer_id=?,start_date=?,due_date=?,priority=? WHERE id=?",
      [
        data.title,
        data.project_name,
        data.description,
        data.owner_id,
        data.reviewer_id,
        data.start_date,
        data.due_date,
        data.priority,
        t.id,
      ],
      db,
    );
    const names: Record<string, string> = {
      title: "任务名称",
      project_name: "项目名称",
      description: "任务说明",
      owner_id: "负责人",
      reviewer_id: "验收人",
      start_date: "开始日期",
      due_date: "截止日期",
      priority: "优先级",
    };
    const changes = Object.keys(names)
      .filter((k) => String(t[k]) !== String((data as any)[k]))
      .map((k) => names[k]);
    await audit(db, t.id, "调整任务", changes.join("、"), {
      before: t,
      after: data,
    });
    await bump(db, t.id);
  });
  res.json({ ok: true });
});
app.post(base + "/tasks/:id/action", async (req, res) => {
  const data = actionSchema.parse(req.body);
  await transaction(async (db) => {
    const t = await access(req.params.id as string, db, true);
    revision(t, data.revision);
    let status: string, action: string;
    if (data.action === "start") {
      assert(executes(t), "只有负责人可以开始执行", 403);
      assert(t.status === "todo", "任务不处于未开始状态", 409);
      checkPeople([t.owner_id, t.reviewer_id]);
      status = "doing";
      action = "开始执行";
    } else if (data.action === "submit") {
      assert(executes(t), "只有负责人可以提交验收", 403);
      assert(t.status === "doing", "只有进行中的任务可以提交验收", 409);
      checkPeople([t.owner_id, t.reviewer_id]);
      assert(
        !(await one(
          "SELECT id FROM checklist_items WHERE task_id=? AND done=0 LIMIT 1",
          [t.id],
          db,
        )),
        "请先完成全部检查清单",
      );
      status = "review";
      action = "提交验收";
    } else if (data.action === "withdraw") {
      assert(executes(t), "只有负责人可以撤回验收", 403);
      assert(t.status === "review", "只有待验收任务可以撤回", 409);
      status = "doing";
      action = "撤回验收";
    } else if (data.action === "approve" || data.action === "reject") {
      assert(accepts(t), "只有指定验收人可以验收", 403);
      assert(t.status === "review", "任务不处于待验收状态", 409);
      checkPeople([t.owner_id, t.reviewer_id]);
      if (data.action === "reject") assert(data.note, "退回时请填写原因");
      status = data.action === "approve" ? "done" : "doing";
      action = data.action === "approve" ? "验收通过" : "退回修改";
    } else {
      assert(manages(t), "只有创建人或任务管理员可以取消任务", 403);
      mutable(t);
      assert(data.note, "取消时请填写原因");
      status = "cancelled";
      action = "取消任务";
    }
    const snapshot =
      data.action === "submit"
        ? {
            ...t,
            checklist: await rows(
              "SELECT id,title,done FROM checklist_items WHERE task_id=? ORDER BY position",
              [t.id],
              db,
            ),
            attachments: await rows(
              "SELECT id,name,purpose,object_key,preview_key,mime_type,size FROM attachments WHERE task_id=? AND deleted_at IS NULL",
              [t.id],
              db,
            ),
          }
        : null;
    await run(
      "UPDATE tasks SET status=?,submitted_at=IF(?='review',NOW(),submitted_at),completed_at=IF(?='done',NOW(),NULL) WHERE id=?",
      [status, status, status, t.id],
      db,
    );
    await audit(db, t.id, action, data.note, snapshot);
    await bump(db, t.id);
  });
  res.json({ ok: true });
});
app.post(base + "/tasks/:id/transfer", async (req, res) => {
  const data = version
    .extend({
      owner_id: z.uuid(),
      reviewer_id: z.uuid(),
      note: textField(2000),
    })
    .strict()
    .parse(req.body);
  checkPeople([data.owner_id, data.reviewer_id]);
  assert(data.owner_id !== data.reviewer_id, "负责人和验收人必须是不同的人");
  await transaction(async (db) => {
    const t = await access(req.params.id as string, db, true);
    assert(admin(), "只有任务管理员可以办理异常人员移交", 403);
    assert(transferNeeded(t), "任务无需异常人员移交", 409);
    revision(t, data.revision);
    await run(
      "UPDATE tasks SET owner_id=?,reviewer_id=?,status=IF(status='review','doing',status) WHERE id=?",
      [data.owner_id, data.reviewer_id, t.id],
      db,
    );
    await audit(db, t.id, "移交任务", data.note, {
      before: t,
      after: { owner_id: data.owner_id, reviewer_id: data.reviewer_id },
    });
    await bump(db, t.id);
  });
  res.json({ ok: true });
});
app.post(base + "/tasks/:id/checklist", async (req, res) => {
  const data = version
    .extend({ title: textField(300) })
    .strict()
    .parse(req.body);
  await transaction(async (db) => {
    const t = await access(req.params.id as string, db, true);
    assert(manages(t) || executes(t), "没有检查清单维护权限", 403);
    mutable(t);
    revision(t, data.revision);
    const count = await one(
      "SELECT COUNT(*) AS n,COALESCE(MAX(position),-1)+1 AS position FROM checklist_items WHERE task_id=?",
      [t.id],
      db,
    );
    assert(count.n < 100, "每项任务最多 100 条检查清单");
    await run(
      "INSERT INTO checklist_items(id,task_id,title,position) VALUES(?,?,?,?)",
      [id(), t.id, data.title, count.position],
      db,
    );
    await audit(db, t.id, "添加检查项", data.title);
    await bump(db, t.id);
  });
  res.status(201).json({ ok: true });
});
app.patch(base + "/checklist/:id", async (req, res) => {
  const data = version
    .extend({ title: textField(300).optional(), done: z.boolean().optional() })
    .strict()
    .parse(req.body);
  assert(data.title !== undefined || data.done !== undefined, "请选择修改内容");
  await transaction(async (db) => {
    const item = await one(
      "SELECT * FROM checklist_items WHERE id=?",
      [req.params.id],
      db,
    );
    assert(item, "检查项不存在", 404);
    const t = await access(item.task_id, db, true);
    mutable(t);
    revision(t, data.revision);
    if (data.title !== undefined)
      assert(manages(t) || executes(t), "没有检查清单维护权限", 403);
    if (data.done !== undefined) {
      assert(executes(t), "只有负责人可以勾选检查项", 403);
      assert(t.status === "doing", "开始执行后才能勾选检查项", 409);
    }
    await run(
      "UPDATE checklist_items SET title=?,done=? WHERE id=?",
      [data.title ?? item.title, data.done ?? item.done, item.id],
      db,
    );
    await audit(
      db,
      t.id,
      data.done !== undefined
        ? data.done
          ? "完成检查项"
          : "重置检查项"
        : "修改检查项",
      data.title ?? item.title,
    );
    await bump(db, t.id);
  });
  res.json({ ok: true });
});
app.delete(base + "/checklist/:id", async (req, res) => {
  const data = version.strict().parse(req.body);
  await transaction(async (db) => {
    const item = await one(
      "SELECT * FROM checklist_items WHERE id=?",
      [req.params.id],
      db,
    );
    assert(item, "检查项不存在", 404);
    const t = await access(item.task_id, db, true);
    mutable(t);
    assert(manages(t) || executes(t), "没有检查清单维护权限", 403);
    revision(t, data.revision);
    await run("DELETE FROM checklist_items WHERE id=?", [item.id], db);
    await audit(db, t.id, "移除检查项", item.title);
    await bump(db, t.id);
  });
  res.json({ ok: true });
});
app.post(
  base + "/tasks/:id/attachments",
  upload.single("file"),
  async (req, res) => {
    const data = z
      .object({
        id: z.uuid().optional(),
        revision: z.coerce.number().int().positive(),
        purpose: z.enum(["requirement", "result"]),
      })
      .strict()
      .parse(req.body);
    assert(req.file, "请选择文件");
    const aid = data.id || id(),
      name = uploadName(req.file),
      key = teamObjectKey("task-center", `${req.params.id}/${aid}/${name}`);
    let stored = false,
      preview: string | null = null,
      existing = false;
    try {
      await transaction(async (db) => {
        const t = await access(req.params.id as string, db, true);
        const previous = await one(
          "SELECT * FROM attachments WHERE id=?",
          [aid],
          db,
        );
        if (previous) {
          assert(
            previous.task_id === t.id &&
              previous.uploaded_by === identity().id &&
              !previous.deleted_at,
            "附件标识冲突",
            409,
          );
          existing = true;
          return;
        }
        mutable(t);
        revision(t, data.revision);
        assert(
          data.purpose === "requirement" ? manages(t) : executes(t),
          "没有此类附件上传权限",
          403,
        );
        if (data.purpose === "result")
          assert(t.status === "doing", "开始执行后才能上传完成材料", 409);
        assert(
          (
            await one(
              "SELECT COUNT(*) AS n FROM attachments WHERE task_id=? AND deleted_at IS NULL",
              [t.id],
              db,
            )
          ).n < 30,
          "每项任务最多 30 个附件",
        );
        await putObject(key, req.file!.buffer, contentType(name));
        stored = true;
        preview = await makePreview(key, name, req.file!.buffer);
        await run(
          "INSERT INTO attachments(id,task_id,name,purpose,object_key,preview_key,mime_type,size,uploaded_by) VALUES(?,?,?,?,?,?,?,?,?)",
          [
            aid,
            t.id,
            name,
            data.purpose,
            key,
            preview,
            contentType(name),
            req.file!.size,
            identity().id,
          ],
          db,
        );
        await audit(
          db,
          t.id,
          data.purpose === "result" ? "上传完成材料" : "上传任务要求",
          name,
        );
        await bump(db, t.id);
      });
    } catch (e) {
      if (stored) await deleteObject(key).catch(() => {});
      if (preview) await deleteObject(preview).catch(() => {});
      throw e;
    }
    res.status(existing ? 200 : 201).json({ id: aid });
  },
);
app.delete(base + "/attachments/:id", async (req, res) => {
  const data = version.strict().parse(req.body);
  await transaction(async (db) => {
    const a = await one(
      "SELECT * FROM attachments WHERE id=? AND deleted_at IS NULL",
      [req.params.id],
      db,
    );
    assert(a, "附件不存在", 404);
    const t = await access(a.task_id, db, true);
    mutable(t);
    revision(t, data.revision);
    assert(
      a.purpose === "requirement" ? manages(t) : executes(t),
      "没有附件移除权限",
      403,
    );
    await run("UPDATE attachments SET deleted_at=NOW() WHERE id=?", [a.id], db);
    await audit(db, t.id, "移除附件", a.name);
    await bump(db, t.id);
  });
  res.json({ ok: true });
});
app.get(base + "/attachments/:id/content", async (req, res) => {
  const a = await one(
    "SELECT * FROM attachments WHERE id=? AND deleted_at IS NULL",
    [req.params.id],
  );
  assert(a, "附件不存在", 404);
  await access(a.task_id);
  const preview = req.query.preview === "1" && a.preview_key;
  await sendObject(
    res,
    preview ? a.preview_key : a.object_key,
    preview ? a.name + ".pdf" : a.name,
    preview ? "application/pdf" : a.mime_type,
    req.query.download === "1",
  );
});
app.post(base + "/tasks/:id/comments", async (req, res) => {
  const data = z
    .object({ id: z.uuid(), body: textField(5000) })
    .strict()
    .parse(req.body);
  let existing = false;
  await transaction(async (db) => {
    const t = await access(req.params.id as string, db, true),
      previous = await one("SELECT * FROM comments WHERE id=?", [data.id], db);
    if (previous) {
      assert(
        previous.task_id === t.id &&
          previous.author_id === identity().id &&
          previous.body === data.body,
        "讨论内容标识冲突",
        409,
      );
      existing = true;
      return;
    }
    await run(
      "INSERT INTO comments(id,task_id,author_id,body) VALUES(?,?,?,?)",
      [data.id, t.id, identity().id, data.body],
      db,
    );
  });
  res.status(existing ? 200 : 201).json({ id: data.id });
});
finishHttp(app);
if (process.argv[1] === fileURLToPath(import.meta.url))
  void (async () => {
    await initStorage();
    app.listen(
      Number(process.env.PORT || 3007),
      process.env.HOST || "127.0.0.1",
      () => console.log("任务中心服务已启动"),
    );
  })();
