import { Router, type RequestHandler } from "express";
import { randomBytes, createHash } from "node:crypto";
import bcrypt from "bcryptjs";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { Person as User } from "../../../packages/contracts/modules.ts";
import { one, run } from "./db.ts";
import { assert } from "../../../packages/server/core.ts";
export const authRouter = Router();
const hash = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const safeFields =
  "u.id,u.name,u.email,u.role,u.title,u.color,u.active,u.notify_enabled";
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
});
const secure = process.env.COOKIE_SECURE === "true";
authRouter.post("/login", limiter, async (req, res) => {
  const data = z
    .object({ email: z.email().max(190), password: z.string().min(1).max(128) })
    .parse(req.body);
  const user = await one("SELECT * FROM users WHERE email=? AND active=1", [
    data.email.toLowerCase(),
  ]);
  assert(
    user && (await bcrypt.compare(data.password, user.password_hash)),
    "账号或密码不正确",
    401,
  );
  const token = randomBytes(32).toString("hex");
  await run("DELETE FROM sessions WHERE expires_at<NOW()");
  await run(
    "INSERT INTO sessions(id,user_id,expires_at) VALUES(?,?,DATE_ADD(NOW(), INTERVAL 7 DAY))",
    [hash(token), user.id],
  );
  const isNative =
    req.headers["x-oa-client"] === "native" ||
    (process.env.NATIVE_ORIGINS || "capacitor://localhost,https://localhost")
      .split(",")
      .includes(req.headers.origin || "");
  res.cookie("oa_session", token, {
    httpOnly: true,
    secure,
    sameSite: isNative && secure ? "none" : "lax",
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
authRouter.get("/me", authenticate, (req, res) => res.json(res.locals.user));
authRouter.patch("/profile", authenticate, async (req, res) => {
  const data = z
    .object({
      name: z.string().trim().min(1).max(80),
      title: z.string().max(100),
      notify_enabled: z.boolean(),
    })
    .parse(req.body);
  await run("UPDATE users SET name=?,title=?,notify_enabled=? WHERE id=?", [
    data.name,
    data.title,
    data.notify_enabled,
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
