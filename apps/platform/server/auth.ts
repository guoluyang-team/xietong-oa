import bcrypt from "bcryptjs";
import { Router, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { Person as User } from "../../../packages/contracts/modules.ts";
import { assert, id } from "../../../packages/server/core.ts";
import { one, run, transaction } from "./db.ts";
import { sendPasswordReset, sendVerification } from "./mail.ts";
export const authRouter = Router();
export const hash = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export const safeFields =
  "u.id,u.name,u.email,u.color,u.active,u.email_verified_at,u.account_type";
let lastLoginCleanup = 0;
async function recordLogin(
  req: any,
  email: string,
  userId: string | null,
  result: string,
  db?: any,
) {
  if (Date.now() - lastLoginCleanup > 3600000) {
    await run(
      "DELETE FROM login_events WHERE created_at<DATE_SUB(NOW(),INTERVAL 90 DAY)",
      [],
      db,
    );
    lastLoginCleanup = Date.now();
  }
  await run(
    "INSERT INTO login_events(user_id,email,result,address,agent) VALUES(?,?,?,?,?)",
    [
      userId,
      email,
      result,
      (req.ip || "").slice(0, 64),
      String(req.headers["user-agent"] || "").slice(0, 300),
    ],
    db,
  );
}
export const authenticate: RequestHandler = async (req, res, next) => {
  const token = req.cookies.oa_session;
  const user = token
    ? await one<User>(
        `SELECT ${safeFields} FROM sessions s JOIN users u ON s.user_id=u.id WHERE s.id=? AND s.expires_at>NOW() AND u.active=1`,
        [hash(token)],
      )
    : undefined;
  if (!user) {
    res.status(401).json({ error: "请先登录系统" });
    return;
  }
  res.locals.user = user;
  next();
};
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 25,
  keyGenerator: (req) =>
    hash(
      String(req.body?.email || "")
        .trim()
        .toLowerCase(),
    ),
  skipSuccessfulRequests: true,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "登录尝试过于频繁，请稍后重试" },
  handler: async (req, res) => {
    const email = String(req.body?.email || "")
      .trim()
      .toLowerCase()
      .slice(0, 190);
    const user = await one("SELECT id FROM users WHERE email=?", [email]);
    await recordLogin(req, email, user?.id || null, "limited");
    res.status(429).json({ error: "登录尝试过于频繁，请稍后重试" });
  },
});
const secure = process.env.COOKIE_SECURE === "true";
authRouter.post("/login", limiter, async (req, res) => {
  const data = z
    .object({ email: z.email().max(190), password: z.string().min(1).max(128) })
    .parse(req.body);
  const user = await one("SELECT * FROM users WHERE email=?", [
    data.email.toLowerCase(),
  ]);
  const valid =
    user && (await bcrypt.compare(data.password, user.password_hash));
  if (!valid || !user.active) {
    await recordLogin(
      req,
      data.email.toLowerCase(),
      user?.id || null,
      "failed",
    );
    assert(false, "账号或密码不正确", 401);
  }
  const token = randomBytes(32).toString("hex");
  await transaction(async (db) => {
    const current = await one(
      "SELECT active,password_hash FROM users WHERE id=? FOR UPDATE",
      [user.id],
      db,
    );
    assert(
      current.active && current.password_hash === user.password_hash,
      "账号状态已变化，请重新登录",
      401,
    );
    await run("DELETE FROM sessions WHERE expires_at<NOW()", [], db);
    await run(
      "INSERT INTO sessions(id,user_id,expires_at) VALUES(?,?,DATE_ADD(NOW(), INTERVAL 7 DAY))",
      [hash(token), user.id],
      db,
    );
    await recordLogin(req, data.email.toLowerCase(), user.id, "success", db);
  });
  res.cookie("oa_session", token, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    maxAge: 7 * 86400000,
    path: "/api",
  });
  res.json({ ok: true });
});
authRouter.post("/logout", async (req, res) => {
  if (req.cookies.oa_session)
    await run("DELETE FROM sessions WHERE id=?", [
      hash(req.cookies.oa_session),
    ]);
  res.clearCookie("oa_session", {
    path: "/api",
    httpOnly: true,
    secure,
    sameSite: "lax",
  });
  res.json({ ok: true });
});
authRouter.get("/me", authenticate, (_req, res) => res.json(res.locals.user));
authRouter.patch("/profile", authenticate, async (req, res) => {
  const data = z
    .object({
      name: z.string().trim().min(1).max(80),
    })
    .strict()
    .parse(req.body);
  await run("UPDATE users SET name=? WHERE id=?", [
    data.name,
    res.locals.user.id,
  ]);
  res.json({ ok: true });
});
authRouter.post("/password", authenticate, async (req, res) => {
  const data = z
    .object({
      current: z.string().min(1).max(128),
      password: z.string().min(10).max(128),
    })
    .parse(req.body);
  const user = await one("SELECT password_hash FROM users WHERE id=?", [
    res.locals.user.id,
  ]);
  assert(
    await bcrypt.compare(data.current, user.password_hash),
    "当前密码不正确",
  );
  await run("UPDATE users SET password_hash=? WHERE id=?", [
    await bcrypt.hash(data.password, 12),
    res.locals.user.id,
  ]);
  await run("DELETE FROM sessions WHERE user_id=? AND id<>?", [
    res.locals.user.id,
    hash(req.cookies.oa_session),
  ]);
  res.json({ ok: true });
});

export const requireVerified: RequestHandler = (_req, res, next) => {
  assert(res.locals.user.email_verified_at, "请先完成邮箱验证", 403);
  next();
};
export const requireBusinessAccount: RequestHandler = (_req, res, next) => {
  assert(
    res.locals.user.account_type === "user",
    "运维账号不能加入团队或开展团队业务",
    403,
  );
  next();
};
export const requireOperator: RequestHandler = (_req, res, next) => {
  assert(
    res.locals.user.account_type === "operator",
    "仅独立运维账号可访问",
    403,
  );
  next();
};
const registrationLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 15,
  standardHeaders: "draft-8",
  legacyHeaders: false,
});
async function issueVerification(uid: string, email: string) {
  const token = randomBytes(32).toString("hex");
  await transaction(async (db) => {
    await one("SELECT id FROM users WHERE id=? FOR UPDATE", [uid], db);
    await run("DELETE FROM email_verifications WHERE user_id=?", [uid], db);
    await run(
      "INSERT INTO email_verifications(token_hash,user_id,expires_at) VALUES(?,?,DATE_ADD(NOW(),INTERVAL 24 HOUR))",
      [hash(token), uid],
      db,
    );
  });
  await sendVerification(email, token);
}
authRouter.post("/register", registrationLimiter, async (req, res) => {
  const data = z
    .object({
      name: z.string().trim().min(1).max(80),
      email: z.email().max(190),
      password: z.string().min(10).max(128),
    })
    .strict()
    .parse(req.body);
  const email = data.email.toLowerCase();
  const uid = id();
  const result = await run(
    "INSERT IGNORE INTO users(id,name,email,password_hash) VALUES(?,?,?,?)",
    [uid, data.name, email, await bcrypt.hash(data.password, 12)],
  );
  if (result.affectedRows) await issueVerification(uid, email);
  res
    .status(202)
    .json({ ok: true, message: "如该邮箱可注册，验证邮件已发送，请查收。" });
});
authRouter.post(
  "/resend-verification",
  registrationLimiter,
  authenticate,
  async (_req, res) => {
    if (!res.locals.user.email_verified_at)
      await issueVerification(res.locals.user.id, res.locals.user.email);
    res.json({ ok: true });
  },
);
authRouter.post("/verify-email", registrationLimiter, async (req, res) => {
  const { token } = z
    .object({ token: z.string().regex(/^[a-f0-9]{64}$/) })
    .strict()
    .parse(req.body);
  await transaction(async (db) => {
    const entry = await one(
      "SELECT *,expires_at>NOW() AS valid FROM email_verifications WHERE token_hash=? FOR UPDATE",
      [hash(token)],
      db,
    );
    assert(entry && entry.valid, "验证链接无效或已过期", 400);
    if (!entry.consumed_at) {
      await run(
        "UPDATE users SET email_verified_at=NOW() WHERE id=?",
        [entry.user_id],
        db,
      );
      await run(
        "UPDATE email_verifications SET consumed_at=NOW() WHERE token_hash=?",
        [hash(token)],
        db,
      );
    }
  });
  res.json({ ok: true });
});

const recoveryLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  keyGenerator: (req) =>
    hash(
      String(req.body?.email || req.body?.token || "")
        .trim()
        .toLowerCase(),
    ),
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "尝试过于频繁，请稍后重试" },
});
authRouter.post(
  "/forgot-password",
  registrationLimiter,
  recoveryLimiter,
  async (req, res) => {
    const { email } = z
      .object({ email: z.email().max(190) })
      .strict()
      .parse(req.body);
    const token = randomBytes(32).toString("hex");
    const user = await transaction(async (db) => {
      const u = await one(
        "SELECT id,email FROM users WHERE email=? AND active=1 AND email_verified_at IS NOT NULL FOR UPDATE",
        [email.toLowerCase()],
        db,
      );
      if (!u) return;
      await run("DELETE FROM password_resets WHERE user_id=?", [u.id], db);
      await run(
        "INSERT INTO password_resets(token_hash,user_id,expires_at) VALUES(?,?,DATE_ADD(NOW(),INTERVAL 30 MINUTE))",
        [hash(token), u.id],
        db,
      );
      return u;
    });
    if (user) {
      try {
        await sendPasswordReset(user.email, token);
      } catch {
        console.error("密码恢复邮件投递失败，请检查平台邮件服务");
      }
    }
    res.status(202).json({
      message:
        "如果该邮箱对应有效且已验证的账号，您将收到密码重置邮件。请检查收件箱及垃圾邮件。",
    });
  },
);
authRouter.post(
  "/reset-password",
  registrationLimiter,
  recoveryLimiter,
  async (req, res) => {
    const data = z
      .object({
        token: z.string().regex(/^[a-f0-9]{64}$/),
        password: z.string().min(10).max(128),
      })
      .strict()
      .parse(req.body);
    const tokenHash = hash(data.token);
    const initial = await one(
      "SELECT user_id FROM password_resets WHERE token_hash=?",
      [tokenHash],
    );
    assert(initial, "重置链接无效或已过期，请重新申请", 400);
    const passwordHash = await bcrypt.hash(data.password, 12);
    await transaction(async (db) => {
      const user = await one(
        "SELECT id,active,email_verified_at FROM users WHERE id=? FOR UPDATE",
        [initial.user_id],
        db,
      );
      const entry = await one(
        "SELECT *,expires_at>NOW() AS valid FROM password_resets WHERE token_hash=? FOR UPDATE",
        [tokenHash],
        db,
      );
      assert(
        user?.active &&
          user.email_verified_at &&
          entry?.valid &&
          !entry.consumed_at,
        "重置链接无效或已过期，请重新申请",
        400,
      );
      await run(
        "UPDATE users SET password_hash=? WHERE id=?",
        [passwordHash, user.id],
        db,
      );
      await run(
        "UPDATE password_resets SET consumed_at=NOW() WHERE token_hash=?",
        [tokenHash],
        db,
      );
      await run("DELETE FROM sessions WHERE user_id=?", [user.id], db);
      await run(
        "INSERT INTO audit_log(id,actor_id,action,entity_id,detail) VALUES(?,?,'重置个人密码',?,?)",
        [id(), user.id, user.id, JSON.stringify({ method: "verified_email" })],
        db,
      );
    });
    res.clearCookie("oa_session", {
      path: "/api",
      httpOnly: true,
      secure,
      sameSite: "lax",
    });
    res.json({ ok: true });
  },
);
