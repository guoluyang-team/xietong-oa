import { Router } from "express";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { assert } from "../../../../packages/server/core.ts";
import { one } from "../db.ts";
import { verifyAppToken } from "./catalog.ts";
export const appRuntimeRouter = Router();
appRuntimeRouter.use((req, _res, next) => {
  const expected = process.env.OA_APP_WORKER_KEY || "",
    supplied = String(req.headers["x-oa-worker-key"] || "");
  assert(
    expected.length >= 32 &&
      supplied.length === expected.length &&
      timingSafeEqual(Buffer.from(expected), Buffer.from(supplied)),
    "执行器身份无效",
    403,
  );
  next();
});
appRuntimeRouter.post("/identity", async (req, res) => {
  const data = z
    .object({
      installation_id: z.uuid(),
      generation: z.number().int().positive(),
      token: z.string().max(100),
    })
    .strict()
    .parse(req.body);
  const identity = await verifyAppToken(data.token, data.installation_id);
  assert(identity.generation === data.generation, "运行实例已过期", 409);
  res.json(identity);
});
appRuntimeRouter.post("/writable", async (req, res) => {
  const data = z
    .object({
      installation_id: z.uuid(),
      generation: z.number().int().positive(),
    })
    .strict()
    .parse(req.body);
  const i = await one(
    "SELECT 1 FROM app_installations i JOIN app_releases r ON r.id=i.release_id WHERE i.id=? AND i.generation=? AND i.state='ready' AND r.quarantined=0",
    [data.installation_id, data.generation],
  );
  assert(i, "安装已冻结，不能写入文件", 409);
  res.json({ ok: true });
});
