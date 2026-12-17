import archiver from "archiver";
import { Router } from "express";
import multer from "multer";
import path from "node:path";
import { z } from "zod";
import {
  contentType,
  makePreview,
  safeName,
} from "../../../packages/server/files.ts";
import { identity, identityTeam } from "../../../packages/server/identity.ts";
import {
  personName,
  printRecord,
  sendRecord,
} from "../../../packages/server/record-export.ts";
import {
  deleteObject,
  getObject,
  putObject,
} from "../../../packages/server/storage.ts";
import { teamObjectKey } from "../../../packages/server/team-context.ts";
import {
  activity,
  assert,
  checkMember,
  fileAccess,
  folderAccess,
  id,
  projectAccess,
  related,
  textField,
} from "./core.ts";
import { one, rows, run, transaction } from "./db.ts";
export const fileRouter = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024, files: 1, fields: 12 },
});
fileRouter.post("/projects/:id/folders", async (req, res) => {
  const data = z
    .object({
      name: textField(120),
      restricted: z.boolean().default(false),
      user_ids: z.array(z.uuid()).default([]),
    })
    .parse(req.body);
  const fid = id();
  await transaction(async (db) => {
    const p = await projectAccess(
      req.params.id as string,
      res.locals.user,
      db,
      true,
      data.restricted,
    );
    for (const uid of data.user_ids) await checkMember(p.id, uid, db);
    await run(
      "INSERT INTO folders(id,project_id,name,restricted) VALUES(?,?,?,?)",
      [fid, p.id, data.name, data.restricted],
      db,
    );
    for (const uid of new Set(data.user_ids))
      await run(
        "INSERT INTO folder_members(folder_id,user_id) VALUES(?,?)",
        [fid, uid],
        db,
      );
    await activity(
      db,
      p.id,
      res.locals.user.id,
      "新建了资料目录",
      data.restricted ? "新增受限目录" : data.name,
    );
  });
  res.json({ id: fid });
});
const folderPlan = z
  .object({
    name: textField(120),
    restricted: z.boolean().default(false),
    user_ids: z.array(z.uuid()).max(200).default([]),
  })
  .strict();
fileRouter.patch("/folders/:id", async (req, res) => {
  const data = folderPlan.parse(req.body);
  await transaction(async (db) => {
    let f = await one("SELECT * FROM folders WHERE id=?", [req.params.id], db);
    assert(f, "目录不存在", 404);
    f = await folderAccess(f.id, f.project_id, res.locals.user, db, true, true);
    for (const uid of data.user_ids) await checkMember(f.project_id, uid, db);
    await run("DELETE FROM folder_members WHERE folder_id=?", [f.id], db);
    for (const uid of new Set(data.user_ids))
      await run(
        "INSERT INTO folder_members(folder_id,user_id) VALUES(?,?)",
        [f.id, uid],
        db,
      );
    await run(
      "UPDATE folders SET name=?,restricted=? WHERE id=?",
      [data.name, data.restricted, f.id],
      db,
    );
    await activity(
      db,
      f.project_id,
      res.locals.user.id,
      "调整了资料目录权限",
      "更新了目录名称与成员权限",
      "folder",
      f.id,
    );
  });
  res.json({ ok: true });
});
fileRouter.post(
  "/projects/:id/files",
  async (req, res, next) => {
    await projectAccess(req.params.id as string, res.locals.user);
    next();
  },
  upload.single("file"),
  async (req, res) => {
    const data = z
      .object({
        folder_id: z.uuid(),
        file_id: z.uuid().optional(),
        task_id: z.uuid().optional(),
        note: z.string().max(500).default(""),
        tags: z.string().max(255).default(""),
      })
      .parse(req.body);
    const projectId = req.params.id as string;
    assert(req.file, "请选择要上传的文件");
    let name = req.file.originalname;
    const decoded = Buffer.from(name, "latin1").toString("utf8");
    if (!decoded.includes("\uFFFD")) name = decoded;
    name = safeName(name);
    assert(name, "文件名无效");
    const fileId = data.file_id || id(),
      versionId = id(),
      key = teamObjectKey(
        "project",
        `${projectId}/${fileId}/${versionId}/${name}`,
      );
    let stored = false,
      previewKey: string | null = null;
    try {
      await transaction(async (db) => {
        await projectAccess(projectId, res.locals.user, db, true);
        await folderAccess(
          data.folder_id,
          projectId,
          res.locals.user,
          db,
          true,
        );
        await related("tasks", data.task_id, projectId, db);
        if (data.file_id) {
          const f = await fileAccess(
            data.file_id,
            res.locals.user,
            db,
            false,
            true,
          );
          assert(
            f.project_id === projectId && f.folder_id === data.folder_id,
            "文件版本必须属于当前资料范围与目录",
          );
          assert(
            path.extname(f.name).toLowerCase() ===
              path.extname(name).toLowerCase(),
            "新版本应使用相同的文件格式",
          );
        } else
          assert(
            !(await one(
              "SELECT id FROM files WHERE project_id=? AND folder_id=? AND name=? AND deleted_at IS NULL",
              [projectId, data.folder_id, name],
              db,
            )),
            "目录中已有同名文件，请在文件详情中上传新版本",
            409,
          );
        await putObject(key, req.file!.buffer, contentType(name));
        stored = true;
        previewKey = await makePreview(key, name, req.file!.buffer);
        if (!data.file_id)
          await run(
            "INSERT INTO files(id,project_id,folder_id,task_id,name,tags,created_by) VALUES(?,?,?,?,?,?,?)",
            [
              fileId,
              projectId,
              data.folder_id,
              data.task_id || null,
              name,
              data.tags,
              res.locals.user.id,
            ],
            db,
          );
        const latest = await one(
          "SELECT COALESCE(MAX(version),0)+1 AS next_version FROM file_versions WHERE file_id=?",
          [fileId],
          db,
        );
        await run(
          "INSERT INTO file_versions(id,file_id,version,object_key,mime_type,size,note,uploaded_by,preview_key) VALUES(?,?,?,?,?,?,?,?,?)",
          [
            versionId,
            fileId,
            latest.next_version,
            key,
            contentType(name),
            req.file!.size,
            data.note,
            res.locals.user.id,
            previewKey,
          ],
          db,
        );
        await run("UPDATE files SET updated_at=NOW() WHERE id=?", [fileId], db);
        await activity(
          db,
          projectId,
          res.locals.user.id,
          data.file_id ? "上传了文件新版本" : "上传了项目资料",
          `${name} · V${latest.next_version}`,
          "file",
          fileId,
        );
      });
    } catch (error) {
      if (stored) await deleteObject(key).catch(() => {});
      if (previewKey) await deleteObject(previewKey).catch(() => {});
      throw error;
    }
    res.status(201).json({ id: fileId, version_id: versionId });
  },
);
fileRouter.patch("/files/:id", async (req, res) => {
  const data = z
    .object({
      name: textField(240),
      folder_id: z.uuid(),
      task_id: z.uuid().nullable().default(null),
      tags: z.string().max(255).default(""),
      official: z.boolean().default(false),
    })
    .parse(req.body);
  await transaction(async (db) => {
    const f = await fileAccess(
      req.params.id as string,
      res.locals.user,
      db,
      false,
      true,
    );
    await folderAccess(data.folder_id, f.project_id, res.locals.user, db, true);
    await related("tasks", data.task_id, f.project_id, db);
    assert(safeName(data.name) === data.name, "文件名不能包含路径或控制字符");
    assert(
      path.extname(f.name).toLowerCase() ===
        path.extname(data.name).toLowerCase(),
      "重命名不能改变文件格式",
    );
    assert(
      !(await one(
        "SELECT id FROM files WHERE folder_id=? AND name=? AND id<>? AND deleted_at IS NULL",
        [data.folder_id, data.name, f.id],
        db,
      )),
      "目标目录中存在同名文件",
    );
    await run(
      "UPDATE files SET name=?,folder_id=?,task_id=?,tags=?,official=? WHERE id=?",
      [data.name, data.folder_id, data.task_id, data.tags, data.official, f.id],
      db,
    );
    await activity(
      db,
      f.project_id,
      res.locals.user.id,
      "更新了资料信息",
      data.name,
      "file",
      f.id,
    );
  });
  res.json({ ok: true });
});
fileRouter.post("/files/:id/trash", async (req, res) => {
  const data = z
    .object({ restore: z.boolean().default(false) })
    .parse(req.body);
  await transaction(async (db) => {
    const f = await fileAccess(
      req.params.id as string,
      res.locals.user,
      db,
      true,
      true,
    );
    if (data.restore)
      assert(
        !(await one(
          "SELECT id FROM files WHERE folder_id=? AND name=? AND deleted_at IS NULL AND id<>?",
          [f.folder_id, f.name, f.id],
          db,
        )),
        "目录中已存在同名文件，请先重命名该文件",
      );
    await run(
      "UPDATE files SET deleted_at=? WHERE id=?",
      [data.restore ? null : new Date(), f.id],
      db,
    );
    await activity(
      db,
      f.project_id,
      res.locals.user.id,
      data.restore ? "恢复了文件" : "移入了回收站",
      f.name,
      "file",
      f.id,
    );
  });
  res.json({ ok: true });
});
fileRouter.get("/files/:id/content", async (req, res) => {
  const f = await fileAccess(req.params.id as string, res.locals.user);
  const v = req.query.version
    ? await one("SELECT * FROM file_versions WHERE file_id=? AND id=?", [
        f.id,
        req.query.version,
      ])
    : await one(
        "SELECT * FROM file_versions WHERE file_id=? ORDER BY version DESC LIMIT 1",
        [f.id],
      );
  assert(v, "文件版本不存在", 404);
  const preview = req.query.preview === "1" && v.preview_key;
  const key = preview ? v.preview_key : v.object_key;
  const mime = preview ? "application/pdf" : v.mime_type;
  const inline =
    req.query.download !== "1" &&
    /^(image\/(png|jpeg|webp|gif)|application\/pdf|text\/plain)$/.test(mime);
  res.setHeader(
    "Content-Type",
    mime === "text/plain" ? "text/plain; charset=utf-8" : mime,
  );
  res.setHeader(
    "Content-Disposition",
    `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(preview ? f.name + ".pdf" : f.name)}`,
  );
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  );
  res.setHeader("Cache-Control", "private, no-store");
  const stream = await getObject(key);
  stream.on("error", () => res.destroy());
  stream.pipe(res);
});
fileRouter.get("/projects/:id/export", async (req, res) => {
  const p = await projectAccess(req.params.id as string, res.locals.user);
  const folders = await rows("SELECT * FROM folders WHERE project_id=?", [
    p.id,
  ]);
  const allowed = [];
  for (const f of folders) {
    try {
      await folderAccess(f.id, p.id, res.locals.user);
      allowed.push(f.id);
    } catch {}
  }
  const files = await rows(
    "SELECT f.*,v.object_key,v.version FROM files f JOIN file_versions v ON v.file_id=f.id WHERE f.project_id=? AND f.folder_id IN (?) AND f.deleted_at IS NULL AND v.version=(SELECT MAX(version) FROM file_versions WHERE file_id=f.id)",
    [p.id, allowed.length ? allowed : ["none"]],
  );
  const tasks = await rows(
    "SELECT * FROM tasks WHERE project_id=? ORDER BY due_date,id",
    [p.id],
  );
  const doc = {
    title: p.name,
    fields: {
      编号: p.code,
      状态: p.status_name,
      负责人: personName(p.owner_id),
      开始日期: p.start_date,
      截止日期: p.due_date,
      说明: p.description,
    },
    sections: [
      {
        title: "项目任务",
        rows: tasks.map((t) => ({
          名称: t.title,
          负责人: personName(t.owner_id),
          状态:
            (
              {
                todo: "未开始",
                doing: "进行中",
                review: "待验收",
                done: "已完成",
                cancelled: "已取消",
              } as any
            )[t.status] || t.status,
          截止日期: t.due_date,
        })),
      },
    ],
  };
  if (req.query.format) {
    await sendRecord(
      req,
      res,
      doc,
      files.map((f) => ({ name: f.name, object_key: f.object_key })),
    );
    return;
  }
  res.setHeader("Content-Type", "application/zip");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename*=UTF-8''${encodeURIComponent(p.name + "-归档资料.zip")}`,
  );
  const archive = archiver("zip", { zlib: { level: 5 } });
  archive.on("error", () => res.destroy());
  res.on("close", () => archive.abort());
  archive.pipe(res);
  archive.append(
    printRecord(
      doc,
      {
        team: identityTeam()?.name || "当前团队",
        actor: identity().name,
        at: new Date().toISOString(),
      },
      files.map((f) => f.name),
    ),
    { name: "项目记录.html" },
  );
  archive.append(
    JSON.stringify(
      {
        project: p.name,
        code: p.code,
        exportedAt: new Date().toISOString(),
        files: files.map((f) => ({
          name: f.name,
          folder: folders.find((folder) => folder.id === f.folder_id)?.name,
          version: f.version,
        })),
      },
      null,
      2,
    ),
    { name: "项目资料清单.json" },
  );
  for (const f of files) {
    const folder = folders.find((x) => x.id === f.folder_id);
    archive.append(await getObject(f.object_key), {
      name: `项目资料/${safeName(folder.name)}/${safeName(f.name)}`,
    });
  }
  await archive.finalize();
});
