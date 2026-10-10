import { envName } from "../packages/contracts/modules.ts";
import "dotenv/config";
import mysql from "mysql2/promise";
import { services, migrate } from "./oa-database.ts";
if (process.env.SEED_DEMO === "true")
  throw new Error("生产初始化不能启用示例数据");
if (!process.env.MYSQL_ROOT_PASSWORD)
  throw new Error("请配置一次性数据库管理凭据");
const root = await mysql.createConnection({
  host: process.env.MYSQL_HOST || "mysql",
  port: Number(process.env.MYSQL_PORT || 3306),
  user: "root",
  password: process.env.MYSQL_ROOT_PASSWORD,
});
try {
  for (const module of services) {
    const prefix = "OA_" + envName(module) + "_DB_",
      name = process.env[prefix + "NAME"],
      user = process.env[prefix + "USER"],
      password = process.env[prefix + "PASSWORD"];
    if (
      !name ||
      !user ||
      !password ||
      !/^[a-z0-9_]+$/.test(name) ||
      !/^[a-z0-9_]+$/.test(user) ||
      password.length < 20
    )
      throw new Error("请配置 " + module + " 独立数据库及至少 20 位密码");
    await root.query(
      "CREATE DATABASE IF NOT EXISTS " +
        mysql.escapeId(name) +
        " CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci",
    );
    await root.query("CREATE USER IF NOT EXISTS ?@? IDENTIFIED BY ?", [
      user,
      "%",
      password,
    ]);
    await root.query(
      "GRANT SELECT,INSERT,UPDATE,DELETE,CREATE,ALTER,INDEX,REFERENCES,TRIGGER ON " +
        mysql.escapeId(name) +
        ".* TO ?@?",
      [user, "%"],
    );
    await migrate(module);
    console.log(module + " database ready");
  }
} finally {
  await root.end();
}
