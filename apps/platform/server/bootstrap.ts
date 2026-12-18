import bcrypt from "bcryptjs";
import "dotenv/config";
import { z } from "zod";
import { operationsModules } from "../../../packages/server/operations-registry.ts";
import { id } from "../../../packages/server/core.ts";
import { one, pool, run, transaction } from "./db.ts";
try {
  const config = z
    .object({
      ADMIN_NAME: z.string().min(1).max(80),
      ADMIN_EMAIL: z.email(),
      ADMIN_PASSWORD: z.string().min(10).max(128),
    })
    .parse(process.env);
  await transaction(async (db) => {
    if (
      await one(
        "SELECT g.user_id FROM platform_grants g JOIN users u ON u.id=g.user_id WHERE g.capability='account_admin' AND u.account_type='operator' LIMIT 1 FOR UPDATE",
        [],
        db,
      )
    )
      throw new Error("已存在产品账号管理员");
    const uid = id();
    await run(
      "INSERT INTO users(id,name,email,password_hash,email_verified_at,account_type) VALUES(?,?,?,?,NOW(),'operator')",
      [
        uid,
        config.ADMIN_NAME,
        config.ADMIN_EMAIL.toLowerCase(),
        await bcrypt.hash(config.ADMIN_PASSWORD, 12),
      ],
      db,
    );
    for (const capability of operationsModules.map((m) => ({
      id: m.capability,
    })))
      await run(
        "INSERT INTO platform_grants(user_id,capability) VALUES(?,?)",
        [uid, capability.id],
        db,
      );
  });
  console.log(
    "独立运维账号已创建。该账号仅可进行运维，不能创建、加入团队或开展业务。",
  );
} finally {
  await pool.end();
}
