import { randomUUID } from "node:crypto";
import { access, mkdir, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { join, resolve } from "node:path";
import nodemailer from "nodemailer";
type MailMessage = { to: string; subject: string; text: string };
export async function checkMailConnection() {
  if (
    process.env.OA_MAIL_MODE === "file" &&
    process.env.NODE_ENV !== "production"
  ) {
    const dir = resolve(process.env.OA_MAIL_OUTBOX || ".runtime/mail-outbox");
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await access(dir, constants.W_OK);
    return "本地邮件目录可写；未进行外部投递";
  }
  if (!process.env.SMTP_HOST || !process.env.SMTP_FROM) return null;
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 465),
    secure: process.env.SMTP_SECURE !== "false",
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD }
      : undefined,
    connectionTimeout: 4000,
    greetingTimeout: 4000,
    socketTimeout: 4000,
  });
  try {
    await transport.verify();
    return "SMTP 连接与认证正常；不代表最终投递成功";
  } finally {
    transport.close();
  }
}
export async function sendMail(message: MailMessage) {
  if (
    process.env.OA_MAIL_MODE === "file" &&
    process.env.NODE_ENV !== "production"
  ) {
    const dir = resolve(process.env.OA_MAIL_OUTBOX || ".runtime/mail-outbox");
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writeFile(
      join(dir, `${randomUUID()}.json`),
      JSON.stringify(message),
      { mode: 0o600 },
    );
    return;
  }
  if (!process.env.SMTP_HOST || !process.env.SMTP_FROM)
    throw new Error("邮箱验证服务尚未配置");
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 465),
    secure: process.env.SMTP_SECURE !== "false",
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD }
      : undefined,
    connectionTimeout: 10000,
    socketTimeout: 15000,
  });
  await transport.sendMail({ ...message, from: process.env.SMTP_FROM });
}
