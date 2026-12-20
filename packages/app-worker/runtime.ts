import { convertOffice } from "./preview.ts";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import {
  chmod,
  link,
  lstat,
  mkdir,
  open,
  realpath,
  rm,
  writeFile,
  rename,
  stat,
  readdir,
} from "node:fs/promises";
import { createReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { timingSafeEqual } from "node:crypto";
import { assert } from "../server/core.ts";
import { envName } from "../contracts/modules.ts";
import {
  type AppResource,
  resourceSave,
  workerSocketDirectory,
} from "./resources.ts";

const running = new Map<
  string,
  { child: ChildProcess; servers: net.Server[]; drain: () => Promise<void> }
>();
const safeEqual = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
export async function platformControl(route: string, body: any) {
  const response = await fetch(
    (process.env.OA_PLATFORM_URL || "http://127.0.0.1:3002") +
      "/internal/app-runtime/" +
      route,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OA-Worker-Key": process.env.OA_APP_WORKER_KEY!,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    },
  );
  const data = (await response.json()) as any;
  assert(response.ok, data.error || "平台安装控制服务不可用", response.status);
  return data;
}
/**
 * Small request to an application's own socket (health and telemetry).
 * The whole exchange has one deadline and the response size is capped, so a
 * slow or endless response cannot stall or exhaust the worker.
 */
export function socketRequest(
  socketPath: string,
  requestPath: string,
  method = "GET",
  headers: Record<string, string> = {},
  { maxBytes = 16 * 1024, timeout = 5000 } = {},
): Promise<{ status: number; body: Buffer }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (
      error: Error | null,
      value?: { status: number; body: Buffer },
    ) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) {
        request.destroy();
        reject(error);
      } else resolve(value!);
    };
    const timer = setTimeout(() => finish(Error("运行环境响应超时")), timeout);
    const request = http.request(
      { socketPath, path: requestPath, method, headers },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        if (Number(res.headers["content-length"] || 0) > maxBytes) {
          finish(
            Object.assign(Error("运行环境响应超过大小限制"), {
              oversized: true,
            }),
          );
          return;
        }
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > maxBytes)
            finish(
              Object.assign(Error("运行环境响应超过大小限制"), {
                oversized: true,
              }),
            );
          else chunks.push(c);
        });
        res.on("end", () =>
          finish(null, {
            status: res.statusCode || 500,
            body: Buffer.concat(chunks),
          }),
        );
        res.on("error", (e) => finish(e));
      },
    );
    request.on("error", (e) => finish(e));
    request.end();
  });
}
/**
 * Path the worker and edge use to reach an application's HTTP socket.
 * It is a hard link kept in a worker-only directory that is never mounted into
 * the sandbox, so the application cannot replace it with a symlink or with
 * another socket after start-up.
 */
export const runtimeSocketPath = (r: Pick<AppResource, "sockets">) =>
  path.join(workerSocketDirectory(r.sockets), "runtime.sock");
/**
 * Links the socket the application just bound into the worker-only directory.
 * Only a plain socket file with a single link is accepted (not a symlink, not
 * a hard link to some other socket, not the broker or database socket).
 */
export async function captureRuntimeSocket(r: Pick<AppResource, "sockets">) {
  const source = path.join(r.sockets, "runtime.sock"),
    target = runtimeSocketPath(r);
  const before = await lstat(source);
  assert(
    before.isSocket() && before.nlink === 1,
    "应用运行入口不是应用自己创建的 socket",
    503,
  );
  for (const name of ["broker.sock", "database.sock"]) {
    const other = await lstat(path.join(r.sockets, name)).catch(() => null);
    assert(
      !other || other.ino !== before.ino || other.dev !== before.dev,
      "应用运行入口不是应用自己创建的 socket",
      503,
    );
  }
  await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  await rm(target, { force: true });
  await link(source, target);
  const after = await lstat(target);
  // link() follows a symlink on some systems; the inode check catches a swap
  // between the lstat above and the link call.
  if (
    !after.isSocket() ||
    after.ino !== before.ino ||
    after.dev !== before.dev
  ) {
    await rm(target, { force: true });
    assert(false, "应用运行入口在检查期间被替换", 503);
  }
  return target;
}
const COM_CHANGE_USER = 0x11,
  CLIENT_COMPRESS = 0x20,
  CLIENT_PROTOCOL_41 = 0x200,
  CLIENT_SSL = 0x800,
  CLIENT_ZSTD_COMPRESSION = 0x4000000;
/**
 * Inspects the client side of the MySQL protocol passing through the database
 * proxy. Only the installation's own MySQL account may log in, and the
 * connection cannot switch to another account later (COM_CHANGE_USER).
 * Returns the bytes that may be forwarded now; throws to close the connection.
 */
export function mysqlClientGuard(allowedUser: string) {
  let handshake: Buffer | null = Buffer.alloc(0);
  let header: number[] = [],
    remaining = 0,
    command = false;
  const scan = (chunk: Buffer) => {
    for (let i = 0; i < chunk.length;) {
      if (remaining > 0) {
        if (command) {
          assert(chunk[i] !== COM_CHANGE_USER, "应用不能切换数据库账号", 403);
          command = false;
        }
        const take = Math.min(remaining, chunk.length - i);
        i += take;
        remaining -= take;
        continue;
      }
      header.push(chunk[i++]);
      if (header.length === 4) {
        remaining = header[0] | (header[1] << 8) | (header[2] << 16);
        // Every client command starts a new packet sequence at 0.
        command = header[3] === 0 && remaining > 0;
        header = [];
      }
    }
    return chunk;
  };
  return (chunk: Buffer): Buffer => {
    if (!handshake) return scan(chunk);
    handshake = Buffer.concat([handshake, chunk]);
    if (handshake.length < 4) return Buffer.alloc(0);
    const length = handshake.readUIntLE(0, 3);
    assert(length >= 33 && length <= 16384, "数据库登录请求无效", 403);
    if (handshake.length < 4 + length) return Buffer.alloc(0);
    const payload = handshake.subarray(4, 4 + length),
      flags = payload.readUInt32LE(0),
      end = payload.indexOf(0, 32);
    assert(
      handshake[3] === 1 &&
        flags & CLIENT_PROTOCOL_41 &&
        !(flags & (CLIENT_SSL | CLIENT_COMPRESS | CLIENT_ZSTD_COMPRESSION)) &&
        end > 32 &&
        payload.subarray(32, end).toString("utf8") === allowedUser,
      "应用只能使用本安装的数据库账号",
      403,
    );
    const first = handshake.subarray(0, 4 + length),
      rest = handshake.subarray(4 + length);
    handshake = null;
    return Buffer.concat([first, scan(rest)]);
  };
}
async function bodyOf(req: http.IncomingMessage, limit = 52 * 1024 * 1024) {
  let length = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    length += chunk.length;
    assert(length <= limit, "资源请求超过大小限制", 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
function filePath(r: AppResource, key: string) {
  assert(
    key.startsWith(`${r.manifest.runtime.api_key}/teams/${r.team_id}/`) &&
      key.split("/").every((p) => p && p !== "." && p !== "..") &&
      !/[\\\x00-\x1f]/.test(key),
    "文件路径不属于本安装",
    403,
  );
  // Key is mapped to a digest, never interpreted as a filesystem path.
  return import("node:crypto").then(({ createHash }) =>
    path.join(
      r.directory,
      "objects",
      createHash("sha256").update(key).digest("hex"),
    ),
  );
}
async function startBrokers(r: AppResource) {
  await mkdir(r.sockets, { recursive: true, mode: 0o700 });
  const databaseSocket = path.join(r.sockets, "database.sock"),
    brokerSocket = path.join(r.sockets, "broker.sock");
  for (const p of [databaseSocket, brokerSocket]) await rm(p, { force: true });
  const connections = new Set<net.Socket>();
  const database = net.createServer((client) => {
    if (connections.size >= 8) {
      client.destroy();
      return;
    }
    const upstream = net.connect({
      host: process.env.MYSQL_HOST || "127.0.0.1",
      port: Number(process.env.MYSQL_PORT || 3307),
    });
    const guard = mysqlClientGuard(r.user);
    connections.add(client);
    client.on("close", () => {
      connections.delete(client);
      upstream.destroy();
    });
    client.on("error", () => upstream.destroy());
    upstream.on("error", () => client.destroy());
    upstream.on("close", () => client.destroy());
    client.on("data", (chunk: Buffer) => {
      let allowed: Buffer;
      try {
        allowed = guard(chunk);
      } catch {
        client.destroy();
        upstream.destroy();
        return;
      }
      if (allowed.length && !upstream.write(allowed)) {
        client.pause();
        upstream.once("drain", () => client.resume());
      }
    });
    client.on("end", () => upstream.end());
    upstream.pipe(client);
  });
  let activeRequests = 0,
    activeUploads = 0,
    fileWrite: Promise<void> = Promise.resolve();
  const broker = http.createServer(async (req, res) => {
    activeRequests++;
    let upload = false;
    try {
      // Bounded per installation so requests cannot pile up without limit in
      // the worker; uploads (whose bodies are held in memory) are capped lower.
      assert(activeRequests <= 64, "应用资源请求过多，请稍后重试", 503);
      assert(
        safeEqual(String(req.headers["x-oa-runtime-key"] || ""), r.runtime_key),
        "运行身份无效",
        403,
      );
      const url = new URL(req.url || "/", "http://broker");
      if (url.pathname === "/identity" && req.method === "POST") {
        const data = JSON.parse((await bodyOf(req, 8192)).toString());
        const identity = await platformControl("identity", {
          installation_id: r.installation_id,
          generation: r.generation,
          token: data.token,
        });
        assert(identity.team_id === r.team_id, "团队身份不一致", 403);
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(identity));
        return;
      }
      if (url.pathname === "/health") {
        res.end('{"ok":true}');
        return;
      }
      assert(
        r.manifest.capabilities.includes("files"),
        "应用未声明文件能力",
        403,
      );
      if (
        (url.pathname === "/preview" && req.method === "POST") ||
        req.method === "PUT"
      ) {
        upload = true;
        assert(++activeUploads <= 4, "应用文件上传过多，请稍后重试", 503);
      }
      if (url.pathname === "/preview" && req.method === "POST") {
        await platformControl("writable", {
          installation_id: r.installation_id,
          generation: r.generation,
        });
        const result = await convertOffice(
          url.searchParams.get("extension") || "",
          await bodyOf(req),
        );
        res.setHeader("Content-Type", "application/pdf");
        res.end(result);
        return;
      }
      assert(url.pathname === "/objects", "资源接口不存在", 404);
      const key = url.searchParams.get("key") || "",
        file = await filePath(r, key);
      if (req.method === "PUT") {
        await platformControl("writable", {
          installation_id: r.installation_id,
          generation: r.generation,
        });
        const bytes = await bodyOf(req);
        const previous = fileWrite;
        let unlock!: () => void;
        fileWrite = new Promise((resolve) => {
          unlock = resolve;
        });
        await previous;
        try {
          let size = 0;
          for (const name of await readdir(path.join(r.directory, "objects")))
            size += (await stat(path.join(r.directory, "objects", name))).size;
          let existing = 0;
          try {
            existing = (await stat(file)).size;
          } catch (e: any) {
            if (e.code !== "ENOENT") throw e;
          }
          assert(
            size - existing + bytes.length <= 1024 * 1024 * 1024,
            "应用文件空间已达到 1 GB 配额",
            413,
          );
          await writeFile(file + ".tmp", bytes, { mode: 0o600 });
          await rename(file + ".tmp", file);
        } finally {
          unlock();
        }
        res.end('{"ok":true}');
        return;
      }
      if (req.method === "GET") {
        const info = await stat(file);
        res.setHeader("Content-Length", info.size);
        await pipeline(createReadStream(file), res);
        return;
      }
      if (req.method === "DELETE") {
        await platformControl("writable", {
          installation_id: r.installation_id,
          generation: r.generation,
        });
        await rm(file, { force: true });
        res.end('{"ok":true}');
        return;
      }
      assert(false, "资源操作不支持", 405);
    } catch (e: any) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      res.statusCode = e.code === "ENOENT" ? 404 : e.status || 503;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          error: e.status
            ? e.message
            : e.code === "ENOENT"
              ? "文件不存在"
              : "应用资源暂不可用",
        }),
      );
    } finally {
      activeRequests--;
      if (upload) activeUploads--;
    }
  });
  await Promise.all([
    new Promise<void>((resolve, reject) => {
      database.once("error", reject);
      database.listen(databaseSocket, resolve);
    }),
    new Promise<void>((resolve, reject) => {
      broker.once("error", reject);
      broker.listen(brokerSocket, resolve);
    }),
  ]);
  for (const p of [databaseSocket, brokerSocket]) await chmod(p, 0o666);
  database.on("close", () => {
    for (const s of connections) s.destroy();
  });
  return {
    servers: [database, broker],
    connections,
    drain: async () => {
      broker.closeAllConnections();
      for (const s of connections) s.destroy();
      for (let attempt = 0; activeRequests && attempt < 600; attempt++)
        await new Promise((resolve) => setTimeout(resolve, 50));
      assert(activeRequests === 0, "文件操作尚未排空，不能切换应用资源", 503);
    },
  };
}
export function dockerArguments(
  r: AppResource,
  environmentFile: string,
  image: string,
) {
  return [
    "run",
    "--rm",
    "--name",
    "oa-app-" + r.id,
    "--runtime",
    process.env.OA_APP_SANDBOX_RUNTIME || "runsc",
    "--network",
    "none",
    "--read-only",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--pids-limit",
    "64",
    "--memory",
    "384m",
    "--cpus",
    "0.5",
    "--user",
    "10001:10001",
    "--tmpfs",
    "/tmp:rw,noexec,nosuid,size=32m",
    "--mount",
    `type=bind,src=${path.join(r.directory, "package")},dst=/app,readonly`,
    "--mount",
    `type=bind,src=${r.sockets},dst=/run/app`,
    "--env-file",
    environmentFile,
    "--workdir",
    "/app",
    image,
    "node",
    "--max-old-space-size=256",
    "/app/runner.cjs",
  ];
}
export async function startRuntime(r: AppResource) {
  if (running.has(r.id)) return;
  const pkg = path.join(r.directory, "package"),
    socket = path.join(r.sockets, "runtime.sock");
  await rm(socket, { force: true });
  await rm(runtimeSocketPath(r), { force: true });
  const runner = `const fs=require('node:fs');const {app}=require('./server.cjs');if(!app||typeof app.listen!=='function')throw Error('Application must export app');const server=app.listen(process.env.OA_APP_HTTP_SOCKET,error=>{if(error)throw error;fs.chmodSync(process.env.OA_APP_HTTP_SOCKET,0o666);});process.on('SIGTERM',()=>server.close(()=>process.exit(0)));`;
  await rm(path.join(pkg, "runner.cjs"), { force: true });
  await writeFile(path.join(pkg, "runner.cjs"), runner, { mode: 0o444 });
  // Node 24.21+ throws when a parent package.json exists but the sandbox denies reading it.
  // A package-local package.json stops that lookup; a signed package's own file is kept.
  try {
    await writeFile(path.join(pkg, "package.json"), "{}\n", {
      mode: 0o444,
      flag: "wx",
    });
  } catch (e: any) {
    if (e.code !== "EEXIST") throw e;
  }
  const driver =
    process.env.OA_APP_RUNTIME_DRIVER ||
    (process.platform === "darwin" ? "seatbelt" : "docker");
  assert(
    driver === "docker" ||
      (driver === "seatbelt" &&
        process.platform === "darwin" &&
        process.env.NODE_ENV !== "production"),
    "生产环境必须配置容器沙箱执行器",
    503,
  );
  const runtimeSockets = driver === "docker" ? "/run/app" : r.sockets,
    prefix = "OA_" + envName(r.manifest.runtime.api_key) + "_DB_";
  const environment: Record<string, string> = {
    NODE_ENV: "production",
    TZ: "Asia/Shanghai",
    STORAGE_DRIVER: "broker",
    OA_APP_INSTALLATION_ID: r.installation_id,
    OA_APP_TEAM_ID: r.team_id,
    OA_APP_GENERATION: String(r.generation),
    OA_APP_RUNTIME_KEY: r.runtime_key,
    OA_APP_BROKER_SOCKET: path.join(runtimeSockets, "broker.sock"),
    OA_APP_HTTP_SOCKET: path.join(runtimeSockets, "runtime.sock"),
    MYSQL_SOCKET: path.join(runtimeSockets, "database.sock"),
    [prefix + "NAME"]: r.database,
    [prefix + "USER"]: r.user,
    [prefix + "PASSWORD"]: r.password,
    APP_ORIGIN: r.origin,
    OA_APP_SANDBOX: "true",
    OA_MONITOR_KEY: r.runtime_key,
  };
  let bin: string, args: string[];
  if (driver === "docker") {
    await chmod(pkg, 0o755);
    await chmod(r.sockets, 0o777);
    const environmentFile = path.join(r.directory, "runtime.env");
    await writeFile(
      environmentFile,
      Object.entries(environment)
        .map(([key, value]) => key + "=" + value)
        .join("\n"),
      { mode: 0o600 },
    );
    const image = process.env.OA_APP_NODE_IMAGE;
    assert(
      image && /^node@sha256:[a-f0-9]{64}$/.test(image),
      "生产执行器必须配置固定摘要的 Node 24 沙箱镜像",
      503,
    );
    bin = process.env.OA_DOCKER_BIN || "docker";
    args = dockerArguments(r, environmentFile, image);
    r.container = "oa-app-" + r.id;
  } else {
    const node = await realpath(process.execPath),
      quote = (p: string) => JSON.stringify(p);
    const profile = `(version 1)
(deny default)
(allow process-fork sysctl-read mach-lookup ipc-posix* signal)
(allow process-exec (literal ${quote(node)}))
(allow file-read*)
(deny file-read-data (require-all (require-any (subpath "/Users") (subpath "/Volumes") (subpath "/private/var") (subpath "/private/tmp") (subpath "/opt") (subpath "/usr/local") (subpath "/Library/Keychains")) (require-not (subpath ${quote(path.dirname(path.dirname(node)))})) (require-not (subpath ${quote(pkg)})) (require-not (subpath ${quote(r.sockets)}))))
(allow file-read* (subpath ${quote(path.dirname(path.dirname(node)))}) (subpath ${quote(pkg)}) (subpath ${quote(r.sockets)}))
(allow file-write* (subpath ${quote(r.sockets)}) (literal "/dev/null"))
(allow network-outbound (remote unix-socket (literal ${quote(path.join(r.sockets, "database.sock"))})))
(allow network-outbound (remote unix-socket (literal ${quote(path.join(r.sockets, "broker.sock"))})))
(allow network-inbound (local unix-socket (literal ${quote(socket)})))
(allow network-bind (local unix-socket (literal ${quote(socket)})))`;
    const profilePath = path.join(r.directory, "sandbox.sb");
    await writeFile(profilePath, profile, { mode: 0o600 });
    bin = "/usr/bin/sandbox-exec";
    args = [
      "-f",
      profilePath,
      node,
      "--max-old-space-size=256",
      path.join(pkg, "runner.cjs"),
    ];
  }
  const { servers, connections, drain } = await startBrokers(r);
  const log = await open(path.join(r.directory, "runtime.log"), "a", 0o600);
  const child = spawn(bin, args, {
    cwd: pkg,
    env: environment,
    stdio: ["ignore", log.fd, log.fd],
    detached: true,
  });
  await log.close();
  running.set(r.id, { child, servers, drain });
  r.pid = child.pid;
  await resourceSave(r);
  child.on("exit", () => {
    for (const s of connections) s.destroy();
    for (const s of servers) s.close();
    if (running.get(r.id)?.child === child) running.delete(r.id);
  });
  child.on("error", () => {
    for (const s of connections) s.destroy();
    for (const s of servers) s.close();
    if (running.get(r.id)?.child === child) running.delete(r.id);
  });
  // One deadline for the whole start-up check, however the application responds.
  const deadline = Date.now() + 20000;
  let trusted: string | undefined;
  for (;;) {
    if (child.exitCode !== null)
      throw Error("应用启动失败；请查看应用运行日志");
    try {
      trusted ||= await captureRuntimeSocket(r);
      const response = await socketRequest(
        trusted,
        "/health",
        "GET",
        {},
        {
          timeout: Math.max(250, Math.min(5000, deadline - Date.now())),
        },
      );
      const body = JSON.parse(response.body.toString());
      assert(
        response.status === 200 &&
          body.ok &&
          body.version === r.manifest.version,
        "应用健康接口与发布版本不一致",
      );
      return;
    } catch (e: any) {
      // An oversized answer is not a start-up delay; fail at once.
      if (e.oversized || Date.now() >= deadline) throw e;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
}
export async function stopRuntime(r: AppResource) {
  const item = running.get(r.id);
  const pid = item?.child.pid || r.pid;
  let owned = !!item;
  if (pid && !owned) {
    try {
      const { stdout } = await promisify(execFile)("ps", [
        "-p",
        String(pid),
        "-o",
        "command=",
      ]);
      owned =
        stdout.includes(path.join(r.directory, "package/runner.cjs")) ||
        (!!r.container && stdout.includes(r.container));
    } catch {
      owned = false;
    }
  }
  if (r.container) {
    await promisify(execFile)(
      process.env.OA_DOCKER_BIN || "docker",
      ["rm", "--force", r.container],
      { timeout: 15000 },
    ).catch((error: any) => {
      if (!String(error.stderr).includes("No such container")) throw error;
    });
  }
  if (pid && owned) {
    try {
      process.kill(-pid, "SIGTERM");
    } catch (e: any) {
      if (e.code !== "ESRCH") throw e;
    }
  }
  if (item) {
    await Promise.race([
      new Promise<void>((resolve) => item.child.once("exit", () => resolve())),
      new Promise<void>((resolve) => setTimeout(resolve, 3000)),
    ]);
    if (item.child.exitCode === null && pid) {
      try {
        process.kill(-pid, "SIGKILL");
      } catch (e: any) {
        if (e.code !== "ESRCH") throw e;
      }
    }
    if (item.child.exitCode === null && item.child.signalCode === null)
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(Error("应用进程未退出，不能回收数据")),
          5000,
        );
        item.child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    await item.drain();
    for (const server of item.servers) server.close();
    running.delete(r.id);
  }
  delete r.pid;
  await resourceSave(r);
}

export async function stopAllRuntimes() {
  for (const id of [...running.keys()]) {
    const { resourceRead } = await import("./resources.ts");
    await stopRuntime(await resourceRead(id));
  }
}
