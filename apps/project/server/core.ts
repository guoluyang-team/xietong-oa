import { randomUUID } from "node:crypto";
import { z } from "zod";
import { rows, one, run, type DB } from "./db.ts";
import {
  id,
  assert,
  HttpError,
  date,
  textField,
} from "../../../packages/server/core.ts";
export { id, assert, HttpError, date, textField };
import { checkPeople } from "../../../packages/server/identity.ts";
export const nullableId = z.uuid().nullable().optional();
export type User = {
  id: string;
  name: string;
  email: string;
  role: "admin" | "manager" | "member";
  title: string;
  color: string;
  active: number;
  notify_enabled: number;
};
export const privileged = (u: User) =>
  u.role === "admin" || u.role === "manager";
export const projectQuery = `SELECT p.*,v.template_id,v.version_number AS template_version,c.name AS category_name,v.color,s.name AS status_name,s.color AS status_color,s.kind AS status_kind,IF(p.archived_at IS NOT NULL,'archived',s.kind) AS status FROM projects p JOIN template_versions v ON v.id=p.template_version_id JOIN project_templates c ON c.id=v.template_id JOIN template_statuses s ON s.id=p.status_id AND s.version_id=p.template_version_id`;
export async function projectAccess(
  projectId: string,
  user: User,
  db?: DB,
  write = false,
  manage = false,
  lock = false,
) {
  if (write || lock)
    await one("SELECT id FROM projects WHERE id=? FOR UPDATE", [projectId], db);
  const p = await one(projectQuery + " WHERE p.id=?", [projectId], db);
  assert(p, "项目不存在", 404);
  const member = await one(
    "SELECT 1 FROM project_members WHERE project_id=? AND user_id=?",
    [projectId, user.id],
    db,
  );
  assert(privileged(user) || member, "你没有此项目的访问权限", 403);
  if (manage)
    assert(
      privileged(user) || p.owner_id === user.id,
      "仅项目负责人或管理者可执行此操作",
      403,
    );
  if (write)
    assert(
      !["archived", "cancelled", "completed"].includes(p.status),
      "该项目已完成、归档或取消，请由负责人先恢复项目",
      409,
    );
  return p;
}
export async function checkMember(
  projectId: string,
  userId: string | null | undefined,
  db?: DB,
) {
  if (!userId) return;
  checkPeople([userId]);
  const member = await one(
    "SELECT user_id FROM project_members WHERE project_id=? AND user_id=?",
    [projectId, userId],
    db,
  );
  assert(member, "负责人、协作人或验收人必须是项目内的在职成员");
}
export async function folderAccess(
  folderId: string,
  projectId: string | null,
  user: User,
  db?: DB,
  write = false,
  manage = false,
) {
  assert(projectId, "项目资料必须属于项目");
  await projectAccess(projectId, user, db, write, manage);
  const f = await one(
    "SELECT * FROM folders WHERE id=? AND project_id <=> ?" +
      (!projectId && (write || manage) ? " FOR UPDATE" : ""),
    [folderId, projectId],
    db,
  );
  assert(f, "文件夹不存在", 404);
  if (f.restricted && !privileged(user)) {
    const p = await projectAccess(projectId, user, db);
    assert(
      p.owner_id === user.id ||
        (await one(
          "SELECT 1 FROM folder_members WHERE folder_id=? AND user_id=?",
          [folderId, user.id],
          db,
        )),
      "无权访问此受限目录",
      403,
    );
  }
  return f;
}
export async function fileAccess(
  fileId: string,
  user: User,
  db?: DB,
  includeDeleted = false,
  write = false,
  destinationFolderId?: string,
) {
  let f = await one("SELECT * FROM files WHERE id=?", [fileId], db);
  assert(f, "文件不存在", 404);
  await folderAccess(f.folder_id, f.project_id, user, db, write);
  if (write) {
    const current = await one(
      "SELECT * FROM files WHERE id=? FOR UPDATE",
      [fileId],
      db,
    );
    assert(
      current && current.folder_id === f.folder_id,
      "文件位置已调整，请刷新后重试",
      409,
    );
    f = current;
  }
  assert(includeDeleted || !f.deleted_at, "文件不存在或已移入回收站", 404);
  return f;
}
export async function related(
  table: "tasks" | "files",
  entityId: string | null | undefined,
  projectId: string,
  db?: DB,
) {
  if (!entityId) return;
  assert(
    await one(
      `SELECT id FROM ${table} WHERE id=? AND project_id=?`,
      [entityId, projectId],
      db,
    ),
    "关联对象必须属于当前项目",
  );
}
export async function activity(
  db: DB,
  projectId: string | null,
  actor: string,
  action: string,
  detail: string,
  entityType = "project",
  entityId?: string,
) {
  await run(
    "INSERT INTO activities(id,project_id,actor_id,action,detail,entity_type,entity_id) VALUES(?,?,?,?,?,?,?)",
    [id(), projectId, actor, action, detail, entityType, entityId || projectId],
    db,
  );
}
export function dateShift(start: string, days: number) {
  const d = new Date(start + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export async function createProject(
  db: DB,
  data: {
    name: string;
    template_version_id: string;
    description: string;
    organization: string;
    owner_id: string;
    reviewer_id?: string;
    member_ids: string[];
    start_date: string;
    due_date: string;
  },
  actor: User,
) {
  const template = await one(
    "SELECT v.*,c.name FROM template_versions v JOIN project_templates c ON c.id=v.template_id WHERE v.id=? AND v.sealed=1",
    [data.template_version_id],
    db,
  );
  assert(template, "项目模板版本不存在", 404);
  const tasks = await rows(
    "SELECT * FROM template_tasks WHERE version_id=? ORDER BY position",
    [template.id],
    db,
  );
  const initial = await one(
    "SELECT * FROM template_statuses WHERE version_id=? ORDER BY position LIMIT 1",
    [template.id],
    db,
  );
  assert(initial?.kind === "active", "模板没有可用的初始状态");
  if (tasks.length) assert(data.reviewer_id, "请选择初始任务验收人");
  assert(data.owner_id !== data.reviewer_id, "负责人和验收人必须是不同的人");
  const members = [
    ...new Set([
      data.owner_id,
      ...(data.reviewer_id ? [data.reviewer_id] : []),
      actor.id,
      ...data.member_ids,
    ]),
  ];
  checkPeople(members);
  const projectId = id(),
    code = `PX-${new Date().getFullYear()}-${randomUUID().slice(0, 6).toUpperCase()}`;
  await run(
    "INSERT INTO projects(id,code,name,template_version_id,status_id,description,organization,owner_id,start_date,due_date) VALUES(?,?,?,?,?,?,?,?,?,?)",
    [
      projectId,
      code,
      data.name,
      template.id,
      initial.id,
      data.description,
      data.organization,
      data.owner_id,
      data.start_date,
      data.due_date,
    ],
    db,
  );
  for (const uid of members)
    await run(
      "INSERT INTO project_members(project_id,user_id) VALUES(?,?)",
      [projectId, uid],
      db,
    );
  const duration = Math.round(
    (Date.parse(data.due_date) - Date.parse(data.start_date)) / 86400000,
  );
  for (const [i, task] of tasks.entries())
    await run(
      "INSERT INTO tasks(id,project_id,title,description,priority,owner_id,reviewer_id,start_date,due_date,created_by) VALUES(?,?,?,?,?,?,?,?,?,?)",
      [
        id(),
        projectId,
        task.title,
        task.description,
        task.priority,
        data.owner_id,
        data.reviewer_id,
        dateShift(data.start_date, Math.floor((duration * i) / tasks.length)),
        dateShift(
          data.start_date,
          Math.floor((duration * (i + 1)) / tasks.length),
        ),
        actor.id,
      ],
      db,
    );
  await run(
    "INSERT INTO folders(id,project_id,name,position) VALUES(?,?,?,0)",
    [id(), projectId, "项目资料"],
    db,
  );
  await activity(
    db,
    projectId,
    actor.id,
    "创建了项目",
    `使用「${template.name} · V${template.version_number}」创建项目`,
  );
  return projectId;
}
