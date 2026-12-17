import { randomBytes } from "node:crypto";
import type { DB } from "../../../packages/server/db.ts";
import { run } from "./db.ts";

// 40 random bits, without visually ambiguous letters or digits. UUID remains the internal key.
const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const newTeamCode = () =>
  "T-" +
  Array.from(randomBytes(8), (n) => alphabet[n % alphabet.length]).join("");

export async function insertTeam(
  team: {
    id: string;
    name: string;
    ownerId: string;
    createKey?: string;
    createHash?: string;
  },
  db: DB,
) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newTeamCode();
    try {
      await run(
        "INSERT INTO teams(id,code,name,created_by,owner_user_id,create_key,create_hash) VALUES(?,?,?,?,?,?,?)",
        [
          team.id,
          code,
          team.name,
          team.ownerId,
          team.ownerId,
          team.createKey ?? null,
          team.createHash ?? null,
        ],
        db,
      );
      return code;
    } catch (error) {
      const sql = error as { code?: string; sqlMessage?: string };
      if (
        sql.code !== "ER_DUP_ENTRY" ||
        !sql.sqlMessage?.includes("uq_team_code") ||
        attempt === 4
      )
        throw error;
    }
  }
  throw new Error("团队编号生成失败");
}
