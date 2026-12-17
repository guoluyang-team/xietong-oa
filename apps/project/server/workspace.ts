import { Router } from "express";
import { directory } from "../../../packages/server/identity.ts";
import { privileged, projectQuery } from "./core.ts";
import { rows } from "./db.ts";
import { initializeProjectDefaults } from "./defaults.ts";
import { listTemplates } from "./templates.ts";
export const workspaceRouter = Router();
workspaceRouter.get(
  "/workspace",
  async (_req, _res, next) => {
    await initializeProjectDefaults();
    next();
  },
  async (_req, res) => {
    const user = res.locals.user;
    const projects = await rows(
      privileged(user)
        ? projectQuery + " ORDER BY p.created_at DESC"
        : projectQuery +
            " JOIN project_members pm ON pm.project_id=p.id WHERE pm.user_id=? ORDER BY p.created_at DESC",
      privileged(user) ? [] : [user.id],
    );
    const ids = projects.map((p) => p.id);
    const scope = ids.length ? ids : ["none"];
    const [
      users,
      members,
      tasks,
      allFolders,
      allFolderMembers,
      allFiles,
      allVersions,
      comments,
      activities,
      checklist,
      collaborators,
      templates,
    ] = await Promise.all([
      Promise.resolve(directory()),
      rows("SELECT * FROM project_members WHERE project_id IN (?)", [scope]),
      rows(
        "SELECT * FROM tasks WHERE project_id IN (?) ORDER BY created_at DESC",
        [scope],
      ),
      rows(
        "SELECT * FROM folders WHERE project_id IN (?) ORDER BY position,name",
        [scope],
      ),
      rows(
        "SELECT fm.* FROM folder_members fm JOIN folders f ON f.id=fm.folder_id WHERE f.project_id IN (?)",
        [scope],
      ),
      rows(
        "SELECT * FROM files WHERE project_id IN (?) ORDER BY updated_at DESC",
        [scope],
      ),
      rows(
        "SELECT v.id,v.file_id,v.version,v.mime_type,v.size,v.note,v.uploaded_by,v.created_at,(v.preview_key IS NOT NULL) AS has_preview FROM file_versions v JOIN files f ON f.id=v.file_id WHERE f.project_id IN (?) ORDER BY v.version DESC",
        [scope],
      ),
      rows(
        "SELECT * FROM comments WHERE project_id IN (?) AND entity_type <> 'project' ORDER BY created_at",
        [scope],
      ),
      rows(
        "SELECT * FROM activities WHERE project_id IN (?) ORDER BY created_at DESC LIMIT 500",
        [scope],
      ),
      rows(
        "SELECT c.* FROM checklist_items c JOIN tasks t ON t.id=c.task_id WHERE t.project_id IN (?) ORDER BY c.position",
        [scope],
      ),
      rows(
        "SELECT c.* FROM task_collaborators c JOIN tasks t ON t.id=c.task_id WHERE t.project_id IN (?)",
        [scope],
      ),
      listTemplates(),
    ]);
    const folders = allFolders.filter(
      (f) =>
        !f.restricted ||
        privileged(user) ||
        projects.some((p) => p.id === f.project_id && p.owner_id === user.id) ||
        allFolderMembers.some(
          (fm) => fm.folder_id === f.id && fm.user_id === user.id,
        ),
    );
    const folderIds = new Set(folders.map((f) => f.id));
    const files = allFiles.filter((f) => folderIds.has(f.folder_id));
    const fileIds = new Set(files.map((f) => f.id));
    const versions = allVersions.filter((v) => fileIds.has(v.file_id));
    res.json({
      user,
      users,
      projects,
      members,
      tasks,
      folders: folders.map((f) => ({
        ...f,
        can_manage:
          privileged(user) ||
          projects.some((p) => p.id === f.project_id && p.owner_id === user.id),
        can_write: !projects.some(
          (p) =>
            p.id === f.project_id &&
            ["completed", "archived", "cancelled"].includes(p.status),
        ),
      })),
      folderMembers: allFolderMembers.filter((f) => folderIds.has(f.folder_id)),
      files,
      versions,
      comments: comments.filter(
        (c) => c.entity_type !== "file" || fileIds.has(c.entity_id),
      ),
      activities: activities.filter(
        (a) => a.entity_type !== "file" || fileIds.has(a.entity_id),
      ),
      checklist,
      collaborators,
      templates,
    });
  },
);
