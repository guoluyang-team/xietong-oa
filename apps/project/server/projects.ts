import { checkPeople } from "../../../packages/server/identity.ts";
import { Router } from "express";
import { z } from "zod";
import { rows, one, run, transaction } from "./db.ts";
import {
  assert,
  date,
  textField,
  projectAccess,
  createProject,
  activity,
  checkMember,
} from "./core.ts";
export const projectRouter = Router();
const projectSchema = z
  .object({
    name: textField(160),
    template_version_id: z.uuid(),
    description: z.string().max(10000).default(""),
    organization: z.string().max(160).default(""),
    owner_id: z.uuid(),
    reviewer_id: z.uuid({ error: "请选择初始任务验收人" }).optional(),
    member_ids: z.array(z.uuid()).max(200).default([]),
    start_date: date,
    due_date: date,
  })
  .strict()
  .refine(
    (d) => d.owner_id !== d.reviewer_id,
    "负责人和初始任务验收人必须是不同的人",
  )
  .refine((d) => d.due_date >= d.start_date, "结束日期不能早于开始日期");
projectRouter.post("/projects", async (req, res) => {
  const data = projectSchema.parse(req.body);
  const pid = await transaction((db) =>
    createProject(db, data, res.locals.user),
  );
  res.status(201).json({ id: pid });
});
projectRouter.patch("/projects/:id", async (req, res) => {
  const data = z
    .object({
      name: textField(160),
      description: z.string().max(10000),
      organization: z.string().max(160),
      start_date: date,
      due_date: date,
    })
    .strict()
    .refine((d) => d.due_date >= d.start_date, "结束日期不能早于开始日期")
    .parse(req.body);
  await transaction(async (db) => {
    const p = await projectAccess(
      req.params.id as string,
      res.locals.user,
      db,
      true,
      true,
    );
    await run(
      "UPDATE projects SET name=?,description=?,organization=?,start_date=?,due_date=? WHERE id=?",
      [
        data.name,
        data.description,
        data.organization,
        data.start_date,
        data.due_date,
        p.id,
      ],
      db,
    );
    await activity(
      db,
      p.id,
      res.locals.user.id,
      "更新了项目",
      "更新了项目基本信息与计划日期",
    );
  });
  res.json({ ok: true });
});
projectRouter.post("/projects/:id/status", async (req, res) => {
  const data = z.object({ status_id: z.uuid() }).strict().parse(req.body);
  await transaction(async (db) => {
    const p = await projectAccess(
      req.params.id as string,
      res.locals.user,
      db,
      false,
      true,
      true,
    );
    assert(!p.archived_at, "请先取消归档再调整项目状态", 409);
    const status = await one(
      "SELECT * FROM template_statuses WHERE id=? AND version_id=?",
      [data.status_id, p.template_version_id],
      db,
    );
    assert(status, "状态必须属于该项目绑定的模板版本");
    if (status.id === p.status_id) return;
    if (status.kind === "completed")
      assert(
        !(await one(
          "SELECT id FROM tasks WHERE project_id=? AND status NOT IN ('done','cancelled') LIMIT 1",
          [p.id],
          db,
        )),
        "仍有未完成任务，请先完成或取消这些任务",
      );
    await run(
      "UPDATE projects SET status_id=?,actual_end=? WHERE id=?",
      [
        status.id,
        status.kind === "completed"
          ? new Date().toLocaleDateString("en-CA", {
              timeZone: "Asia/Shanghai",
            })
          : null,
        p.id,
      ],
      db,
    );
    await activity(
      db,
      p.id,
      res.locals.user.id,
      "调整了项目状态",
      `${p.status_name} → ${status.name}`,
    );
  });
  res.json({ ok: true });
});
projectRouter.post("/projects/:id/archive", async (req, res) => {
  const data = z.object({ archived: z.boolean() }).strict().parse(req.body);
  await transaction(async (db) => {
    const p = await projectAccess(
      req.params.id as string,
      res.locals.user,
      db,
      false,
      true,
      true,
    );
    assert(
      !data.archived || p.status_kind === "completed",
      "已完成的项目才可以归档",
    );
    if (Boolean(p.archived_at) === data.archived) return;
    await run(
      "UPDATE projects SET archived_at=? WHERE id=?",
      [data.archived ? new Date() : null, p.id],
      db,
    );
    await activity(
      db,
      p.id,
      res.locals.user.id,
      data.archived ? "归档了项目" : "取消了项目归档",
      p.name,
    );
  });
  res.json({ ok: true });
});
projectRouter.post("/projects/:id/members", async (req, res) => {
  const data = z
    .object({ user_ids: z.array(z.uuid()).min(1).max(200) })
    .parse(req.body);
  await transaction(async (db) => {
    const p = await projectAccess(
      req.params.id as string,
      res.locals.user,
      db,
      true,
      true,
    );
    for (const uid of data.user_ids) {
      checkPeople([uid]);
      await run(
        "INSERT IGNORE INTO project_members(project_id,user_id) VALUES(?,?)",
        [p.id, uid],
        db,
      );
    }
    await activity(
      db,
      p.id,
      res.locals.user.id,
      "添加了项目成员",
      `添加 ${data.user_ids.length} 位成员`,
    );
  });
  res.json({ ok: true });
});
projectRouter.delete("/projects/:id/members/:userId", async (req, res) => {
  const data = z.object({ replacement_id: z.uuid() }).parse(req.body);
  await transaction(async (db) => {
    const p = await projectAccess(
      req.params.id as string,
      res.locals.user,
      db,
      true,
      true,
    );
    const uid = req.params.userId;
    assert(uid !== p.owner_id, "请先移交项目负责人");
    assert(uid !== data.replacement_id, "接手人不能是移出成员");
    await checkMember(p.id, data.replacement_id, db);
    const conflict = await one(
      "SELECT title FROM tasks WHERE project_id=? AND status NOT IN ('done','cancelled') AND ((owner_id=? AND reviewer_id=?) OR (reviewer_id=? AND owner_id=?)) LIMIT 1",
      [p.id, uid, data.replacement_id, uid, data.replacement_id],
      db,
    );
    assert(
      !conflict,
      `接手人会同时成为任务「${conflict?.title}」的负责人和验收人，请选择其他成员或先调整任务分工`,
    );
    await run(
      "UPDATE tasks SET owner_id=? WHERE project_id=? AND owner_id=? AND status NOT IN ('done','cancelled')",
      [data.replacement_id, p.id, uid],
      db,
    );
    await run(
      "UPDATE tasks SET reviewer_id=? WHERE project_id=? AND reviewer_id=? AND status NOT IN ('done','cancelled')",
      [data.replacement_id, p.id, uid],
      db,
    );
    await run(
      "DELETE fm FROM folder_members fm JOIN folders f ON f.id=fm.folder_id WHERE f.project_id=? AND fm.user_id=?",
      [p.id, uid],
      db,
    );
    await run(
      "DELETE tc FROM task_collaborators tc JOIN tasks t ON t.id=tc.task_id WHERE t.project_id=? AND tc.user_id=?",
      [p.id, uid],
      db,
    );
    await run(
      "DELETE FROM project_members WHERE project_id=? AND user_id=?",
      [p.id, uid],
      db,
    );
    await activity(
      db,
      p.id,
      res.locals.user.id,
      "移除了项目成员",
      "未完成的工作已转交指定接手人",
    );
  });
  res.json({ ok: true });
});
projectRouter.post("/projects/:id/owner", async (req, res) => {
  const data = z.object({ owner_id: z.uuid() }).parse(req.body);
  await transaction(async (db) => {
    const p = await projectAccess(
      req.params.id as string,
      res.locals.user,
      db,
      true,
      true,
    );
    await checkMember(p.id, data.owner_id, db);
    await run(
      "UPDATE projects SET owner_id=? WHERE id=?",
      [data.owner_id, p.id],
      db,
    );
    await activity(
      db,
      p.id,
      res.locals.user.id,
      "移交了项目负责人",
      "项目负责人已变更",
    );
  });
  res.json({ ok: true });
});
