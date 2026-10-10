import { envName } from "../contracts/modules.ts";
import "dotenv/config";
import mysql, {
  type PoolConnection,
  type Pool,
  type ResultSetHeader,
} from "mysql2/promise";
export type DB = Pool | PoolConnection;
export function createDatabase(module: string) {
  const prefix = "OA_" + envName(module) + "_DB_";
  const required = (key: string) => {
    const value = process.env[prefix + key];
    if (!value) throw new Error(`Missing ${prefix + key}`);
    return value;
  };
  const pool = mysql.createPool({
    host: process.env.MYSQL_HOST || "127.0.0.1",
    port: Number(process.env.MYSQL_PORT || 3307),
    user: required("USER"),
    password: required("PASSWORD"),
    database: required("NAME"),
    connectionLimit: 10,
    charset: "utf8mb4",
    dateStrings: true,
    timezone: "+08:00",
    decimalNumbers: false,
  });
  const rows = async <T = any>(
    sql: string,
    values: any[] = [],
    db: DB = pool,
  ): Promise<T[]> => {
    const [result] = await db.query(sql, values);
    return result as T[];
  };
  const one = async <T = any>(
    sql: string,
    values: any[] = [],
    db: DB = pool,
  ): Promise<T | undefined> => (await rows<T>(sql, values, db))[0];
  const run = async (sql: string, values: any[] = [], db: DB = pool) => {
    const [result] = await db.query(sql, values);
    return result as ResultSetHeader;
  };
  const transaction = async <T>(fn: (db: PoolConnection) => Promise<T>) => {
    const db = await pool.getConnection();
    try {
      await db.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
      await db.beginTransaction();
      const value = await fn(db);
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
