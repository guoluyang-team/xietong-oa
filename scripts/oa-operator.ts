import "dotenv/config";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { id } from "../packages/server/core.ts";
import { pool, run, transaction } from "../apps/platform/server/db.ts";
const config = z
  .object({
    OPERATOR_NAME: z.string().trim().min(1).max(80),
    OPERATOR_EMAIL: z.email().max(190),
    OPERATOR_PASSWORD: z.string().min(10).max(128),
  })
  .parse(process.env);
try {
  await transaction(async (db) => {
    await run(
      "INSERT INTO users(id,name,email,password_hash,email_verified_at,account_type) VALUES(?,?,?,?,NOW(),'operator')",
      [
        id(),
        config.OPERATOR_NAME,
        config.OPERATOR_EMAIL.toLowerCase(),
        await bcrypt.hash(config.OPERATOR_PASSWORD, 12),
      ],
      db,
    );
  });
  console.log(
    "独立运维账号已创建。请由账号管理员分配运维应用；该账号不能加入团队。",
  );
} finally {
  await pool.end();
}
