import { AsyncLocalStorage } from "node:async_hooks";
import type { Pool, PoolConnection } from "mysql2/promise";
import { assert } from "./core.ts";
import { teamContext } from "./team-context.ts";

const pools = new Map<string, Pool[]>();
const scope = new AsyncLocalStorage<{
  module: string;
  teamId: string;
  db: PoolConnection;
}>();
export function registerModulePool(module: string, pool: Pool) {
  const list = pools.get(module) || [];
  list.push(pool);
  pools.set(module, list);
  const end = pool.end.bind(pool);
  pool.end = async () => {
    pools.set(
      module,
      (pools.get(module) || []).filter((p) => p !== pool),
    );
    await end();
  };
}
export async function lockActiveModule(
  db: PoolConnection,
  teamId: string,
  revision?: number,
) {
  const [rows] = await db.query<any[]>(
    "SELECT enabled,revision FROM module_lifecycle WHERE team_id=? FOR SHARE",
    [teamId],
  );
  assert(
    rows[0]?.enabled === 1 &&
      (revision === undefined || rows[0].revision === revision),
    "此应用已停用或正在清理，请返回团队管理",
    403,
  );
}
export function inModuleTransaction<T>(
  module: string,
  db: PoolConnection,
  fn: () => Promise<T>,
) {
  return scope.run({ module, teamId: teamContext().teamId, db }, fn);
}
/** A shared database lock also protects object writes across module replicas. */
export async function withActiveModule<T>(
  module: string,
  fn: () => Promise<T>,
): Promise<T> {
  const team = teamContext();
  if (!team.module) return fn(); // Explicit trusted maintenance context (seed/cleanup CLI).
  assert(team.module === module, "应用上下文不一致", 403);
  const current = scope.getStore();
  if (current?.module === module && current.teamId === team.teamId) return fn();
  const pool = pools.get(module)?.[0];
  assert(pool, "应用服务未初始化", 503);
  const db = await pool.getConnection();
  try {
    await db.beginTransaction();
    await lockActiveModule(db, team.teamId, team.moduleRevision);
    const result = await inModuleTransaction(module, db, fn);
    await db.commit();
    return result;
  } catch (e) {
    await db.rollback();
    throw e;
  } finally {
    db.release();
  }
}
