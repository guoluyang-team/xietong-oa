import { appOrigin } from "../server/app-origin.ts";
import mysql from "mysql2/promise";
import { createHash, randomBytes } from "node:crypto";
import {
  cp,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
  rename,
} from "node:fs/promises";
import path from "node:path";
import { workerRoot, artifactPath } from "../server/app-storage.ts";
import { verifyPackage } from "../server/app-package.ts";
import { assert } from "../server/core.ts";
import type { AppManifest } from "../contracts/apps.ts";

export type AppResource = {
  id: string;
  installation_id: string;
  team_id: string;
  release_id: string;
  digest: string;
  generation: number;
  database: string;
  user: string;
  password: string;
  runtime_key: string;
  manifest: AppManifest;
  origin: string;
  directory: string;
  sockets: string;
  pid?: number;
  container?: string;
};
export async function administrativeDatabase() {
  if (process.env.OA_APP_DB_ADMIN_PASSWORD)
    return mysql.createConnection({
      host: process.env.MYSQL_HOST || "127.0.0.1",
      port: Number(process.env.MYSQL_PORT || 3307),
      user: process.env.OA_APP_DB_ADMIN_USER || "root",
      password: process.env.OA_APP_DB_ADMIN_PASSWORD,
      multipleStatements: false,
      dateStrings: true,
    });
  assert(
    process.env.NODE_ENV !== "production",
    "执行器数据库管理凭据未配置",
    503,
  );
  return mysql.createConnection({
    socketPath:
      "/tmp/projectflow-" +
      createHash("sha256").update(process.cwd()).digest("hex").slice(0, 10) +
      ".sock",
    user: "root",
    password: await readFile(".runtime/mysql-root-secret", "utf8"),
    dateStrings: true,
  });
}
export const isResourceId = (value: string) => /^[0-9a-f-]{36}$/.test(value);
export function resourcePath(resourceId: string) {
  assert(isResourceId(resourceId), "资源标识无效");
  return path.join(workerRoot(), "resources", resourceId);
}
export const socketRoot = () =>
  process.env.OA_APP_SOCKET_ROOT ||
  (process.platform === "darwin"
    ? "/private/tmp/oa-app-sockets"
    : "/tmp/oa-app-sockets");
/** The directory mounted into the sandbox; the application can create files here. */
export function socketDirectory(resourceId: string) {
  assert(isResourceId(resourceId), "资源标识无效");
  return path.join(socketRoot(), resourceId);
}
/**
 * Worker-only directory next to the sandbox socket directory (same file system,
 * never mounted into the sandbox). Holds the verified link to runtime.sock.
 */
export const workerSocketDirectory = (sockets: string) =>
  path.join(path.dirname(sockets), ".worker", path.basename(sockets));
/** Removes every directory a resource slot may have created, whether or not resource.json was written. */
export async function discardResourceDirectory(resourceId: string) {
  const sockets = socketDirectory(resourceId);
  await rm(resourcePath(resourceId), { recursive: true, force: true });
  await rm(sockets, { recursive: true, force: true });
  await rm(workerSocketDirectory(sockets), { recursive: true, force: true });
}
/** Reads resource.json; returns undefined when it was never written or is unreadable. */
export async function resourceReadIfPresent(
  resourceId: string,
): Promise<AppResource | undefined> {
  try {
    return await resourceRead(resourceId);
  } catch (e: any) {
    if (e.code === "ENOENT" || e instanceof SyntaxError) return undefined;
    throw e;
  }
}
export async function resourceRead(resourceId: string): Promise<AppResource> {
  return JSON.parse(
    await readFile(
      path.join(resourcePath(resourceId), "resource.json"),
      "utf8",
    ),
  );
}
export async function resourceSave(r: AppResource) {
  const temporary = path.join(r.directory, "resource.json.tmp");
  await writeFile(temporary, JSON.stringify(r), { mode: 0o600 });
  await rename(temporary, path.join(r.directory, "resource.json"));
}
export async function prepareResource(
  installation: any,
  release: any,
  resourceId: string,
  publicKey: string,
): Promise<AppResource> {
  const directory = resourcePath(resourceId);
  let existing: AppResource | undefined;
  try {
    existing = await resourceRead(resourceId);
    assert(
      existing.installation_id === installation.id &&
        existing.release_id === release.id,
      "资源任务不一致",
    );
  } catch (e: any) {
    if (e.code !== "ENOENT") throw e;
  }
  const verified = verifyPackage(
    JSON.parse(await readFile(artifactPath(release.digest), "utf8")),
    publicKey,
  );
  assert(verified.digest === release.digest, "发布物摘要与审核版本不一致");
  const sockets = socketDirectory(resourceId);
  for (const dir of [
    directory,
    path.join(directory, "package"),
    path.join(directory, "objects"),
    sockets,
  ])
    await mkdir(dir, { recursive: true, mode: 0o700 });
  for (const [name, base64] of Object.entries(verified.package.files)) {
    const target = path.join(directory, "package", name),
      bytes = Buffer.from(base64, "base64");
    await mkdir(path.dirname(target), { recursive: true });
    try {
      assert(
        (await readFile(target)).equals(bytes),
        "安装缓存内容与签名版本不一致",
        409,
      );
    } catch (e: any) {
      if (e.code !== "ENOENT") throw e;
      await writeFile(target, bytes, { mode: 0o444 });
    }
  }
  if (existing) return existing;
  const suffix = resourceId.replaceAll("-", "").slice(0, 24);
  const r: AppResource = {
    id: resourceId,
    installation_id: installation.id,
    team_id: installation.team_id,
    release_id: release.id,
    digest: release.digest,
    generation: installation.generation,
    database: "app_" + suffix,
    user: "app_" + suffix,
    password: randomBytes(24).toString("hex"),
    runtime_key: randomBytes(32).toString("hex"),
    manifest: verified.package.manifest,
    origin: appOrigin(installation.id, installation.generation),
    directory,
    sockets,
  };
  await resourceSave(r);
  return r;
}
export async function schemaStatements(sql: string) {
  // Packages use SQL statements separated at CREATE/INSERT/ALTER; trigger bodies retain internal semicolons.
  return sql
    .split(/;\s*(?=(?:CREATE|INSERT|ALTER|DROP|UPDATE|DELETE|RENAME|SET)\b|$)/i)
    .map((s) => s.trim())
    .filter(Boolean);
}
async function ddlConnection(r: AppResource) {
  const root = await administrativeDatabase(),
    user = r.user + "_ddl",
    password = randomBytes(24).toString("hex");
  try {
    await root.query(
      "CREATE DATABASE IF NOT EXISTS " +
        mysql.escapeId(r.database) +
        " CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci",
    );
    await root.query("CREATE USER IF NOT EXISTS ?@'%' IDENTIFIED BY ?", [
      user,
      password,
    ]);
    await root.query("ALTER USER ?@'%' IDENTIFIED BY ? ACCOUNT UNLOCK", [
      user,
      password,
    ]);
    await root.query(
      "GRANT SELECT,INSERT,UPDATE,DELETE,CREATE,ALTER,DROP,INDEX,REFERENCES,TRIGGER ON " +
        mysql.escapeId(r.database) +
        ".* TO ?@'%'",
      [user],
    );
  } finally {
    await root.end();
  }
  const connection = await mysql.createConnection({
    host: process.env.MYSQL_HOST || "127.0.0.1",
    port: Number(process.env.MYSQL_PORT || 3307),
    user,
    password,
    database: r.database,
    dateStrings: true,
  });
  return {
    connection,
    close: async () => {
      await connection.end();
      const root = await administrativeDatabase();
      try {
        await root.query("ALTER USER ?@'%' ACCOUNT LOCK", [user]);
      } finally {
        await root.end();
      }
    },
  };
}
export async function initializeDatabase(r: AppResource, source?: AppResource) {
  const ddl = await ddlConnection(r);
  try {
    if (source) await copyDatabase(source, r, ddl.connection);
    else {
      const lifecycle = await readFile(
        new URL("../server/module-lifecycle.sql", import.meta.url),
        "utf8",
      );
      for (const sql of await schemaStatements(
        lifecycle +
          "\n" +
          (await readFile(
            path.join(r.directory, "package/schema.sql"),
            "utf8",
          )),
      ))
        await ddl.connection.query(sql);
    }
    if (source) {
      const migration = r.manifest.database.migrations.find(
        (m) => m.from === source.manifest.version,
      );
      assert(migration, "未提供数据迁移");
      for (const sql of await schemaStatements(
        await readFile(
          path.join(r.directory, "package", migration.file),
          "utf8",
        ),
      ))
        await ddl.connection.query(sql);
    }
    await ddl.connection.query(
      "INSERT INTO module_lifecycle(team_id,enabled,revision) VALUES(?,1,?) ON DUPLICATE KEY UPDATE enabled=1,revision=VALUES(revision)",
      [r.team_id, r.generation],
    );
    const root = await administrativeDatabase();
    try {
      await root.query("CREATE USER IF NOT EXISTS ?@'%' IDENTIFIED BY ?", [
        r.user,
        r.password,
      ]);
      await root.query(
        "ALTER USER ?@'%' IDENTIFIED BY ? WITH MAX_USER_CONNECTIONS 6",
        [r.user, r.password],
      );
      const [tables] = await root.query<any[]>(
        "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_TYPE='BASE TABLE'",
        [r.database],
      );
      for (const t of tables)
        await root.query(
          `GRANT ${t.name === "module_lifecycle" ? "SELECT" : "SELECT,INSERT,UPDATE,DELETE"} ON ${mysql.escapeId(r.database)}.${mysql.escapeId(t.name)} TO ?@'%'`,
          [r.user],
        );
    } finally {
      await root.end();
    }
  } finally {
    await ddl.close();
  }
}
async function copyDatabase(
  source: AppResource,
  target: AppResource,
  connection: mysql.Connection,
) {
  const root = await administrativeDatabase();
  try {
    const [tables] = await root.query<any[]>(
      "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME",
      [source.database],
    );
    await connection.query("SET FOREIGN_KEY_CHECKS=0");
    for (const t of tables) {
      const full =
        mysql.escapeId(source.database) + "." + mysql.escapeId(t.name);
      const [creation] = await root.query<any[]>("SHOW CREATE TABLE " + full);
      await connection.query(creation[0]["Create Table"]);
      for (let offset = 0; ; offset += 500) {
        const [records] = await root.query<any[]>(
          `SELECT * FROM ${full} LIMIT 500 OFFSET ${offset}`,
        );
        if (!records.length) break;
        const columns = Object.keys(records[0]);
        for (const row of records)
          await connection.query(
            `INSERT INTO ${mysql.escapeId(t.name)} (${columns.map((k) => mysql.escapeId(k)).join(",")}) VALUES (${columns.map(() => "?").join(",")})`,
            columns.map((k) =>
              typeof row[k] === "object" &&
              row[k] !== null &&
              !Buffer.isBuffer(row[k])
                ? JSON.stringify(row[k])
                : row[k],
            ),
          );
      }
    }
    const [triggers] = await root.query<any[]>(
      "SELECT TRIGGER_NAME AS name,ACTION_TIMING AS timing,EVENT_MANIPULATION AS event,EVENT_OBJECT_TABLE AS tbl,ACTION_STATEMENT AS stmt FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=?",
      [source.database],
    );
    for (const t of triggers)
      await connection.query(
        `CREATE TRIGGER ${mysql.escapeId(t.name)} ${t.timing} ${t.event} ON ${mysql.escapeId(t.tbl)} FOR EACH ROW ${t.stmt}`,
      );
    await connection.query("SET FOREIGN_KEY_CHECKS=1");
    await cp(
      path.join(source.directory, "objects"),
      path.join(target.directory, "objects"),
      { recursive: true },
    );
  } finally {
    await root.end();
  }
}
export async function inspectResource(r: AppResource) {
  const root = await administrativeDatabase();
  let records = 0,
    files = 0,
    bytes = 0;
  try {
    const [tables] = await root.query<any[]>(
      "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_TYPE='BASE TABLE'",
      [r.database],
    );
    for (const t of tables.filter((t) => t.name !== "module_lifecycle")) {
      const [count] = await root.query<any[]>(
        `SELECT COUNT(*) AS n FROM ${mysql.escapeId(r.database)}.${mysql.escapeId(t.name)}`,
      );
      records += Number(count[0].n);
    }
    const walk = async (dir: string) => {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const p = path.join(dir, entry.name);
        if (entry.isDirectory()) await walk(p);
        else {
          files++;
          bytes += (await stat(p)).size;
        }
      }
    };
    try {
      await walk(path.join(r.directory, "objects"));
    } catch (e: any) {
      if (e.code !== "ENOENT") throw e;
    }
    return { records, files, bytes, empty: records === 0 && files === 0 };
  } finally {
    await root.end();
  }
}
export async function drainDatabase(r: AppResource) {
  const root = await administrativeDatabase();
  try {
    for (let attempt = 0; attempt < 100; attempt++) {
      const [connections] = await root.query<any[]>(
        "SELECT ID FROM information_schema.PROCESSLIST WHERE USER=?",
        [r.user],
      );
      if (!connections.length) return;
      for (const connection of connections) {
        assert(
          Number.isSafeInteger(Number(connection.ID)),
          "数据库连接标识无效",
        );
        try {
          await root.query("KILL CONNECTION " + Number(connection.ID));
        } catch (e: any) {
          if (e.code !== "ER_NO_SUCH_THREAD") throw e;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw Error("应用数据库事务尚未排空，操作已停止");
  } finally {
    await root.end();
  }
}
export async function destroyResource(r: AppResource, keepPackage = false) {
  const root = await administrativeDatabase();
  try {
    await root.query("DROP DATABASE IF EXISTS " + mysql.escapeId(r.database));
    await root.query("DROP USER IF EXISTS ?@'%'", [r.user]);
    await root.query("DROP USER IF EXISTS ?@'%'", [r.user + "_ddl"]);
  } finally {
    await root.end();
  }
  await rm(r.sockets, { recursive: true, force: true });
  await rm(workerSocketDirectory(r.sockets), { recursive: true, force: true });
  if (!keepPackage) {
    await rm(path.join(r.directory, "package"), {
      recursive: true,
      force: true,
    });
    await rm(path.join(r.directory, "objects"), {
      recursive: true,
      force: true,
    });
  } else {
    await rm(path.join(r.directory, "objects"), {
      recursive: true,
      force: true,
    });
    await mkdir(path.join(r.directory, "objects"), { mode: 0o700 });
  }
}
