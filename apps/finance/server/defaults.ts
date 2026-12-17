import { createHash } from "node:crypto";
import { teamContext } from "../../../packages/server/team-context.ts";
import { run, transaction } from "./db.ts";
export async function initializeCategories() {
  const teamId = teamContext().teamId;
  await transaction(async (db) => {
    for (const name of ["差旅费", "办公费", "材料费", "服务费", "其他费用"]) {
      const h = createHash("sha256")
        .update(teamId + "/finance/default/" + name)
        .digest("hex");
      const id = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
      await run(
        "INSERT IGNORE INTO categories(id,name) VALUES(?,?)",
        [id, name],
        db,
      );
    }
  });
}
