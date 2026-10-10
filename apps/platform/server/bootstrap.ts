import "dotenv/config";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { id } from "../../../packages/server/core.ts";
import { moduleIds } from "../../../packages/contracts/modules.ts";
import { pool, one, run, transaction } from "./db.ts";
const config = z
  .object({
    ADMIN_EMAIL: z.email(),
    ADMIN_NAME: z.string().trim().min(1).default("管理员"),
    ADMIN_PASSWORD: z.string().min(12).max(128),
  })
  .parse(process.env);
try {
  await transaction(async (db) => {
    if (await one("SELECT id FROM users LIMIT 1", [], db))
      throw new Error("账号数据库非空，不会覆盖现有账号");
    const uid = id();
    await run(
      "INSERT INTO users(id,name,email,password_hash,role,title) VALUES(?,?,?,?,?,?)",
      [
        uid,
        config.ADMIN_NAME,
        config.ADMIN_EMAIL.toLowerCase(),
        await bcrypt.hash(config.ADMIN_PASSWORD, 12),
        "admin",
        "平台管理员",
      ],
      db,
    );
    for (const module of moduleIds)
      await run(
        "INSERT INTO module_grants(user_id,module_id,role) VALUES(?,?,?)",
        [uid, module, "admin"],
        db,
      );
  });
  console.log("初始管理员已创建，请从办公首页添加成员并分配模块权限。");
} finally {
  await pool.end();
}
