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
import { seed } from "./oa-seed.ts";
import { envName } from "../packages/contracts/modules.ts";

const supported = ["project", "library", "notices", "finance", "task-center"];
const defaults = ["project", "library", "notices", "task-center"];

export async function resetDemo(targets = defaults) {
  if (!targets.length || targets.some((name) => !supported.includes(name)))
    throw new Error("仅允许重建指定业务模块，平台账号不在重建范围内");
  targets = [...new Set(targets)];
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
  const platform = process.env.OA_PLATFORM_DB_NAME;
  const databases = targets.map((name) => ({
    name,
    database: process.env[`OA_${envName(name)}_DB_NAME`],
  }));
  if (
    !platform ||
    databases.some(
      ({ database }) =>
        !database || !/^[a-z0-9_]+$/.test(database) || database === platform,
    ) ||
    !/^[a-z0-9_]+$/.test(platform) ||
    new Set(databases.map((d) => d.database)).size !== databases.length
  )
    throw new Error("请先初始化相互独立的模块数据库配置");
  for (const { name, database } of databases)
    for (const other of ["platform", ...supported].filter(
      (other) => other !== name,
    ))
      if (database === process.env[`OA_${envName(other)}_DB_NAME`])
        throw new Error("模块数据库不能共用，已取消重建");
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
        ".users WHERE email IN ('admin@projectflow.local','member1@projectflow.local','member2@projectflow.local','member3@projectflow.local')",
    );
    if (people.length !== 4) throw new Error("请先运行 db:seed 创建示例账号");
    if (!process.env.DEMO_PASSWORD || process.env.DEMO_PASSWORD.length < 10)
      throw new Error("请配置 DEMO_PASSWORD 后再重建示例");
    const primaryTable: Record<string, string> = {
      project: "projects",
      library: "folders",
      notices: "notices",
      finance: "expenses",
      "task-center": "tasks",
    };
    for (const { name, database } of databases)
      await root.query(
        "SELECT 1 FROM " +
          mysql.escapeId(database!) +
          "." +
          mysql.escapeId(primaryTable[name]) +
          " LIMIT 1",
      );
    const keys: string[] = [];
    for (const name of targets) {
      let token: string | undefined;
      do {
        const page = await store.send(
          new ListObjectsV2Command({
            Bucket,
            Prefix: name === "project" ? "projects/" : name + "/",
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
    }
    for (let i = 0; i < keys.length; i += 1000) {
      const result = await store.send(
        new DeleteObjectsCommand({
          Bucket,
          Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })) },
        }),
      );
      if (result.Errors?.length) throw new Error("清理模块附件失败");
      deleted += keys.slice(i, i + 1000).length;
    }
    for (const { name, database } of databases) {
      await root.query("DROP DATABASE " + mysql.escapeId(database!));
      await root.query(
        "CREATE DATABASE " +
          mysql.escapeId(database!) +
          " CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci",
      );
      await migrate(name);
    }
    await seed(targets);
    console.log(
      `开发示例已重建：${targets.join("、")}；已清理 ${deleted} 个附件。`,
    );
  } finally {
    await root.end();
    store.destroy();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await resetDemo(
      process.argv.length > 2 ? process.argv.slice(2) : undefined,
    );
  } finally {
    const { pool } = await import("../apps/project/server/db.ts");
    await pool.end();
  }
}
