import "dotenv/config";
import mysql from "mysql2/promise";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  S3Client,
  ListObjectsV2Command,
  DeleteObjectsCommand,
} from "@aws-sdk/client-s3";
import { migrate } from "./oa-database.ts";
import { seedFinance } from "./oa-finance-seed.ts";
import { createDatabase } from "../packages/server/db.ts";

export async function resetFinanceDemo() {
  const local = (host: string) =>
    ["localhost", "127.0.0.1", "::1", "[::1]"].includes(host);
  if (
    process.env.NODE_ENV === "production" ||
    !local(process.env.MYSQL_HOST || "127.0.0.1") ||
    process.env.STORAGE_DRIVER !== "s3"
  )
    throw new Error("此命令仅用于本机开发数据库与本地 S3 模拟器");
  const endpoint = process.env.S3_ENDPOINT;
  if (!endpoint || !local(new URL(endpoint).hostname))
    throw new Error("对象存储必须是本地模拟器");
  const finance = process.env.OA_FINANCE_DB_NAME,
    platform = process.env.OA_PLATFORM_DB_NAME;
  if (
    !finance ||
    !platform ||
    !/^[a-z0-9_]+$/.test(finance) ||
    !/^[a-z0-9_]+$/.test(platform)
  )
    throw new Error("请先初始化开发环境的模块数据库配置");
  const socketPath =
    "/tmp/projectflow-" +
    createHash("sha256").update(process.cwd()).digest("hex").slice(0, 10) +
    ".sock";
  const root = await mysql.createConnection(
    process.env.MYSQL_ROOT_PASSWORD
      ? {
          host: process.env.MYSQL_HOST || "127.0.0.1",
          port: Number(process.env.MYSQL_PORT || 3307),
          user: "root",
          password: process.env.MYSQL_ROOT_PASSWORD,
        }
      : {
          socketPath,
          user: "root",
          password: await readFile(".runtime/mysql-root-secret", "utf8"),
        },
  );
  const store = new S3Client({
    region: "us-east-1",
    endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY || "S3RVER",
      secretAccessKey: process.env.S3_SECRET_KEY || "S3RVER",
    },
  });
  const Bucket = process.env.S3_BUCKET || "projectflow";
  let deleted = 0;
  try {
    const [people] = await root.query<mysql.RowDataPacket[]>(
      "SELECT id,email FROM " +
        mysql.escapeId(platform) +
        ".users WHERE email IN ('member1@projectflow.local','member2@projectflow.local','member3@projectflow.local')",
    );
    const actor = (email: string) =>
      people.find((p) => p.email === email)?.id as string | undefined;
    const applicant = actor("member2@projectflow.local"),
      reviewer = actor("member1@projectflow.local"),
      accountant = actor("member3@projectflow.local");
    if (!applicant || !reviewer || !accountant)
      throw new Error("请先运行 db:seed 创建示例账号");
    let token: string | undefined;
    const keys: string[] = [];
    do {
      const page = await store.send(
        new ListObjectsV2Command({
          Bucket,
          Prefix: "finance/",
          ContinuationToken: token,
        }),
      );
      keys.push(
        ...(page.Contents || []).flatMap((item) =>
          item.Key ? [item.Key] : [],
        ),
      );
      token = page.NextContinuationToken;
    } while (token);
    for (let i = 0; i < keys.length; i += 1000) {
      const result = await store.send(
        new DeleteObjectsCommand({
          Bucket,
          Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })) },
        }),
      );
      if (result.Errors?.length) throw new Error("清理财务附件失败");
      deleted += keys.slice(i, i + 1000).length;
    }
    await root.query("DROP DATABASE " + mysql.escapeId(finance));
    await root.query(
      "CREATE DATABASE " +
        mysql.escapeId(finance) +
        " CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci",
    );
    await migrate("finance");
    const db = createDatabase("finance");
    try {
      await seedFinance(db, { applicant, reviewer, accountant });
    } finally {
      await db.pool.end();
    }
    console.log(
      `财务开发数据已重建：6 张单据，12 项明细，18 份凭证；已清理 ${deleted} 个旧财务附件。`,
    );
  } finally {
    await root.end();
    store.destroy();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  await resetFinanceDemo();
