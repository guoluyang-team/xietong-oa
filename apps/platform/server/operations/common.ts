import { Router, type Request } from "express";
import { z } from "zod";
import { assert } from "../../../../packages/server/core.ts";
import { one, rows, run } from "../db.ts";

export const reasonSchema = z
  .string()
  .trim()
  .min(3, "请填写至少 3 个字的操作原因")
  .max(500);
export function revision(req: Request) {
  const value = req.headers["if-match"];
  assert(
    typeof value === "string" && /^[1-9]\d*$/.test(value),
    "请刷新后重试：缺少操作版本",
    428,
  );
  return Number(value);
}
export function pageQuery(req: Request) {
  return z
    .object({
      q: z.string().trim().max(100).default(""),
      page: z.coerce.number().int().min(1).max(100000).default(1),
    })
    .parse(req.query);
}
export async function paged(
  sql: string,
  values: any[],
  page: number,
  size = 20,
) {
  const total = Number(
    (await one(`SELECT COUNT(*) n FROM (${sql}) counted`, values)).n,
  );
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(page, pages);
  const items = await rows(sql + " LIMIT ? OFFSET ?", [
    ...values,
    size,
    (current - 1) * size,
  ]);
  return { items, total, pages, page: current };
}
export async function recordOperation(
  module: string,
  actor: string,
  action: string,
  target: string,
  reason: string,
  detail: unknown = {},
  db?: any,
  result = "success",
) {
  await run(
    "INSERT INTO operations_audit(module_id,actor_id,action,target,reason,result,detail) VALUES(?,?,?,?,?,?,?)",
    [module, actor, action, target, reason, result, JSON.stringify(detail)],
    db,
  );
}
export function auditRouter(module: string) {
  const router = Router();
  router.get("/audit", async (req, res) => {
    const { q, page } = pageQuery(req);
    res.json(
      await paged(
        "SELECT a.id,a.action,a.target,a.reason,a.result,a.detail,a.created_at,u.name AS actor_name FROM operations_audit a LEFT JOIN users u ON u.id=a.actor_id WHERE a.module_id=? AND (a.target LIKE ? OR a.action LIKE ? OR a.reason LIKE ?) ORDER BY a.id DESC",
        [module, ...Array(3).fill(`%${q}%`)],
        page,
      ),
    );
  });
  return router;
}
