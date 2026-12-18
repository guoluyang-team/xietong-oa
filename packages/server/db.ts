import "dotenv/config";
import { authPlugins } from "mysql2";
import mysql, {
  type Pool,
  type PoolConnection,
  type ResultSetHeader,
} from "mysql2/promise";
import { envName } from "../contracts/modules.ts";
import {
  inModuleTransaction,
  lockActiveModule,
  registerModulePool,
} from "./module-gate.ts";
import { teamContext } from "./team-context.ts";
import { scopeTeamSql } from "./team-sql.ts";
import { assert } from "./core.ts";
export type DB = Pool | PoolConnection;
export function createDatabase(module: string) {
  const prefix = "OA_" + envName(module) + "_DB_";
  const required = (key: string) => {
    const value = process.env[prefix + key];
    if (!value) throw new Error(`Missing ${prefix + key}`);
    return value;
  };
  const pool = mysql.createPool({
    ...(process.env.MYSQL_SOCKET
      ? {
          socketPath: process.env.MYSQL_SOCKET,
          authPlugins: {
            caching_sha2_password: authPlugins.caching_sha2_password({
              overrideIsSecure: false,
            }),
          },
        }
      : {}),
    host: process.env.MYSQL_HOST || "127.0.0.1",
    port: Number(process.env.MYSQL_PORT || 3307),
    user: required("USER"),
    password: required("PASSWORD"),
    database: required("NAME"),
    connectionLimit: process.env.OA_APP_INSTALLATION_ID ? 4 : 10,
    charset: "utf8mb4",
    dateStrings: true,
    timezone: "+08:00",
    decimalNumbers: false,
  });
  if (module !== "platform") registerModulePool(module, pool);
  const scoped = (sql: string) => {
    if (module === "platform" || /^SELECT 1\s*;?$/i.test(sql.trim()))
      return sql;
    const context = teamContext();
    assert(
      !context.module || context.module === module,
      "应用上下文不一致",
      403,
    );
    return scopeTeamSql(sql, context.teamId);
  };
  const rows = async <T = any>(
    sql: string,
    values: any[] = [],
    db: DB = pool,
  ): Promise<T[]> => {
    if (
      db === pool &&
      module !== "platform" &&
      !/^SELECT 1\s*;?$/i.test(sql.trim()) &&
      teamContext().module
    )
      return transaction((conn) => rows<T>(sql, values, conn));
    const [result] = await db.query(scoped(sql), values);
    return result as T[];
  };
  const one = async <T = any>(
    sql: string,
    values: any[] = [],
    db: DB = pool,
  ): Promise<T | undefined> => (await rows<T>(sql, values, db))[0];
  const run = async (
    sql: string,
    values: any[] = [],
    db: DB = pool,
  ): Promise<ResultSetHeader> => {
    if (db === pool && module !== "platform" && teamContext().module)
      return transaction((conn) => run(sql, values, conn));
    const [result] = await db.query(scoped(sql), values);
    return result as ResultSetHeader;
  };
  const transaction = async <T>(fn: (db: PoolConnection) => Promise<T>) => {
    const db = await pool.getConnection();
    try {
      await db.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
      await db.beginTransaction();
      if (module !== "platform" && teamContext().module)
        await lockActiveModule(
          db,
          teamContext().teamId,
          teamContext().moduleRevision,
        );
      const value =
        module === "platform"
          ? await fn(db)
          : await inModuleTransaction(module, db, () => fn(db));
      await db.commit();
      return value;
    } catch (e) {
      await db.rollback();
      throw e;
    } finally {
      db.release();
    }
  };
  return { pool, rows, one, run, transaction };
}
