import { identity } from "../../../packages/server/identity.ts";
import { one, run, transaction } from "./db.ts";
import { createTemplate } from "./templates.ts";
export async function initializeProjectDefaults() {
  await transaction(async (db) => {
    const claim = await run(
      "INSERT IGNORE INTO initialization(id) VALUES('default-template')",
      [],
      db,
    );
    if (
      !claim.affectedRows ||
      (await one("SELECT id FROM project_templates LIMIT 1", [], db))
    )
      return;
    await createTemplate(
      db,
      "通用项目",
      {
        description: "适用于日常协作项目",
        notes: "",
        color: "#2563eb",
        statuses: [
          { name: "待启动", kind: "active", color: "#64748b" },
          { name: "进行中", kind: "active", color: "#2563eb" },
          { name: "已完成", kind: "completed", color: "#059669" },
          { name: "已取消", kind: "cancelled", color: "#94a3b8" },
        ],
        tasks: [],
      },
      { ...identity(), role: "admin" },
    );
  });
}
