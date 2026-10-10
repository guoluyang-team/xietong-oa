import { envName } from "../../../packages/contracts/modules.ts";
import { fileURLToPath } from "node:url";
import { createHash, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { createHttpApp, finishHttp } from "../../../packages/server/http.ts";
import { assert, id, textField } from "../../../packages/server/core.ts";
import {
  moduleIds,
  modules,
  type ModuleId,
} from "../../../packages/contracts/modules.ts";
import { one, rows, run, transaction } from "./db.ts";
import { authRouter, authenticate } from "./auth.ts";
export const app = createHttpApp();
const prefix = "/api/platform/v1";
const safeFields = "id,name,email,role,title,color,active,notify_enabled";
app.get("/health", async (_req, res) => {
  await one("SELECT 1");
  res.json({ ok: true, module: "platform", api_version: 1 });
});
app.post("/internal/identity", async (req, res) => {
  const module = req.headers["x-oa-service"] as ModuleId;
  assert(moduleIds.includes(module), "服务身份无效", 403);
  const expected = process.env["OA_" + envName(module) + "_SERVICE_KEY"] || "",
    supplied = String(req.headers["x-oa-service-key"] || "");
  assert(
    expected.length >= 32 &&
      Buffer.byteLength(supplied) === Buffer.byteLength(expected) &&
      timingSafeEqual(Buffer.from(expected), Buffer.from(supplied)),
    "服务身份无效",
    403,
  );
  const session = req.cookies.oa_session;
  const user = session
    ? await one(
        `SELECT ${safeFields
          .split(",")
          .map((f) => "u." + f)
          .join(
            ",",
          )} FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.id=? AND s.expires_at>NOW() AND u.active=1`,
        [createHash("sha256").update(session).digest("hex")],
      )
    : undefined;
  assert(user, "请先登录系统", 401);
  const grant = await one(
    "SELECT role FROM module_grants WHERE user_id=? AND module_id=?",
    [user.id, module],
  );
  assert(grant, "你没有此模块的访问权限", 403);
  const people = await rows(
    `SELECT u.id,u.name,u.email,u.title,u.color,u.notify_enabled,(u.active AND g.user_id IS NOT NULL) AS active,COALESCE(g.role,'member') AS role FROM users u LEFT JOIN module_grants g ON g.user_id=u.id AND g.module_id=? ORDER BY u.name`,
    [module],
  );
  res.setHeader("Cache-Control", "no-store");
  res.json({
    user: { ...user, platform_role: user.role, role: grant.role },
    users: people,
  });
});
app.use(prefix + "/auth", authRouter);
app.use(prefix, authenticate);
app.get(prefix + "/bootstrap", async (_req, res) => {
  const grants = await rows(
    "SELECT module_id,role FROM module_grants WHERE user_id=?",
    [res.locals.user.id],
  );
  res.json({
    user: res.locals.user,
    modules: grants
      .filter((g) => moduleIds.includes(g.module_id))
      .sort(
        (a, b) =>
          moduleIds.indexOf(a.module_id) - moduleIds.indexOf(b.module_id),
      )
      .map((g) => ({
        id: g.module_id,
        ...modules[g.module_id as ModuleId],
        role: g.role,
      })),
  });
});
app.get(prefix + "/directory", async (_req, res) =>
  res.json(
    await rows("SELECT id,name,title,color,active FROM users ORDER BY name"),
  ),
);
app.use(prefix + "/admin", (_req, res, next) => {
  assert(
    res.locals.user.role === "admin",
    "仅平台管理员可管理账号和模块授权",
    403,
  );
  next();
});
app.get(prefix + "/admin/users", async (_req, res) =>
  res.json({
    users: await rows(`SELECT ${safeFields} FROM users ORDER BY created_at,id`),
    grants: await rows("SELECT * FROM module_grants"),
    modules,
  }),
);
const grantSchema = z
  .partialRecord(z.enum(moduleIds as [ModuleId, ...ModuleId[]]), z.string())
  .superRefine((grants, ctx) => {
    for (const [key, role] of Object.entries(grants))
      if (!Object.hasOwn(modules[key as ModuleId].roles, role))
        ctx.addIssue({ code: "custom", message: "模块角色无效" });
  });
const userSchema = z
  .object({
    name: textField(80),
    role: z.enum(["admin", "member"]),
    title: z.string().max(100).default(""),
    active: z.boolean(),
    grants: grantSchema,
  })
  .strict();
async function saveGrants(
  db: any,
  uid: string,
  grants: Record<string, string>,
) {
  await run("DELETE FROM module_grants WHERE user_id=?", [uid], db);
  for (const [module, role] of Object.entries(grants))
    await run(
      "INSERT INTO module_grants(user_id,module_id,role) VALUES(?,?,?)",
      [uid, module, role],
      db,
    );
}
app.post(prefix + "/admin/users", async (req, res) => {
  const data = userSchema
    .extend({
      email: z.email().max(190),
      password: z.string().min(10).max(128),
    })
    .strict()
    .parse(req.body);
  const uid = id(),
    hash = await bcrypt.hash(data.password, 12);
  await transaction(async (db) => {
    await run(
      "INSERT INTO users(id,name,email,password_hash,role,title,active) VALUES(?,?,?,?,?,?,?)",
      [
        uid,
        data.name,
        data.email.toLowerCase(),
        hash,
        data.role,
        data.title,
        data.active,
      ],
      db,
    );
    await saveGrants(db, uid, data.grants);
    await run(
      "INSERT INTO audit_log(id,actor_id,action,entity_id,detail) VALUES(?,?,?,?,?)",
      [id(), res.locals.user.id, "创建账号", uid, data.name],
      db,
    );
  });
  res.status(201).json({ id: uid });
});
app.patch(prefix + "/admin/users/:id", async (req, res) => {
  const data = userSchema.parse(req.body);
  await transaction(async (db) => {
    // Serialize account and authorization changes; platform writes never depend on a business database.
    const admins = await rows(
      "SELECT id FROM users WHERE role='admin' AND active=1 ORDER BY id FOR UPDATE",
      [],
      db,
    );
    const u = await one(
      "SELECT * FROM users WHERE id=? FOR UPDATE",
      [req.params.id],
      db,
    );
    assert(u, "成员不存在", 404);
    if (u.role === "admin" && (!data.active || data.role !== "admin"))
      assert(admins.length > 1, "至少保留一位已启用的平台管理员");
    if (!data.active) assert(u.id !== res.locals.user.id, "不能停用自己的账号");
    const grants = await rows(
      "SELECT * FROM module_grants WHERE user_id=?",
      [u.id],
      db,
    );
    for (const grant of grants)
      if (
        grant.role === "admin" &&
        (!data.active || data.grants[grant.module_id as ModuleId] !== "admin")
      ) {
        const remaining = await one(
          "SELECT g.user_id FROM module_grants g JOIN users u ON u.id=g.user_id WHERE module_id=? AND g.role='admin' AND u.active=1 AND u.id<>? LIMIT 1",
          [grant.module_id, u.id],
          db,
        );
        assert(
          remaining,
          `请先为${modules[grant.module_id as ModuleId].name}指定另一位管理员`,
        );
      }
    await run(
      "UPDATE users SET name=?,role=?,title=?,active=? WHERE id=?",
      [data.name, data.role, data.title, data.active, u.id],
      db,
    );
    await saveGrants(db, u.id, data.grants);
    if (!data.active)
      await run("DELETE FROM sessions WHERE user_id=?", [u.id], db);
    await run(
      "INSERT INTO audit_log(id,actor_id,action,entity_id,detail) VALUES(?,?,?,?,?)",
      [
        id(),
        res.locals.user.id,
        "调整账号与模块授权",
        u.id,
        JSON.stringify({
          name: data.name,
          active: data.active,
          role: data.role,
          grants: data.grants,
        }),
      ],
      db,
    );
  });
  res.json({ ok: true });
});
finishHttp(app);
if (process.argv[1] === fileURLToPath(import.meta.url))
  app.listen(
    Number(process.env.PORT || 3002),
    process.env.HOST || "127.0.0.1",
    () => console.log("OA 平台服务已启动"),
  );
