import { envName } from "../packages/contracts/modules.ts";
import "dotenv/config";
import mysql from "mysql2/promise";
import { randomBytes, createHash } from "node:crypto";
import { readFile, appendFile, chmod } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createDatabase } from "../packages/server/db.ts";
export const services = [
  "platform",
  "project",
  "library",
  "notices",
  "finance",
  "task-center",
];
export async function provision() {
  if (process.env.NODE_ENV === "production")
    throw new Error("生产数据库应由运维账户预建，不能使用开发初始化脚本");
  const socket =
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
          socketPath: socket,
          user: "root",
          password: await readFile(".runtime/mysql-root-secret", "utf8"),
        },
  );
  try {
    const newEnv: string[] = [];
    const userHost = process.env.MYSQL_ROOT_PASSWORD ? "%" : "localhost";
    for (const name of services) {
      const prefix = "OA_" + envName(name);
      for (const [suffix, fallback] of [
        ["DB_NAME", "oa_" + name.replaceAll("-", "_")],
        ["DB_USER", "oa_" + name.replaceAll("-", "_")],
        ["DB_PASSWORD", randomBytes(24).toString("hex")],
        ...(name === "platform"
          ? []
          : [["SERVICE_KEY", randomBytes(32).toString("hex")]]),
      ]) {
        const key = prefix + "_" + suffix;
        if (!process.env[key]) {
          process.env[key] = fallback;
          newEnv.push(key + "=" + fallback);
        }
      }
      const db = process.env[prefix + "_DB_NAME"]!,
        user = process.env[prefix + "_DB_USER"]!,
        password = process.env[prefix + "_DB_PASSWORD"]!;
      if (!/^[a-z0-9_]+$/.test(db) || !/^[a-z0-9_]+$/.test(user))
        throw new Error("数据库名称无效");
      await root.query(
        "CREATE DATABASE IF NOT EXISTS " +
          mysql.escapeId(db) +
          " CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci",
      );
      await root.query("CREATE USER IF NOT EXISTS ?@? IDENTIFIED BY ?", [
        user,
        userHost,
        password,
      ]);
      await root.query(
        "GRANT SELECT,INSERT,UPDATE,DELETE,CREATE,ALTER,INDEX,REFERENCES,TRIGGER ON " +
          mysql.escapeId(db) +
          ".* TO ?@?",
        [user, userHost],
      );
    }
    if (newEnv.length) {
      await appendFile(
        ".env",
        "\n# OA module services\n" + newEnv.join("\n") + "\n",
      );
      await chmod(".env", 0o600);
    }
  } finally {
    await root.end();
  }
}
export async function migrate(name: string) {
  if (!services.includes(name)) throw new Error("未知模块");
  const db = createDatabase(name);
  try {
    const sql = await readFile(
      new URL(`../apps/${name}/server/schema.sql`, import.meta.url),
      "utf8",
    );
    for (const stmt of sql
      .split(/;\s*(?=CREATE\b|$)/)
      .map((s) => s.trim())
      .filter(Boolean))
      await db.run(stmt);
    if (name === "finance") {
      const { upgradeFinance } =
        await import("../apps/finance/server/migrate.ts");
      await upgradeFinance(db);
    }
    if (name === "platform")
      await db.run(
        "UPDATE module_grants SET role='admin' WHERE module_id='finance' AND role='reviewer'",
      );
  } finally {
    await db.pool.end();
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const target = process.argv[2];
  if (target === "provision") await provision();
  else if (target) await migrate(target);
  else for (const name of services) await migrate(name);
}
