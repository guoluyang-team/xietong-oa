import { Router } from "express";
import { z } from "zod";
import {
  assert,
  fileAccess,
  HttpError,
  projectAccess,
  type User,
} from "./core.ts";
import { one, rows, run, transaction, type DB } from "./db.ts";

export const chatRouter = Router();
const cursor = z.coerce.number().int().safe().nonnegative().optional();
async function present(message: any, user: User, db?: DB) {
  const { attachment_id, ...result } = message;
  let attachment = null;
  if (attachment_id) {
    try {
      const file = await fileAccess(attachment_id, user, db);
      assert(file.project_id === message.project_id, "资料不属于此项目", 403);
      attachment = { id: file.id, name: file.name };
    } catch (error) {
      if (!(error instanceof HttpError) || ![403, 404].includes(error.status))
        throw error;
      attachment = { unavailable: true };
    }
  }
  return { ...result, attachment };
}

chatRouter.get("/projects/:id/chat", async (req, res) => {
  const { before, after } = z
    .object({ before: cursor, after: cursor })
    .parse(req.query);
  assert(
    !(before !== undefined && after !== undefined),
    "不能同时指定两个消息游标",
  );
  assert(before !== 0, "历史消息游标无效");
  const p = await projectAccess(req.params.id as string, res.locals.user);
  const list = await rows(
    `SELECT id,project_id,sequence,author_id,body,attachment_id,created_at FROM comments
     WHERE project_id=? AND entity_type='project' AND entity_id=?
     ${before !== undefined ? "AND sequence < ?" : after !== undefined ? "AND sequence > ?" : ""}
     ORDER BY sequence ${after !== undefined ? "ASC" : "DESC"} LIMIT 51`,
    [
      p.id,
      p.id,
      ...(before !== undefined || after !== undefined ? [before ?? after] : []),
    ],
  );
  const page = list.slice(0, 50);
  if (after === undefined) page.reverse();
  res.json({
    messages: await Promise.all(page.map((m) => present(m, res.locals.user))),
    hasMore: list.length > 50,
  });
});

chatRouter.post("/projects/:id/chat", async (req, res) => {
  const data = z
    .object({
      id: z.uuid(),
      body: z.string().trim().max(10000).default(""),
      attachment_id: z.uuid().nullable().default(null),
    })
    .parse(req.body);
  assert(data.body || data.attachment_id, "请输入消息或选择项目资料");
  const message = await transaction(async (db) => {
    const p = await projectAccess(
      req.params.id as string,
      res.locals.user,
      db,
      true,
    );
    const previous = await one(
      "SELECT * FROM comments WHERE id=?",
      [data.id],
      db,
    );
    if (previous) {
      assert(
        previous.project_id === p.id &&
          previous.entity_type === "project" &&
          previous.author_id === res.locals.user.id &&
          previous.body === data.body &&
          previous.attachment_id === data.attachment_id,
        "消息标识已使用，请重新发送",
        409,
      );
    } else {
      if (data.attachment_id) {
        const file = await fileAccess(data.attachment_id, res.locals.user, db);
        assert(file.project_id === p.id, "只能分享当前项目的资料");
      }
      // The project lock keeps cursor order consistent with transaction commit order.
      await run(
        "INSERT INTO comments(id,project_id,entity_type,entity_id,author_id,body,attachment_id) VALUES(?,?,'project',?,?,?,?)",
        [
          data.id,
          p.id,
          p.id,
          res.locals.user.id,
          data.body,
          data.attachment_id,
        ],
        db,
      );
    }
    return present(
      await one(
        "SELECT id,project_id,sequence,author_id,body,attachment_id,created_at FROM comments WHERE id=?",
        [data.id],
        db,
      ),
      res.locals.user,
      db,
    );
  });
  res.json(message);
});
