import { Router } from "express";
import { z } from "zod";
import { assert, id, textField, type User } from "./core.ts";
import { one, rows, run, transaction, type DB } from "./db.ts";
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, "请选择有效颜色");
export const versionSchema = z
  .object({
    description: z.string().trim().max(2000).default(""),
    notes: z.string().trim().max(1000).default(""),
    color,
    statuses: z
      .array(
        z
          .object({
            name: textField(40),
            kind: z.enum(["active", "completed", "cancelled"]),
            color,
          })
          .strict(),
      )
      .min(2)
      .max(20),
    tasks: z
      .array(
        z
          .object({
            title: textField(200),
            description: z.string().max(20000).default(""),
            priority: z
              .enum(["low", "medium", "high", "urgent"])
              .default("medium"),
          })
          .strict(),
      )
      .max(100),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.statuses[0]?.kind !== "active")
      ctx.addIssue({
        code: "custom",
        message: "第一个状态必须属于进行中，作为新项目初始状态",
        path: ["statuses"],
      });
    if (!value.statuses.some((s) => s.kind === "completed"))
      ctx.addIssue({
        code: "custom",
        message: "至少设置一个已完成状态",
        path: ["statuses"],
      });
    if (
      new Set(value.statuses.map((s) => s.name.toLocaleLowerCase())).size !==
      value.statuses.length
    )
      ctx.addIssue({
        code: "custom",
        message: "同一版本的状态名称不能重复",
        path: ["statuses"],
      });
  });
export type VersionInput = z.infer<typeof versionSchema>;
export async function createVersion(
  db: DB,
  templateId: string,
  input: VersionInput,
  actor: User,
) {
  assert(actor.role === "admin", "仅系统管理员可管理项目模板", 403);
  const data = versionSchema.parse(input);
  const template = await one(
    "SELECT * FROM project_templates WHERE id=? FOR UPDATE",
    [templateId],
    db,
  );
  assert(template, "项目类别不存在", 404);
  const latest = await one(
    "SELECT COALESCE(MAX(version_number),0) AS version FROM template_versions WHERE template_id=?",
    [templateId],
    db,
  );
  const versionId = id(),
    number = latest.version + 1;
  await run(
    "INSERT INTO template_versions(id,template_id,version_number,description,notes,color,created_by) VALUES(?,?,?,?,?,?,?)",
    [
      versionId,
      templateId,
      number,
      data.description,
      data.notes,
      data.color,
      actor.id,
    ],
    db,
  );
  for (const [position, status] of data.statuses.entries())
    await run(
      "INSERT INTO template_statuses(id,version_id,name,kind,color,position) VALUES(?,?,?,?,?,?)",
      [id(), versionId, status.name, status.kind, status.color, position],
      db,
    );
  for (const [position, task] of data.tasks.entries())
    await run(
      "INSERT INTO template_tasks(id,version_id,title,description,priority,position) VALUES(?,?,?,?,?,?)",
      [id(), versionId, task.title, task.description, task.priority, position],
      db,
    );
  await run(
    "UPDATE template_versions SET sealed=1 WHERE id=?",
    [versionId],
    db,
  );
  return { id: versionId, template_id: templateId, version_number: number };
}
export async function createTemplate(
  db: DB,
  name: string,
  data: VersionInput,
  actor: User,
) {
  assert(actor.role === "admin", "仅系统管理员可管理项目模板", 403);
  const templateId = id();
  await run(
    "INSERT INTO project_templates(id,name,created_by) VALUES(?,?,?)",
    [templateId, textField(80).parse(name), actor.id],
    db,
  );
  return createVersion(db, templateId, data, actor);
}
export async function listTemplates() {
  const [categories, versions] = await Promise.all([
    rows("SELECT * FROM project_templates ORDER BY created_at,id"),
    rows(
      "SELECT id,template_id,version_number,description,notes,color,created_by,created_at FROM template_versions WHERE sealed=1 ORDER BY version_number DESC",
    ),
  ]);
  // Read children after sealed versions so concurrent publication never returns partial content.
  const [statuses, tasks] = await Promise.all([
    rows(
      "SELECT s.* FROM template_statuses s JOIN template_versions v ON v.id=s.version_id WHERE v.sealed=1 ORDER BY s.position",
    ),
    rows(
      "SELECT t.* FROM template_tasks t JOIN template_versions v ON v.id=t.version_id WHERE v.sealed=1 ORDER BY t.position",
    ),
  ]);
  return categories
    .map((c) => ({
      ...c,
      versions: versions
        .filter((v) => v.template_id === c.id)
        .map((v) => ({
          ...v,
          statuses: statuses.filter((s) => s.version_id === v.id),
          tasks: tasks.filter((t) => t.version_id === v.id),
        })),
    }))
    .filter((c) => c.versions.length);
}
export const templateRouter = Router();
templateRouter.get("/templates", async (_req, res) =>
  res.json(await listTemplates()),
);
templateRouter.use("/templates", (_req, res, next) => {
  assert(res.locals.user.role === "admin", "仅系统管理员可管理项目模板", 403);
  next();
});
templateRouter.post("/templates", async (req, res) => {
  const { name, ...input } = z
    .object({ name: textField(80), ...versionSchema.shape })
    .strict()
    .parse(req.body);
  const data = versionSchema.parse(input);
  const result = await transaction((db) =>
    createTemplate(db, name, data, res.locals.user),
  );
  res.status(201).json(result);
});
templateRouter.post("/templates/:id/versions", async (req, res) => {
  const data = versionSchema.parse(req.body);
  const result = await transaction((db) =>
    createVersion(db, req.params.id as string, data, res.locals.user),
  );
  res.status(201).json(result);
});
