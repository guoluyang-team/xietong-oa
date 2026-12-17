import { Router } from "express";
import { z } from "zod";
import {
  activity,
  assert,
  fileAccess,
  id,
  projectAccess,
  related,
  textField,
} from "./core.ts";
import { one, run, transaction } from "./db.ts";
export const collaborationRouter = Router();
collaborationRouter.post("/projects/:id/comments", async (req, res) => {
  const data = z
    .object({
      entity_type: z.enum(["task", "file"]),
      entity_id: z.uuid(),
      body: textField(10000),
      version_id: z.uuid().nullable().default(null),
    })
    .strict()
    .parse(req.body);
  const cid = id();
  await transaction(async (db) => {
    const p = await projectAccess(
      req.params.id as string,
      res.locals.user,
      db,
      true,
    );
    if (data.entity_type === "task")
      await related("tasks", data.entity_id, p.id, db);
    if (data.entity_type === "file") {
      await related("files", data.entity_id, p.id, db);
      await fileAccess(data.entity_id, res.locals.user, db);
      if (data.version_id)
        assert(
          await one(
            "SELECT id FROM file_versions WHERE id=? AND file_id=?",
            [data.version_id, data.entity_id],
            db,
          ),
          "文件版本不匹配",
        );
    } else assert(!data.version_id, "仅文件评论可以关联版本");
    await run(
      "INSERT INTO comments(id,project_id,entity_type,entity_id,version_id,author_id,body) VALUES(?,?,?,?,?,?,?)",
      [
        cid,
        p.id,
        data.entity_type,
        data.entity_id,
        data.version_id,
        res.locals.user.id,
        data.body,
      ],
      db,
    );
    await activity(
      db,
      p.id,
      res.locals.user.id,
      "发表了评论",
      data.body.slice(0, 200),
      data.entity_type,
      data.entity_id,
    );
  });
  res.json({ id: cid });
});
