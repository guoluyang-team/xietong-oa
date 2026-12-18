import { Router } from "express";
import { z } from "zod";
import { assert } from "../../../../packages/server/core.ts";
import { productCapabilityCatalog } from "../marketplace/catalog.ts";
import { one, rows, run, transaction } from "../db.ts";
import {
  pageQuery,
  paged,
  reasonSchema,
  recordOperation,
  revision,
} from "./common.ts";

export const router = Router();
router.param("id", async (_req, res, next, value) => {
  const user = await one("SELECT email FROM users WHERE id=?", [value]);
  res.locals.operations_target = user?.email || "不存在的账号";
  next();
});
const columns =
  "u.id,u.name,u.email,u.color,u.active,u.email_verified_at,u.account_type,u.revision,u.created_at";
router.get("/summary", async (_req, res) => {
  const counts = await one(
    "SELECT COUNT(*) total,SUM(active=0) disabled FROM users",
  );
  const failures = await one(
    "SELECT COUNT(*) n FROM login_events WHERE result<>'success' AND created_at>DATE_SUB(NOW(),INTERVAL 1 HOUR)",
  );
  res.json({
    status: Number(failures.n) > 0 ? "attention" : "normal",
    text: `${counts.total} 个账号 · 最近一小时 ${failures.n} 次失败或受限登录`,
  });
});
router.get("/logins", async (req, res) => {
  const { q, page } = pageQuery(req),
    { result } = z
      .object({
        result: z.enum(["", "success", "failed", "limited"]).default(""),
      })
      .parse(req.query);
  const values: any[] = [`%${q}%`, `%${q}%`, `%${q}%`];
  if (result) values.push(result);
  const data = await paged(
    `SELECT l.id,l.email,l.user_id,l.result,l.address,l.agent,l.created_at,u.name FROM login_events l LEFT JOIN users u ON u.id=l.user_id WHERE l.created_at>=DATE_SUB(NOW(),INTERVAL 90 DAY) AND (l.email LIKE ? OR l.address LIKE ? OR u.name LIKE ?) ${result ? "AND l.result=?" : ""} ORDER BY l.id DESC`,
    values,
    page,
  );
  await recordOperation(
    "accounts",
    res.locals.user.id,
    "查询登录记录",
    "登录记录",
    "",
  );
  res.json(data);
});
router.get("/users", async (req, res) => {
  const productCapabilities = await productCapabilityCatalog();
  const { q, page } = pageQuery(req);
  const filter = z
    .object({
      type: z.enum(["", "user", "operator"]).default(""),
      status: z.enum(["", "active", "disabled", "unverified"]).default(""),
    })
    .parse(req.query);
  const conditions = ["(u.name LIKE ? OR u.email LIKE ?)"];
  const params: any[] = [`%${q}%`, `%${q}%`];
  if (filter.type) {
    conditions.push("u.account_type=?");
    params.push(filter.type);
  }
  if (filter.status === "unverified")
    conditions.push("u.email_verified_at IS NULL");
  else if (filter.status) {
    conditions.push("u.active=?");
    params.push(filter.status === "active");
  }
  const result = await paged(
    `SELECT ${columns},(SELECT COUNT(*) FROM sessions s WHERE s.user_id=u.id AND s.expires_at>NOW()) AS sessions,(SELECT MAX(created_at) FROM login_events l WHERE l.user_id=u.id AND l.result='success') AS last_login FROM users u WHERE ${conditions.join(" AND ")} ORDER BY u.created_at DESC,u.id`,
    params,
    page,
  );
  const grants = result.items.length
    ? await rows(
        "SELECT g.user_id,g.capability FROM platform_grants g JOIN users u ON u.id=g.user_id WHERE u.account_type='operator' AND g.user_id IN (?)",
        [result.items.map((u) => u.id)],
      )
    : [];
  res.json({
    ...result,
    grants: grants.filter((g) =>
      productCapabilities.some((c) => c.id === g.capability),
    ),
    capability_catalog: productCapabilities,
  });
});
router.get("/users/:id", async (req, res) => {
  const productCapabilities = await productCapabilityCatalog();
  const user = await one(
    `SELECT ${columns},(SELECT COUNT(*) FROM sessions s WHERE s.user_id=u.id AND s.expires_at>NOW()) AS sessions FROM users u WHERE u.id=?`,
    [req.params.id],
  );
  assert(user, "账号不存在", 404);
  const grants =
    user.account_type === "operator"
      ? (
          await rows("SELECT capability FROM platform_grants WHERE user_id=?", [
            user.id,
          ])
        )
          .map((g) => g.capability)
          .filter((c) => productCapabilities.some((p) => p.id === c))
      : [];
  await recordOperation(
    "accounts",
    res.locals.user.id,
    "查看账号",
    user.email,
    "",
  );
  res.json({
    user,
    is_self: user.id === res.locals.user.id,
    capabilities: grants,
    capability_catalog: productCapabilities,
  });
});
router.get("/users/:id/logins", async (req, res) => {
  const user = await one("SELECT email FROM users WHERE id=?", [req.params.id]);
  assert(user, "账号不存在", 404);
  const { page } = pageQuery(req);
  const result = await paged(
    "SELECT result,address,agent,created_at FROM login_events WHERE user_id=? AND created_at>=DATE_SUB(NOW(),INTERVAL 90 DAY) ORDER BY id DESC",
    [req.params.id],
    page,
  );
  await recordOperation(
    "accounts",
    res.locals.user.id,
    "查看登录记录",
    user.email,
    "",
  );
  res.json(result);
});
async function lockedManager(actor: string, db: any) {
  const admins = await rows(
    "SELECT g.user_id FROM platform_grants g JOIN users u ON u.id=g.user_id WHERE g.capability='account_admin' AND u.active=1 AND u.account_type='operator' ORDER BY g.user_id FOR UPDATE",
    [],
    db,
  );
  assert(
    admins.some((a) => a.user_id === actor),
    "账号管理权限已撤销",
    403,
  );
  return admins;
}
router.patch("/users/:id", async (req, res) => {
  const productCapabilities = await productCapabilityCatalog();
  const data = z
    .object({
      active: z.boolean(),
      capabilities: z
        .array(
          z
            .string()
            .refine(
              (id) => productCapabilities.some((c) => c.id === id),
              "运维应用未注册",
            ),
        )
        .max(productCapabilities.length),
      reason: reasonSchema,
    })
    .strict()
    .parse(req.body);
  const expected = revision(req);
  await transaction(async (db) => {
    const admins = await lockedManager(res.locals.user.id, db);
    const target = await one(
      "SELECT id,name,email,active,account_type,revision FROM users WHERE id=? FOR UPDATE",
      [req.params.id],
      db,
    );
    assert(target, "账号不存在", 404);
    assert(
      target.revision === expected,
      "账号已被其他人修改，请刷新后重试",
      409,
    );
    assert(
      target.account_type === "operator" || data.capabilities.length === 0,
      "普通业务账号不能授予运维权限",
      400,
    );
    if (!data.active || !data.capabilities.includes("account_admin"))
      assert(
        admins.some((a) => a.user_id !== target.id),
        "至少保留一位有效的账号管理员",
      );
    if (!data.active)
      assert(target.id !== res.locals.user.id, "不能停用自己的账号");
    const before = (
      await rows(
        "SELECT capability FROM platform_grants WHERE user_id=?",
        [target.id],
        db,
      )
    ).map((g) => g.capability);
    await run(
      "UPDATE users SET active=?,revision=revision+1 WHERE id=?",
      [data.active, target.id],
      db,
    );
    await run("DELETE FROM platform_grants WHERE user_id=?", [target.id], db);
    for (const capability of new Set(data.capabilities))
      await run(
        "INSERT INTO platform_grants(user_id,capability) VALUES(?,?)",
        [target.id, capability],
        db,
      );
    if (!data.active)
      await run("DELETE FROM sessions WHERE user_id=?", [target.id], db);
    const labels = (values: string[]) =>
      values
        .map((v) => productCapabilities.find((c) => c.id === v)?.name)
        .filter(Boolean);
    await recordOperation(
      "accounts",
      res.locals.user.id,
      target.active !== Number(data.active)
        ? data.active
          ? "恢复账号"
          : "停用账号"
        : "调整运维应用授权",
      target.email,
      data.reason,
      {
        before: {
          status: target.active ? "启用" : "停用",
          applications: labels(before),
        },
        after: {
          status: data.active ? "启用" : "停用",
          applications: labels(data.capabilities),
        },
      },
      db,
    );
  });
  res.json({ ok: true });
});
router.post("/users/:id/revoke-sessions", async (req, res) => {
  const { reason } = z
      .object({ reason: reasonSchema })
      .strict()
      .parse(req.body),
    expected = revision(req);
  await transaction(async (db) => {
    await lockedManager(res.locals.user.id, db);
    const user = await one(
      "SELECT id,email,revision FROM users WHERE id=? FOR UPDATE",
      [req.params.id],
      db,
    );
    assert(user, "账号不存在", 404);
    assert(user.revision === expected, "账号已被其他人修改，请刷新后重试", 409);
    const deleted = await run(
      "DELETE FROM sessions WHERE user_id=?",
      [user.id],
      db,
    );
    await run("UPDATE users SET revision=revision+1 WHERE id=?", [user.id], db);
    await recordOperation(
      "accounts",
      res.locals.user.id,
      "撤销登录会话",
      user.email,
      reason,
      { sessions: deleted.affectedRows },
      db,
    );
  });
  res.json({ ok: true });
});
