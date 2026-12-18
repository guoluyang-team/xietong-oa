import { exposeTelemetry } from "../../../packages/server/telemetry.ts";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { assert, id, textField } from "../../../packages/server/core.ts";
import {
  contentType,
  makePreview,
  safeName,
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
  base = "/api/library/v1/teams/:teamId";
const admin = () => identity().role === "admin";
exposeTelemetry(app, "library", release.version, () => one("SELECT 1"), true);
app.get("/health", async (_req, res) => {
  await one("SELECT 1");
  res.json({
    ok: true,
    module: "library",
    version: release.version,
    api_version: 1,
  });
});
app.use(base, authenticate("library"));
async function folderAccess(fid: string, db?: DB, write = false) {
  const f = await one(
    "SELECT * FROM folders WHERE id=?" + (write ? " FOR UPDATE" : ""),
    [fid],
    db,
  );
  assert(f, "目录不存在", 404);
  const member = await one(
    "SELECT * FROM folder_members WHERE folder_id=? AND user_id=?",
    [fid, identity().id],
    db,
  );
  assert(admin() || !f.restricted || member, "无权访问此目录", 403);
  assert(!write || admin() || member?.can_write, "你只有此目录的查看权限", 403);
  return f;
}
async function fileAccess(
  fid: string,
  db?: DB,
  write = false,
  trash = false,
  dest?: string,
) {
  let f = await one("SELECT * FROM files WHERE id=?", [fid], db);
  assert(f, "文件不存在", 404);
  for (const folder of [
    ...new Set([f.folder_id, ...(dest ? [dest] : [])]),
  ].sort())
    await folderAccess(folder, db, write);
  if (write) {
    const current = await one(
      "SELECT * FROM files WHERE id=? FOR UPDATE",
      [fid],
      db,
    );
    assert(
      current?.folder_id === f.folder_id,
      "文件位置已变化，请刷新后重试",
      409,
    );
    f = current;
  }
  assert(trash || !f.deleted_at, "文件已移入回收站", 404);
  return f;
}
async function audit(db: DB, entity: string, action: string, detail = "") {
  await run(
    "INSERT INTO audit_log(id,actor_id,entity_id,action,detail) VALUES(?,?,?,?,?)",
    [id(), identity().id, entity, action, detail],
    db,
  );
}
const folderSchema = z
  .object({
    name: textField(120),
    restricted: z.boolean(),
    user_ids: z.array(z.uuid()).max(200).default([]),
    write_ids: z.array(z.uuid()).max(200).default([]),
  })
  .strict();
async function saveFolder(
  db: DB,
  fid: string,
  data: z.infer<typeof folderSchema>,
) {
  const ids = [...new Set([...data.user_ids, ...data.write_ids])];
  checkPeople(ids);
  await run("DELETE FROM folder_members WHERE folder_id=?", [fid], db);
  for (const uid of ids)
    await run(
      "INSERT INTO folder_members(folder_id,user_id,can_write) VALUES(?,?,?)",
      [fid, uid, data.write_ids.includes(uid)],
      db,
    );
}
app.get(base + "/bootstrap", async (_req, res) => {
  const all = await rows("SELECT * FROM folders ORDER BY name"),
    members = await rows("SELECT * FROM folder_members");
  const folders = all
    .filter(
      (f) =>
        admin() ||
        !f.restricted ||
        members.some(
          (m) => m.folder_id === f.id && m.user_id === identity().id,
        ),
    )
    .map((f) => ({
      ...f,
      can_write:
        admin() ||
        members.some(
          (m) =>
            m.folder_id === f.id && m.user_id === identity().id && m.can_write,
        ),
    }));
  const scope = folders.map((f) => f.id),
    files = scope.length
      ? await rows(
          "SELECT * FROM files WHERE folder_id IN (?) ORDER BY updated_at DESC",
          [scope],
        )
      : [];
  const visible = files.filter(
      (f) =>
        !f.deleted_at || folders.find((d) => d.id === f.folder_id)?.can_write,
    ),
    ids = visible.map((f) => f.id);
  res.json({
    user: identity(),
    users: directory(),
    folders,
    folderMembers: admin() ? members : [],
    files: visible,
    versions: ids.length
      ? await rows(
          "SELECT v.id,v.file_id,v.version,v.mime_type,v.size,v.note,v.uploaded_by,v.created_at,(v.preview_key IS NOT NULL) AS has_preview FROM file_versions v WHERE v.file_id IN (?) AND NOT EXISTS(SELECT 1 FROM file_versions newer WHERE newer.file_id=v.file_id AND newer.version>v.version) ORDER BY v.version DESC",
          [ids],
        )
      : [],
  });
});
app.get(base + "/files/:id/versions", async (req, res) => {
  const file = await fileAccess(String(req.params.id));
  res.json(
    await rows(
      "SELECT id,file_id,version,mime_type,size,note,uploaded_by,created_at,(preview_key IS NOT NULL) AS has_preview FROM file_versions WHERE file_id=? ORDER BY version DESC",
      [file.id],
    ),
  );
});
app.post(base + "/folders", async (req, res) => {
  assert(admin(), "仅资料管理员可创建目录", 403);
  const data = folderSchema.parse(req.body),
    fid = id();
  await transaction(async (db) => {
    await run(
      "INSERT INTO folders(id,name,restricted,created_by) VALUES(?,?,?,?)",
      [fid, data.name, data.restricted, identity().id],
      db,
    );
    await saveFolder(db, fid, data);
    await audit(db, fid, "创建目录", data.name);
  });
  res.status(201).json({ id: fid });
});
app.patch(base + "/folders/:id", async (req, res) => {
  assert(admin(), "仅资料管理员可调整目录权限", 403);
  const data = folderSchema.parse(req.body);
  await transaction(async (db) => {
    const current = await one(
      "SELECT * FROM folders WHERE id=? FOR UPDATE",
      [req.params.id],
      db,
    );
    assert(current, "目录不存在", 404);
    await run(
      "UPDATE folders SET name=?,restricted=? WHERE id=?",
      [data.name, data.restricted, req.params.id],
      db,
    );
    await saveFolder(db, req.params.id as string, data);
    await audit(db, req.params.id as string, "更新目录权限", data.name);
  });
  res.json({ ok: true });
});
app.post(base + "/files", upload.single("file"), async (req, res) => {
  const data = z
    .object({
      folder_id: z.uuid(),
      file_id: z.uuid().optional(),
      tags: z.string().max(255).default(""),
      note: z.string().max(500).default(""),
    })
    .strict()
    .parse(req.body);
  assert(req.file, "请选择文件");
  const name = uploadName(req.file),
    fid = data.file_id || id(),
    vid = id(),
    key = teamObjectKey("library", `${fid}/${vid}/${name}`);
  let stored = false,
    preview: string | null = null;
  try {
    await transaction(async (db) => {
      await folderAccess(data.folder_id, db, true);
      if (data.file_id) {
        const f = await fileAccess(fid, db, true);
        assert(f.folder_id === data.folder_id, "文件目录不一致", 409);
        assert(
          path.extname(f.name).toLowerCase() ===
            path.extname(name).toLowerCase(),
          "新版本须使用相同文件格式",
        );
      } else
        assert(
          !(await one(
            "SELECT id FROM files WHERE folder_id=? AND name=? AND deleted_at IS NULL",
            [data.folder_id, name],
            db,
          )),
          "目录中已有同名文件，请上传新版本",
          409,
        );
      await putObject(key, req.file!.buffer, contentType(name));
      stored = true;
      preview = await makePreview(key, name, req.file!.buffer);
      if (!data.file_id)
        await run(
          "INSERT INTO files(id,folder_id,name,tags,created_by) VALUES(?,?,?,?,?)",
          [fid, data.folder_id, name, data.tags, identity().id],
          db,
        );
      const next = await one(
        "SELECT COALESCE(MAX(version),0)+1 AS n FROM file_versions WHERE file_id=?",
        [fid],
        db,
      );
      await run(
        "INSERT INTO file_versions(id,file_id,version,object_key,mime_type,size,note,uploaded_by,preview_key) VALUES(?,?,?,?,?,?,?,?,?)",
        [
          vid,
          fid,
          next.n,
          key,
          contentType(name),
          req.file!.size,
          data.note,
          identity().id,
          preview,
        ],
        db,
      );
      await run("UPDATE files SET updated_at=NOW() WHERE id=?", [fid], db);
      await audit(db, fid, data.file_id ? "上传新版本" : "上传文件", name);
    });
  } catch (e) {
    if (stored) await deleteObject(key).catch(() => {});
    if (preview) await deleteObject(preview).catch(() => {});
    throw e;
  }
  res.status(201).json({ id: fid, version_id: vid });
});
app.patch(base + "/files/:id", async (req, res) => {
  const data = z
    .object({
      name: textField(240),
      folder_id: z.uuid(),
      tags: z.string().max(255).default(""),
      official: z.boolean().default(false),
    })
    .strict()
    .parse(req.body);
  await transaction(async (db) => {
    const f = await fileAccess(
      req.params.id as string,
      db,
      true,
      false,
      data.folder_id,
    );
    assert(safeName(data.name) === data.name, "文件名无效");
    assert(
      path.extname(f.name).toLowerCase() ===
        path.extname(data.name).toLowerCase(),
      "不能更改文件格式",
    );
    assert(
      !(await one(
        "SELECT id FROM files WHERE folder_id=? AND name=? AND id<>? AND deleted_at IS NULL",
        [data.folder_id, data.name, f.id],
        db,
      )),
      "目标目录已有同名文件",
      409,
    );
    await run(
      "UPDATE files SET name=?,folder_id=?,tags=?,official=? WHERE id=?",
      [data.name, data.folder_id, data.tags, data.official, f.id],
      db,
    );
    await audit(db, f.id, "更新文件", data.name);
  });
  res.json({ ok: true });
});
app.post(base + "/files/:id/trash", async (req, res) => {
  const { restore } = z
    .object({ restore: z.boolean() })
    .strict()
    .parse(req.body);
  await transaction(async (db) => {
    const f = await fileAccess(req.params.id as string, db, true, true);
    if (restore)
      assert(
        !(await one(
          "SELECT id FROM files WHERE folder_id=? AND name=? AND id<>? AND deleted_at IS NULL",
          [f.folder_id, f.name, f.id],
          db,
        )),
        "目录中已有同名文件",
        409,
      );
    await run(
      "UPDATE files SET deleted_at=? WHERE id=?",
      [restore ? null : new Date(), f.id],
      db,
    );
    await audit(db, f.id, restore ? "恢复文件" : "移入回收站", f.name);
  });
  res.json({ ok: true });
});
app.get(base + "/files/:id/record", async (req, res) => {
  const f = await fileAccess(req.params.id as string);
  const versions = await rows(
    "SELECT * FROM file_versions WHERE file_id=? ORDER BY version DESC",
    [f.id],
  );
  const events = await rows(
    "SELECT * FROM audit_log WHERE entity_id=? ORDER BY created_at,id",
    [f.id],
  );
  await sendRecord(
    req,
    res,
    {
      title: f.name,
      fields: {
        文件名: f.name,
        标签: f.tags || "—",
        正式文件: f.official ? "是" : "否",
        创建人: personName(f.created_by),
      },
      sections: [
        {
          title: "文件版本",
          rows: versions.map((v) => ({
            版本: v.version,
            上传人: personName(v.uploaded_by),
            时间: v.created_at,
            说明: v.note,
          })),
        },
        {
          title: "维护记录",
          rows: events.map((e) => ({
            时间: e.created_at,
            成员: personName(e.actor_id),
            操作: e.action,
            说明: e.detail,
          })),
        },
      ],
    },
    versions.map((v) => ({
      name: `V${v.version}-${f.name}`,
      object_key: v.object_key,
    })),
  );
});
app.get(base + "/files/:id/content", async (req, res) => {
  const f = await fileAccess(req.params.id as string);
  const v = req.query.version
    ? await one("SELECT * FROM file_versions WHERE file_id=? AND id=?", [
        f.id,
        req.query.version,
      ])
    : await one(
        "SELECT * FROM file_versions WHERE file_id=? ORDER BY version DESC LIMIT 1",
        [f.id],
      );
  assert(v, "版本不存在", 404);
  const preview = req.query.preview === "1" && v.preview_key;
  await sendObject(
    res,
    preview ? v.preview_key : v.object_key,
    preview ? f.name + ".pdf" : f.name,
    preview ? "application/pdf" : v.mime_type,
    req.query.download === "1",
  );
});
finishHttp(app);
if (process.argv[1] === fileURLToPath(import.meta.url))
  void (async () => {
    await initStorage();
    app.listen(
      Number(process.env.PORT || 3004),
      process.env.HOST || "127.0.0.1",
      () => console.log("资料中心服务已启动"),
    );
  })();
