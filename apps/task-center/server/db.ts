import { createDatabase } from "../../../packages/server/db.ts";
export type { DB } from "../../../packages/server/db.ts";
export const { pool, rows, one, run, transaction } =
  createDatabase("task-center");
