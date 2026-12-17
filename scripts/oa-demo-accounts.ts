import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
import { createDatabase } from "../packages/server/db.ts";
import { operationsModules } from "../packages/server/operations-registry.ts";
export async function demoAccounts(
  teamId: string,
  name = "星河协作团队",
  ownerIndex = 0,
) {
  if (process.env.NODE_ENV === "production")
    throw Error("生产环境禁止初始化开发示例");
  if (!process.env.DEMO_PASSWORD || process.env.DEMO_PASSWORD.length < 10)
    throw Error("请配置 DEMO_PASSWORD");
  const { insertTeam } = await import("../apps/platform/server/team-code.ts");
  const db = createDatabase("platform");
  try {
    const names = ["林予安", "陈思远", "许知夏", "周启明", "陆可欣", "沈亦舟"],
      titles = [
        "产品负责人",
        "技术总监",
        "研发工程师",
        "财务专员",
        "行政专员",
        "技术工程师",
      ];
    const password = await bcrypt.hash(process.env.DEMO_PASSWORD, 10);
    for (let j = 0; j < names.length; j++)
      await db.run(
        "INSERT IGNORE INTO users(id,name,email,password_hash,color,email_verified_at) VALUES(?,?,?,?,?,NOW())",
        [
          randomUUID(),
          names[j],
          j ? `member${j}@projectflow.local` : "admin@projectflow.local",
          password,
          ["#2563eb", "#7c3aed", "#059669", "#d97706", "#0891b2", "#db2777"][j],
        ],
      );
    const users = await db.rows(
      "SELECT id,name,email FROM users WHERE email IN ('admin@projectflow.local','member1@projectflow.local','member2@projectflow.local','member3@projectflow.local','member4@projectflow.local','member5@projectflow.local') ORDER BY email",
    );
    if (!(await db.one("SELECT 1 FROM teams WHERE id=?", [teamId])))
      await db.transaction(async (transaction) => {
        await insertTeam(
          { id: teamId, name, ownerId: users[ownerIndex].id },
          transaction,
        );
        for (const [j, u] of users.entries())
          await db.run(
            "INSERT INTO team_memberships(id,team_id,user_id,role,title) VALUES(?,?,?,?,?)",
            [
              randomUUID(),
              teamId,
              u.id,
              j === ownerIndex ? "admin" : "member",
              titles[j],
            ],
            transaction,
          );
      });
    const ops = await db.one(
      "SELECT id FROM users WHERE email='ops@projectflow.local'",
    );
    if (!ops) {
      const opsPassword = process.env.DEMO_OPS_PASSWORD;
      if (!opsPassword || opsPassword.length < 10)
        throw Error("请配置 DEMO_OPS_PASSWORD");
      const id = randomUUID();
      await db.run(
        "INSERT INTO users(id,name,email,password_hash,email_verified_at,account_type) VALUES(?,'系统运维','ops@projectflow.local',?,NOW(),'operator')",
        [id, await bcrypt.hash(opsPassword, 10)],
      );
      for (const m of operationsModules)
        await db.run(
          "INSERT INTO platform_grants(user_id,capability) VALUES(?,?)",
          [id, m.capability],
        );
    }
    return users;
  } finally {
    await db.pool.end();
  }
}
