import "dotenv/config";
import mysql from "mysql2/promise";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  chmod,
  copyFile,
  mkdir,
  open,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { marketRoot, workerRoot } from "../packages/server/app-storage.ts";
const hash = (value: Buffer | string) =>
  createHash("sha256").update(value).digest("hex");
async function command(bin: string, args: string[], options: any = {}) {
  const child = spawn(bin, args, {
    stdio: ["ignore", "ignore", "pipe"],
    ...options,
  });
  let error = "";
  child.stderr?.on("data", (d) => (error += d));
  const code = await new Promise<number | null>((resolve, reject) => {
    child.on("close", resolve);
    child.on("error", reject);
  });
  if (code !== 0) throw Error(path.basename(bin) + " failed: " + error);
}
async function maintenance() {
  if (
    process.env.NODE_ENV === "production" ||
    !["127.0.0.1", "localhost"].includes(process.env.MYSQL_HOST || "")
  )
    throw Error("此完整快照工具仅用于本地开发；生产使用数据库和应用磁盘快照");
  const socket =
    "/tmp/projectflow-" + hash(process.cwd()).slice(0, 10) + ".sock";
  const password = await readFile(".runtime/mysql-root-secret", "utf8");
  const db = await mysql.createConnection({
    socketPath: socket,
    user: "root",
    password,
  });
  const bin =
    process.env.OA_MYSQL_BIN ||
    path.resolve(".runtime/mysql-9.7.1-macos15-arm64/bin");
  return { db, bin, socket, password };
}
export async function createBackup(
  root = process.env.OA_BACKUP_ROOT || path.resolve("..", "协同办公系统备份"),
) {
  const dest = path.join(root, "snapshot-" + Date.now());
  await mkdir(dest, { recursive: true, mode: 0o700 });
  const { db, bin, socket, password } = await maintenance();
  try {
    const platform = process.env.OA_PLATFORM_DB_NAME!;
    if (!/^[a-z0-9_]+$/.test(platform)) throw Error("平台数据库名称无效");
    const [installs] = await db.query<any[]>(
      "SELECT runtime FROM " +
        mysql.escapeId(platform) +
        ".app_installations WHERE runtime IS NOT NULL AND state<>'removed'",
    );
    const names = [
      platform,
      ...new Set(installs.map((i) => i.runtime.database as string)),
    ];
    if (names.some((n) => !n || !/^\w+$/.test(n)))
      throw Error("数据库名称无效");
    const counts: Record<string, Record<string, number>> = {};
    for (const name of names as string[]) {
      counts[name] = {};
      const [tables] = await db.query<any[]>(
        "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_TYPE='BASE TABLE'",
        [name],
      );
      for (const t of tables) {
        const [r] = await db.query<any[]>(
          "SELECT COUNT(*) AS n FROM " +
            mysql.escapeId(name) +
            "." +
            mysql.escapeId(t.name),
        );
        counts[name][t.name] = r[0].n;
      }
    }
    const target = await open(path.join(dest, "databases.sql"), "wx", 0o600);
    try {
      await command(
        path.join(bin, "mysqldump"),
        [
          "--no-defaults",
          "--protocol=socket",
          "--host=localhost",
          "--socket=" + socket,
          "--user=root",
          "--single-transaction",
          "--skip-lock-tables",
          "--no-tablespaces",
          "--set-gtid-purged=OFF",
          "--databases",
          ...(names as string[]),
        ],
        {
          env: { ...process.env, MYSQL_PWD: password },
          stdio: ["ignore", target.fd, "pipe"],
        },
      );
    } finally {
      await target.close();
    }
    const source = (await readdir(".")).filter(
      (n) =>
        ![
          ".runtime",
          "node_modules",
          "dist",
          "outputs",
          ".env",
          ".DS_Store",
        ].includes(n),
    );
    await command("tar", ["-czf", path.join(dest, "source.tar.gz"), ...source]);
    for (const [name, source] of [
      ["market.tar.gz", marketRoot()],
      ["applications.tar.gz", workerRoot()],
    ]) {
      await command("tar", ["-czf", path.join(dest, name), "-C", source, "."]);
    }
    await copyFile(".env", path.join(dest, "environment.env"));
    const files: Record<string, unknown> = {};
    for (const name of await readdir(dest)) {
      await chmod(path.join(dest, name), 0o600);
      const bytes = await readFile(path.join(dest, name));
      files[name] = { bytes: bytes.length, sha256: hash(bytes) };
    }
    await writeFile(
      path.join(dest, "manifest.json"),
      JSON.stringify(
        {
          createdAt: new Date().toISOString(),
          databases: names,
          counts,
          files,
        },
        null,
        2,
      ),
      { mode: 0o600 },
    );
    return dest;
  } finally {
    await db.end();
  }
}
export async function verifyBackup(dest: string) {
  const manifest = JSON.parse(
    await readFile(path.join(dest, "manifest.json"), "utf8"),
  );
  for (const [name, info] of Object.entries<any>(manifest.files)) {
    if (path.basename(name) !== name) throw Error("清单文件路径无效");
    const bytes = await readFile(path.join(dest, name));
    if (bytes.length !== info.bytes || hash(bytes) !== info.sha256)
      throw Error("备份校验失败：" + name);
  }
  const { db, bin, socket, password } = await maintenance(),
    prefix = "oa_restore_" + randomBytes(6).toString("hex") + "_",
    scratch = path.join(dest, ".restore-" + randomBytes(4).toString("hex"));
  const restored: string[] = [];
  await mkdir(scratch, { mode: 0o700 });
  try {
    let sql = await readFile(path.join(dest, "databases.sql"), "utf8");
    if (!sql.includes("Dump completed")) throw Error("SQL 备份不完整");
    for (const [index, original] of manifest.databases.entries()) {
      if (!/^\w+$/.test(original)) throw Error("数据库清单无效");
      const name = prefix + index;
      restored.push(name);
      // Only database context statements are rewritten; business string values remain unchanged.
      sql = sql
        .replace(
          new RegExp("^CREATE DATABASE[^\\n]*`" + original + "`[^\\n]*;", "gm"),
          "CREATE DATABASE `" +
            name +
            "` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;",
        )
        .replace(
          new RegExp("^USE `" + original + "`;", "gm"),
          "USE `" + name + "`;",
        );
    }
    // Reject an unrewritten context before executing the private scratch import.
    const contexts = [...sql.matchAll(/^USE `([^`]+)`;/gm)].map((m) => m[1]);
    if (
      contexts.length !== restored.length ||
      contexts.some((n) => !restored.includes(n))
    )
      throw Error("恢复目标校验失败");
    const input = path.join(scratch, "restore.sql");
    await writeFile(input, sql, { mode: 0o600 });
    const file = await open(input, "r");
    try {
      await command(
        path.join(bin, "mysql"),
        [
          "--no-defaults",
          "--protocol=socket",
          "--host=localhost",
          "--socket=" + socket,
          "--user=root",
        ],
        {
          env: { ...process.env, MYSQL_PWD: password },
          stdio: [file.fd, "ignore", "pipe"],
        },
      );
    } finally {
      await file.close();
    }
    let tables = 0,
      records = 0;
    for (const [index, original] of manifest.databases.entries())
      for (const [table, n] of Object.entries<number>(
        manifest.counts[original],
      )) {
        const [r] = await db.query<any[]>(
          "SELECT COUNT(*) AS n FROM " +
            mysql.escapeId(restored[index]) +
            "." +
            mysql.escapeId(table),
        );
        if (r[0].n !== n)
          throw Error("恢复记录数量不符：" + original + "." + table);
        tables++;
        records += n;
      }
    for (const archive of Object.keys(manifest.files).filter((name) =>
      name.endsWith(".tar.gz"),
    )) {
      const listing = path.join(scratch, archive + ".list"),
        list = await open(listing, "w");
      try {
        await command("tar", ["-tzf", path.join(dest, archive)], {
          stdio: ["ignore", list.fd, "pipe"],
        });
      } finally {
        await list.close();
      }
      if (
        (await readFile(listing, "utf8"))
          .split("\n")
          .some((n) => path.isAbsolute(n) || n.split("/").includes(".."))
      )
        throw Error("归档路径无效");
      const directory = path.join(scratch, archive);
      await mkdir(directory);
      await command("tar", ["-xzf", path.join(dest, archive), "-C", directory]);
    }
    const report = {
      verifiedAt: new Date().toISOString(),
      databases: restored.length,
      tables,
      records,
      checksums: true,
      sourceRestored: true,
      objectsRestored: true,
      originalDatabasesUntouched: true,
    };
    await writeFile(
      path.join(dest, "restore-verification.json"),
      JSON.stringify(report, null, 2),
      { mode: 0o600 },
    );
    return report;
  } finally {
    for (const name of restored)
      await db.query("DROP DATABASE IF EXISTS " + mysql.escapeId(name));
    await db.end();
    await rm(scratch, { recursive: true, force: true });
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "verify") {
    if (!process.argv[3]) throw Error("请指定备份目录");
    console.log(
      JSON.stringify(await verifyBackup(path.resolve(process.argv[3]))),
    );
  } else if (!process.argv[2]) console.log(await createBackup());
  else throw Error("用法：oa-backup.ts [verify <备份目录>]");
}
