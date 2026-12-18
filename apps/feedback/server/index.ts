import { exposeTelemetry } from "../../../packages/server/telemetry.ts";
import { Router } from "express";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { assert, date, id, textField } from "../../../packages/server/core.ts";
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
  directory,
  identity,
  identityTeam,
  productAccess,
  identityApplications,
} from "../../../packages/server/identity.ts";
import { sendRecord } from "../../../packages/server/record-export.ts";
import {
  deleteObject,
  initStorage,
  putObject,
} from "../../../packages/server/storage.ts";
import {
  teamContext,
  teamObjectKey,
} from "../../../packages/server/team-context.ts";
import release from "../package.json";
import {
  canReadFeedback,
  feedbackActions,
  feedbackScopes,
  feedbackStates,
  feedbackTypes,
} from "../shared/policy.ts";
import { one, rows, run, transaction, type DB } from "./db.ts";
import { supportAudit, supportRouter, supportTeamRouter } from "./support.ts";

export const app = createHttpApp();
exposeTelemetry(app, "feedback", release.version, () => one("SELECT 1"), true);
const base = "";
const router = Router({ mergeParams: true });
const fingerprint = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const keys = <T extends object>(value: T) =>
  Object.keys(value) as [keyof T & string, ...(keyof T & string)[]];
const attachmentIds = z
  .array(z.uuid())
  .max(10)
  .default([])
  .refine((a) => new Set(a).size === a.length, "附件不能重复");
const requestKey = z.uuid({ error: "请求标识无效，请重新打开操作窗口" });
const occurredAt = z
  .string()
  .refine(
    (v) =>
      v === "" ||
      (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) &&
        date.safeParse(v.slice(0, 10)).success &&
        Number(v.slice(11, 13)) < 24 &&
        Number(v.slice(14, 16)) < 60),
    "发生时间无效",
  )
  .default("");
const input = z
  .object({
    type: z.enum(keys(feedbackTypes)),
    scope: z.string().max(40),
    title: textField(160),
    description: textField(10000),
    occurred_at: occurredAt,
    attachment_ids: attachmentIds,
    request_key: requestKey,
  })
  .strict()
  .refine(
    (v) => v.type === "issue" || !v.occurred_at,
    "改进建议不填写发生时间",
  );
const messageInput = z
  .object({
    action: z.enum([
      "reply",
      "start",
      "claim",
      "release",
      "takeover",
      "request_info",
      "close",
      "withdraw",
      "reopen",
    ]),
    body: z.string().trim().max(10000).default(""),
    result: z
      .enum(["resolved", "explained", "deferred", "duplicate"])
      .optional(),
    attachment_ids: attachmentIds,
    request_key: requestKey,
  })
  .strict();

app.get("/health", async (_req, res) => {
  await one("SELECT 1");
  res.json({
    ok: true,
    module: "feedback",
    version: release.version,
    api_version: 1,
  });
});
router.use((_req, res, next) => {
  assert(
    ["member", "admin", "support"].includes(identity().role),
    "没有意见反馈权限",
    403,
  );
  res.setHeader("Cache-Control", "private, no-store");
  next();
});
async function access(fid: string, db?: DB, lock = false) {
  const f = await one(
    "SELECT * FROM feedback WHERE id=?" + (lock ? " FOR UPDATE" : ""),
    [fid],
    db,
  );
  assert(f && canReadFeedback(identity(), f), "反馈不存在或没有访问权限", 404);
  if (productAccess() === "support")
    await supportAudit(lock ? "处理或查看反馈" : "查看反馈", f.id);
  return f;
}
function checkRevision(f: any, expected?: string) {
  assert(
    expected !== undefined && /^\d+$/.test(expected),
    "请重新打开反馈后操作",
    428,
  );
  assert(
    String(f.revision) === expected,
    "反馈已有新进展，请刷新核对后重新提交",
    409,
  );
}
function present(f: any) {
  const person = directory().find((u) => u.id === f.creator_id);
  return {
    ...f,
    creator_name: f.creator_name || person?.name || "未命名成员",
    permissions: feedbackActions(identity(), f),
  };
}
const safeColumns =
  "f.team_id,f.team_name,f.team_code,f.creator_name,f.id,f.code,f.creator_id,f.type,f.scope,f.title,f.description,f.occurred_at,f.status,f.result,f.handler_id,f.handler_name,f.handler_role,f.handled_at,f.revision,f.created_at,f.updated_at";
router.get(base + "/bootstrap", (_req, res) =>
  res.json({
    user: identity(),
    scopes: feedbackScopes(identityApplications()),
    users:
      identity().role === "admin"
        ? directory().map((u) => ({ id: u.id, name: u.name, active: u.active }))
        : [],
  }),
);
router.get(base + "/feedback", async (req, res) => {
  const query = z
    .object({
      q: z.string().trim().max(160).default(""),
      status: z.enum(["", ...keys(feedbackStates)]).default(""),
      type: z.enum(["", ...keys(feedbackTypes)]).default(""),
      scope: z.string().max(40).default(""),
      view: z.enum(["all", "mine"]).default("all"),
      unread: z.enum(["0", "1"]).default("0"),
      assignment: z.enum(["", "unassigned", "assigned_to_me"]).default(""),
      creator: z.union([z.literal(""), z.uuid()]).default(""),
      page: z.coerce.number().int().min(1).max(1000000).default(1),
      page_size: z.coerce.number().int().min(1).max(50).default(20),
    })
    .strict()
    .parse(req.query);
  const u = identity(),
    clauses = ["1=1"],
    values: any[] = [];
  if (u.role !== "admin" || query.view === "mine") {
    clauses.push("f.creator_id=?");
    values.push(u.id);
  }
  if (query.assignment && u.role === "admin") {
    clauses.push(
      query.assignment === "unassigned"
        ? "f.handler_id IS NULL"
        : "f.handler_id=?",
    );
    if (query.assignment === "assigned_to_me") values.push(u.id);
  }
  if (query.creator) {
    clauses.push("f.creator_id=?");
    values.push(query.creator);
  }
  assert(
    !query.scope ||
      Object.hasOwn(feedbackScopes(identityApplications()), query.scope),
    "范围无效",
  );
  for (const k of ["type", "scope"] as const)
    if (query[k]) {
      clauses.push(`f.${k}=?`);
      values.push(query[k]);
    }
  if (query.q) {
    clauses.push(
      "(LOCATE(?,f.code)>0 OR LOCATE(?,f.title)>0 OR LOCATE(?,f.description)>0 OR EXISTS(SELECT 1 FROM messages s WHERE s.feedback_id=f.id AND LOCATE(?,s.body)>0))",
    );
    values.push(query.q, query.q, query.q, query.q);
  }
  const unread =
    "EXISTS(SELECT 1 FROM messages m WHERE m.feedback_id=f.id AND m.author_id<>? AND m.sequence>COALESCE(r.last_sequence,0))";
  const join =
    "FROM feedback f LEFT JOIN readers r ON r.feedback_id=f.id AND r.user_id=?";
  if (query.unread === "1") {
    clauses.push(unread);
    values.push(u.id);
  }
  const where = clauses.join(" AND ");
  const counts = Object.fromEntries(keys(feedbackStates).map((s) => [s, 0]));
  for (const c of await rows(
    `SELECT f.status,COUNT(*) AS n ${join} WHERE ${where} GROUP BY f.status`,
    [u.id, ...values],
  ))
    counts[c.status] = Number(c.n);
  const total = query.status
    ? counts[query.status]
    : Object.values(counts).reduce((a, b) => a + b, 0);
  if (query.status) {
    clauses.push("f.status=?");
    values.push(query.status);
  }
  const items = await rows(
    `SELECT ${safeColumns},${unread} AS unread ${join} WHERE ${clauses.join(" AND ")} ORDER BY f.updated_at DESC,f.id DESC LIMIT ? OFFSET ?`,
    [
      u.id,
      u.id,
      ...values,
      query.page_size,
      (query.page - 1) * query.page_size,
    ],
  );
  res.json({
    items: items.map(present),
    counts,
    total,
    page: query.page,
    page_size: query.page_size,
  });
});
async function bindAttachments(
  db: DB,
  ids: string[],
  fid: string,
  mid: string,
) {
  // A stable locking order also protects against concurrent binding or cleanup.
  for (const aid of [...ids].sort()) {
    const a = await one(
      "SELECT *,expires_at>NOW() AS available FROM attachments WHERE id=? FOR UPDATE",
      [aid],
      db,
    );
    assert(
      a && a.uploaded_by === identity().id && !a.feedback_id && a.available,
      "附件无效、已过期或不属于当前账号",
      409,
    );
    await run(
      "UPDATE attachments SET feedback_id=?,message_id=?,expires_at=NULL WHERE id=?",
      [fid, mid, aid],
      db,
    );
  }
}
async function addMessage(
  db: DB,
  f: any,
  data: { action: string; body: string; result?: string; request_key: string },
  hash: string,
  before: string | null,
) {
  const mid = id(),
    u = identity();
  const inserted = await run(
    "INSERT INTO messages(id,feedback_id,author_id,author_role,perspective,action,body,result,resulting_status,revision,request_key,request_hash,author_name) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [
      mid,
      f.id,
      u.id,
      u.role,
      u.role !== "support" &&
      u.id === f.creator_id &&
      ![
        "start",
        "request_info",
        "close",
        "claim",
        "release",
        "takeover",
      ].includes(data.action)
        ? "submitter"
        : "operator",
      data.action,
      data.body,
      data.result || null,
      f.status,
      f.revision,
      data.request_key,
      hash,
      u.name,
    ],
    db,
  );
  if (before !== f.status)
    await run(
      "INSERT INTO history(id,feedback_id,message_id,actor_id,from_status,to_status,actor_name) VALUES(?,?,?,?,?,?,?)",
      [id(), f.id, mid, u.id, before, f.status, u.name],
      db,
    );
  return {
    id: f.id,
    message_id: mid,
    sequence: inserted.insertId,
    revision: f.revision,
    status: f.status,
  };
}
router.post(base + "/feedback", async (req, res) => {
  const data = input.parse(req.body),
    hash = fingerprint(data),
    uid = identity().id;
  const replay = async () => {
    const old = await one(
      "SELECT id,create_hash FROM feedback WHERE creator_id=? AND create_key=?",
      [uid, data.request_key],
    );
    if (!old) return null;
    assert(old.create_hash === hash, "请求标识已用于不同内容，请重新提交", 409);
    return { id: old.id };
  };
  const existing = await replay();
  if (existing) {
    res.json(existing);
    return;
  }
  assert(
    Object.hasOwn(feedbackScopes(identityApplications()), data.scope),
    "反馈范围不可用",
  );
  try {
    const result = await transaction(async (db) => {
      const fid = id(),
        code =
          "FK-" + randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase();
      await run(
        "INSERT INTO feedback(id,code,creator_id,type,scope,title,description,occurred_at,create_key,create_hash,creator_name,team_name,team_code) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [
          fid,
          code,
          uid,
          data.type,
          data.scope,
          data.title,
          data.description,
          data.occurred_at ? data.occurred_at.replace("T", " ") + ":00" : null,
          data.request_key,
          hash,
          identity().name,
          identityTeam()!.name,
          identityTeam()!.code,
        ],
        db,
      );
      const result = await addMessage(
        db,
        { id: fid, creator_id: uid, status: "pending", revision: 1 },
        { action: "created", body: "", request_key: data.request_key },
        hash,
        null,
      );
      await bindAttachments(db, data.attachment_ids, fid, result.message_id);
      return result;
    });
    res.status(201).json(result);
  } catch (error: any) {
    if (error.code === "ER_DUP_ENTRY") {
      const old = await replay();
      if (old) {
        res.json(old);
        return;
      }
    }
    throw error;
  }
});
router.get(base + "/feedback/:id", async (req, res) => {
  const result = await transaction(async (db) => {
    const f = await access(req.params.id as string, db, true);
    const messages = await rows(
      "SELECT id,sequence,author_name,author_id,author_role,perspective,action,body,result,resulting_status,revision,created_at FROM messages WHERE feedback_id=? ORDER BY sequence",
      [f.id],
      db,
    );
    const attachments = await rows(
      "SELECT id,message_id,name,mime_type,size,preview_key IS NOT NULL AS preview_available,created_at FROM attachments WHERE feedback_id=? ORDER BY created_at,id",
      [f.id],
      db,
    );
    const history = await rows(
      "SELECT h.*,m.action FROM history h JOIN messages m ON m.id=h.message_id WHERE h.feedback_id=? ORDER BY m.sequence",
      [f.id],
      db,
    );
    const { create_key, create_hash, ...safe } = f;
    return {
      ...present(safe),
      messages: messages.map((m) => ({
        ...m,
        author_name:
          m.author_name ||
          directory().find((u) => u.id === m.author_id)?.name ||
          "未命名成员",
      })),
      attachments,
      history: history.map((h) => ({
        ...h,
        actor_name:
          h.actor_name ||
          directory().find((u) => u.id === h.actor_id)?.name ||
          "未命名成员",
      })),
      last_sequence: messages.at(-1)?.sequence || 0,
    };
  });
  if (req.query.format) {
    if (productAccess() === "support")
      await supportAudit("导出反馈", result.id);
    await sendRecord(
      req,
      res,
      {
        title: result.title,
        teamName: result.team_name,
        fields: {
          编号: result.code,
          提交人: result.creator_name,
          状态: feedbackStates[result.status as keyof typeof feedbackStates]
            ?.label,
          原始反馈: result.description,
        },
        sections: [
          {
            title: "沟通记录",
            rows: result.messages.map((m: any) => ({
              时间: m.created_at,
              成员: m.author_name,
              内容: m.body,
            })),
          },
        ],
      },
      await rows(
        "SELECT name,object_key FROM attachments WHERE feedback_id=? ORDER BY created_at,id",
        [result.id],
      ),
    );
    return;
  }
  res.json(result);
});
router.post(base + "/feedback/:id/messages", async (req, res) => {
  const data = messageInput.parse(req.body),
    hash = fingerprint(data);
  if (!["start", "claim"].includes(data.action))
    assert(
      data.body || (data.action === "reply" && data.attachment_ids.length),
      "请填写说明",
    );
  if (["start", "claim"].includes(data.action))
    assert(!data.body && !data.attachment_ids.length, "此操作不附带回复或文件");
  if (["release", "takeover"].includes(data.action))
    assert(!data.attachment_ids.length, "处理人变更不附带文件");
  assert(
    data.action === "close" ? !!data.result : !data.result,
    "处理结论仅在结束处理时填写",
  );
  const result = await transaction(async (db) => {
    const f = await access(req.params.id as string, db, true);
    const old = await one(
      "SELECT id,sequence,revision,resulting_status,request_hash FROM messages WHERE feedback_id=? AND author_id=? AND request_key=?",
      [f.id, identity().id, data.request_key],
      db,
    );
    if (old) {
      assert(
        old.request_hash === hash,
        "请求标识已用于不同内容，请重新提交",
        409,
      );
      return {
        id: f.id,
        message_id: old.id,
        sequence: old.sequence,
        revision: old.revision,
        status: old.resulting_status,
      };
    }
    checkRevision(f, req.get("If-Match"));
    assert(
      feedbackActions(identity(), f)[data.action],
      "当前状态或角色不能执行此操作",
      403,
    );
    const before = f.status;
    const operator = ["admin", "support"].includes(identity().role);
    if (
      ["claim", "takeover"].includes(data.action) ||
      (!f.handler_id &&
        operator &&
        (["start", "request_info", "close"].includes(data.action) ||
          (data.action === "reply" &&
            (productAccess() === "support" || f.creator_id !== identity().id))))
    ) {
      f.handler_id = identity().id;
      f.handler_name = identity().name;
      f.handler_role = identity().role;
      f.handled_at = new Date();
    }
    if (["release", "reopen"].includes(data.action)) {
      f.handler_id = null;
      f.handler_name = null;
      f.handler_role = null;
      f.handled_at = null;
    }
    if (data.action === "start") f.status = "processing";
    if (data.action === "request_info") f.status = "waiting";
    if (
      data.action === "reply" &&
      f.status === "waiting" &&
      !(productAccess() === "support") &&
      f.creator_id === identity().id
    )
      f.status = "processing";
    if (data.action === "close" || data.action === "withdraw") {
      f.status = "closed";
      f.result = data.action === "withdraw" ? "withdrawn" : data.result;
    }
    if (data.action === "reopen") {
      f.status = "pending";
      f.result = null;
    }
    f.revision++;
    await run(
      "UPDATE feedback SET status=?,result=?,handler_id=?,handler_name=?,handler_role=?,handled_at=?,revision=?,updated_at=CURRENT_TIMESTAMP(3) WHERE id=?",
      [
        f.status,
        f.result,
        f.handler_id,
        f.handler_name,
        f.handler_role,
        f.handled_at,
        f.revision,
        f.id,
      ],
      db,
    );
    const result = await addMessage(
      db,
      f,
      { ...data, result: f.result || undefined },
      hash,
      before,
    );
    await bindAttachments(db, data.attachment_ids, f.id, result.message_id);
    return result;
  });
  res.json(result);
});
router.post(base + "/feedback/:id/read", async (req, res) => {
  const { sequence } = z
    .object({ sequence: z.number().int().positive().safe() })
    .strict()
    .parse(req.body);
  await transaction(async (db) => {
    const f = await access(req.params.id as string, db);
    assert(
      await one(
        "SELECT 1 FROM messages WHERE feedback_id=? AND sequence=?",
        [f.id, sequence],
        db,
      ),
      "阅读位置无效",
    );
    await run(
      "INSERT INTO readers(feedback_id,user_id,last_sequence) VALUES(?,?,?) ON DUPLICATE KEY UPDATE last_sequence=GREATEST(last_sequence,?)",
      [f.id, identity().id, sequence, sequence],
      db,
    );
  });
  res.json({ ok: true });
});

export async function cleanupExpiredAttachments() {
  const expired = await rows(
    "SELECT id FROM attachments WHERE feedback_id IS NULL AND expires_at<=NOW() ORDER BY id LIMIT 100",
  );
  for (const { id: aid } of expired)
    await transaction(async (db) => {
      const a = await one(
        "SELECT *,expires_at<=NOW() AS expired FROM attachments WHERE id=? FOR UPDATE",
        [aid],
        db,
      );
      if (!a || a.feedback_id || !a.expired) return;
      await deleteObject(a.object_key);
      if (a.preview_key) await deleteObject(a.preview_key);
      await run("DELETE FROM attachments WHERE id=?", [aid], db);
    });
}
const cleanupPromises = new Map<string, Promise<void>>();
router.use(base, (_req, _res, next) => {
  // Upload traffic opportunistically cleans expired unbound objects; the CLI also supports scheduled cleanup.
  const teamId = teamContext().teamId;
  if (!(productAccess() === "support") && !cleanupPromises.has(teamId)) {
    const cleanupPromise = cleanupExpiredAttachments()
      .catch((error) => console.error("反馈暂存文件清理失败", error))
      .finally(() => {
        cleanupPromises.delete(teamId);
      });
    cleanupPromises.set(teamId, cleanupPromise);
  }
  next();
});
router.post(base + "/attachments", upload.single("file"), async (req, res) => {
  assert(req.file, "请选择文件");
  const aid = id(),
    name = uploadName(req.file),
    mime = contentType(name),
    key = teamObjectKey("feedback", `uploads/${identity().id}/${aid}/${name}`);
  let preview: string | null = null;
  try {
    await putObject(key, req.file.buffer, mime);
    preview = await makePreview(key, name, req.file.buffer);
    await run(
      "INSERT INTO attachments(id,uploaded_by,name,object_key,preview_key,mime_type,size,expires_at) VALUES(?,?,?,?,?,?,?,DATE_ADD(NOW(),INTERVAL 24 HOUR))",
      [aid, identity().id, name, key, preview, mime, req.file.size],
    );
    res
      .status(201)
      .json({ id: aid, name, mime_type: mime, size: req.file.size });
  } catch (error) {
    await Promise.allSettled([
      deleteObject(key),
      ...(preview ? [deleteObject(preview)] : []),
    ]);
    throw error;
  }
});
router.delete(base + "/attachments/:id", async (req, res) => {
  await transaction(async (db) => {
    const a = await one(
      "SELECT * FROM attachments WHERE id=? FOR UPDATE",
      [req.params.id],
      db,
    );
    assert(
      a && a.uploaded_by === identity().id && !a.feedback_id,
      "只能移除本人尚未提交的附件",
      404,
    );
    await deleteObject(a.object_key);
    if (a.preview_key) await deleteObject(a.preview_key);
    await run("DELETE FROM attachments WHERE id=?", [a.id], db);
  });
  res.json({ ok: true });
});
router.get(base + "/attachments/:id/content", async (req, res) => {
  const a = await one(
    "SELECT *,expires_at>NOW() AS available FROM attachments WHERE id=?",
    [req.params.id],
  );
  assert(a, "文件不存在", 404);
  if (productAccess() === "support") {
    assert(a.feedback_id, "暂存附件不可访问", 404);
    await supportAudit("下载反馈附件", a.id);
  }
  if (a.feedback_id) await access(a.feedback_id);
  else
    assert(
      a.uploaded_by === identity().id && a.available,
      "文件不存在或没有访问权限",
      404,
    );
  const preview = req.query.preview === "1" && a.preview_key;
  await sendObject(
    res,
    preview || a.object_key,
    preview ? a.name + ".pdf" : a.name,
    preview ? "application/pdf" : a.mime_type,
    req.query.download === "1",
  );
});
app.use("/api/feedback/v1/support/teams/:teamId", supportTeamRouter, router);
app.use("/api/feedback/v1/support", supportRouter);
app.use("/api/feedback/v1/teams/:teamId", authenticate("feedback"), router);
finishHttp(app);
if (process.argv[1] === fileURLToPath(import.meta.url))
  void (async () => {
    await initStorage();
    app.listen(
      Number(process.env.PORT || 3009),
      process.env.HOST || "127.0.0.1",
      () => console.log("意见反馈服务已启动"),
    );
  })();
