import { canTransitionTask } from "../../../shared/workflow.ts";
import { Router } from "express";
import { z } from "zod";
import { rows, one, run, transaction } from "./db.ts";
import {
  id,
  assert,
  date,
  textField,
  projectAccess,
  activity,
  checkMember,
} from "./core.ts";
export const taskRouter = Router();
const base = {
  title: textField(200),
  description: z.string().max(20000).default(""),
  owner_id: z.uuid({ error: "请选择负责人" }),
  reviewer_id: z.uuid({ error: "请选择验收人" }),
  collaborator_ids: z.array(z.uuid()).max(50).default([]),
  priority: z.enum(["low", "medium", "high", "urgent"]).default("medium"),
  start_date: date,
  due_date: date,
};
const taskSchema = z
  .object(base)
  .strict()
  .refine((d) => d.owner_id !== d.reviewer_id, {
    message: "负责人和验收人必须是不同的人",
    path: ["reviewer_id"],
  })
  .refine((d) => d.due_date >= d.start_date, "截止日期不能早于开始日期");
async function validateTask(data: any, pid: string, db: any) {
  await checkMember(pid, data.owner_id, db);
  await checkMember(pid, data.reviewer_id, db);
  for (const uid of data.collaborator_ids) await checkMember(pid, uid, db);
}
taskRouter.post("/projects/:id/tasks", async (req, res) => {
  const data = taskSchema.parse(req.body);
  const tid = id();
  await transaction(async (db) => {
    const p = await projectAccess(
      req.params.id as string,
      res.locals.user,
      db,
      true,
    );
    await validateTask(data, p.id, db);
    await run(
      "INSERT INTO tasks(id,project_id,title,description,owner_id,reviewer_id,priority,start_date,due_date,created_by) VALUES(?,?,?,?,?,?,?,?,?,?)",
      [
        tid,
        p.id,
        data.title,
        data.description,
        data.owner_id,
        data.reviewer_id,
        data.priority,
        data.start_date,
        data.due_date,
        res.locals.user.id,
      ],
      db,
    );
    for (const uid of new Set(data.collaborator_ids))
      await run(
        "INSERT INTO task_collaborators(task_id,user_id) VALUES(?,?)",
        [tid, uid],
        db,
      );
    await activity(
      db,
      p.id,
      res.locals.user.id,
      "创建了任务",
      data.title,
      "task",
      tid,
    );
  });
  res.status(201).json({ id: tid });
});
taskRouter.patch("/tasks/:id", async (req, res) => {
  const data = z
    .object({ ...base, reason: z.string().max(1000).default("") })
    .strict()
    .refine((d) => d.owner_id !== d.reviewer_id, {
      message: "负责人和验收人必须是不同的人",
      path: ["reviewer_id"],
    })
    .refine((d) => d.due_date >= d.start_date, "截止日期不能早于开始日期")
    .parse(req.body);
  await transaction(async (db) => {
    let t = await one("SELECT * FROM tasks WHERE id=?", [req.params.id], db);
    assert(t, "任务不存在", 404);
    await projectAccess(t.project_id, res.locals.user, db, true);
    t = await one(
      "SELECT * FROM tasks WHERE id=? FOR UPDATE",
      [req.params.id],
      db,
    );
    assert(
      !["done", "cancelled", "review"].includes(t.status),
      "请先重新打开任务或退回修改，再调整已提交内容",
      409,
    );
    await validateTask(data, t.project_id, db);
    if (t.due_date !== data.due_date || t.start_date !== data.start_date)
      assert(data.reason.trim(), "调整计划日期请填写原因");
    await run(
      "UPDATE tasks SET title=?,description=?,owner_id=?,reviewer_id=?,priority=?,start_date=?,due_date=? WHERE id=?",
      [
        data.title,
        data.description,
        data.owner_id,
        data.reviewer_id,
        data.priority,
        data.start_date,
        data.due_date,
        t.id,
      ],
      db,
    );
    await run("DELETE FROM task_collaborators WHERE task_id=?", [t.id], db);
    for (const uid of new Set(data.collaborator_ids))
      await run(
        "INSERT INTO task_collaborators(task_id,user_id) VALUES(?,?)",
        [t.id, uid],
        db,
      );
    await activity(
      db,
      t.project_id,
      res.locals.user.id,
      "更新了任务",
      `${data.title}${data.reason ? "；计划 " + t.start_date + "—" + t.due_date + " → " + data.start_date + "—" + data.due_date + "；" + data.reason : ""}`,
      "task",
      t.id,
    );
  });
  res.json({ ok: true });
});
taskRouter.post("/tasks/:id/status", async (req, res) => {
  const data = z
    .object({
      status: z.enum(["todo", "doing", "review", "done", "cancelled"]),
      reason: z.string().max(3000).default(""),
    })
    .parse(req.body);
  await transaction(async (db) => {
    let t = await one("SELECT * FROM tasks WHERE id=?", [req.params.id], db);
    assert(t, "任务不存在", 404);
    const p = await projectAccess(t.project_id, res.locals.user, db, true);
    t = await one(
      "SELECT * FROM tasks WHERE id=? FOR UPDATE",
      [req.params.id],
      db,
    );
    assert(
      canTransitionTask(t.status, data.status),
      "请按未开始、进行中、待验收、已完成的顺序操作；结束的任务需先重新打开",
    );
    if (data.status === t.status) return;
    await checkMember(t.project_id, t.owner_id, db);
    await checkMember(t.project_id, t.reviewer_id, db);
    if (["review", "done"].includes(data.status)) {
      assert(!t.blocked, "请先解除任务阻碍");
      if (data.status === "done") {
        assert(t.status === "review", "此任务需要先提交验收");
        assert(
          res.locals.user.id === t.reviewer_id,
          "仅指定验收人可确认完成",
          403,
        );
      }
      assert(
        !(await one(
          "SELECT id FROM checklist_items WHERE task_id=? AND done=0 LIMIT 1",
          [t.id],
          db,
        )),
        "请先完成检查清单",
      );
    }
    if (t.status === "review" && data.status === "doing") {
      assert(
        t.reviewer_id === res.locals.user.id,
        "仅指定验收人可退回验收",
        403,
      );
      assert(data.reason.trim(), "退回任务时请填写修改意见");
    }
    if (data.status === "cancelled") {
      assert(data.reason.trim(), "取消任务时请填写原因");
    }
    await run(
      "UPDATE tasks SET status=?,completed_at=? WHERE id=?",
      [data.status, data.status === "done" ? new Date() : null, t.id],
      db,
    );
    await activity(
      db,
      t.project_id,
      res.locals.user.id,
      "更新了任务状态",
      `${t.title} · ${t.status} → ${data.status}${data.reason ? "；" + data.reason : ""}`,
      "task",
      t.id,
    );
    if (data.reason)
      await run(
        "INSERT INTO comments(id,project_id,entity_type,entity_id,author_id,body) VALUES(?,?,?,?,?,?)",
        [id(), t.project_id, "task", t.id, res.locals.user.id, data.reason],
        db,
      );
  });
  res.json({ ok: true });
});
taskRouter.post("/tasks/:id/block", async (req, res) => {
  const data = z
    .object({ blocked: z.boolean(), reason: z.string().max(3000).default("") })
    .parse(req.body);
  assert(!data.blocked || data.reason.trim(), "请说明任务受阻原因");
  await transaction(async (db) => {
    let t = await one("SELECT * FROM tasks WHERE id=?", [req.params.id], db);
    assert(t, "任务不存在", 404);
    const p = await projectAccess(t.project_id, res.locals.user, db, true);
    t = await one(
      "SELECT * FROM tasks WHERE id=? FOR UPDATE",
      [req.params.id],
      db,
    );
    assert(
      !["done", "cancelled", "review"].includes(t.status),
      "请先重新打开任务或退回修改",
    );
    await run(
      "UPDATE tasks SET blocked=?,blocked_reason=? WHERE id=?",
      [data.blocked, data.reason, t.id],
      db,
    );
    await activity(
      db,
      p.id,
      res.locals.user.id,
      data.blocked ? "标记了任务受阻" : "解除了任务阻碍",
      `${t.title}；${data.reason}`,
      "task",
      t.id,
    );
  });
  res.json({ ok: true });
});
taskRouter.post("/tasks/:id/checklist", async (req, res) => {
  const data = z.object({ title: textField(200) }).parse(req.body);
  await transaction(async (db) => {
    let t = await one("SELECT * FROM tasks WHERE id=?", [req.params.id], db);
    assert(t, "任务不存在", 404);
    await projectAccess(t.project_id, res.locals.user, db, true);
    t = await one(
      "SELECT * FROM tasks WHERE id=? FOR UPDATE",
      [req.params.id],
      db,
    );
    assert(
      !["done", "cancelled", "review"].includes(t.status),
      "请先重新打开任务或退回修改",
    );
    await run(
      "INSERT INTO checklist_items(id,task_id,title,position) VALUES(?,?,?,?)",
      [id(), t.id, data.title, Date.now() % 2147483647],
      db,
    );
  });
  res.json({ ok: true });
});
taskRouter.patch("/checklist/:id", async (req, res) => {
  const data = z.object({ done: z.boolean() }).parse(req.body);
  await transaction(async (db) => {
    let c = await one(
      "SELECT c.*,t.project_id,t.status FROM checklist_items c JOIN tasks t ON t.id=c.task_id WHERE c.id=?",
      [req.params.id],
      db,
    );
    assert(c, "检查项不存在", 404);
    await projectAccess(c.project_id, res.locals.user, db, true);
    c = await one(
      "SELECT c.*,t.status FROM checklist_items c JOIN tasks t ON t.id=c.task_id WHERE c.id=?",
      [req.params.id],
      db,
    );
    assert(c, "检查项不存在", 404);
    assert(
      !["done", "cancelled", "review"].includes(c.status),
      "请先重新打开任务或退回修改",
    );
    await run(
      "UPDATE checklist_items SET done=? WHERE id=?",
      [data.done, c.id],
      db,
    );
  });
  res.json({ ok: true });
});
taskRouter.delete("/checklist/:id", async (req, res) => {
  await transaction(async (db) => {
    let item = await one(
      "SELECT c.*,t.project_id,t.status FROM checklist_items c JOIN tasks t ON t.id=c.task_id WHERE c.id=?",
      [req.params.id],
      db,
    );
    assert(item, "检查项不存在", 404);
    await projectAccess(item.project_id, res.locals.user, db, true);
    item = await one(
      "SELECT c.*,t.status FROM checklist_items c JOIN tasks t ON t.id=c.task_id WHERE c.id=?",
      [req.params.id],
      db,
    );
    assert(item, "检查项不存在", 404);
    assert(
      !["review", "done", "cancelled"].includes(item.status),
      "请先重新打开任务或退回修改",
    );
    await run("DELETE FROM checklist_items WHERE id=?", [item.id], db);
  });
  res.json({ ok: true });
});
