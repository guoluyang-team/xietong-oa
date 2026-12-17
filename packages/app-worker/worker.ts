import { appOrigin } from "../server/app-origin.ts";
import { randomUUID } from "node:crypto";
import { readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { createDatabase } from "../server/db.ts";
import { assert } from "../server/core.ts";
import { workerRoot } from "../server/app-storage.ts";
import {
  administrativeDatabase,
  destroyResource,
  drainDatabase,
  initializeDatabase,
  inspectResource,
  prepareResource,
  resourceRead,
  resourceSave,
  type AppResource,
} from "./resources.ts";
import {
  socketRequest,
  startRuntime,
  stopRuntime,
  stopAllRuntimes,
} from "./runtime.ts";

export class AppWorker {
  readonly id = randomUUID();
  readonly db = createDatabase("platform");
  private lock: any;
  private stopping = false;
  private lastHealth = 0;
  private lastCleanup = 0;
  async acquire() {
    this.lock = await this.db.pool.getConnection();
    const [rows] = await this.lock.query("SELECT GET_LOCK(?,0) AS locked", [
      "oa-app-worker:" + process.env.OA_PLATFORM_DB_NAME,
    ]);
    assert(rows[0].locked === 1, "已有应用执行器正在运行", 409);
    this.lock.on("error", () => {
      this.stopping = true;
    });
  }
  async phase(op: any, phase: string) {
    const changed = await this.db.run(
      "UPDATE app_operations SET phase=?,lease_until=DATE_ADD(NOW(),INTERVAL 30 SECOND),updated_at=NOW() WHERE id=? AND status='running' AND lease_owner=?",
      [phase, op.id, this.id],
    );
    assert(changed.affectedRows === 1, "任务执行权已失效", 409);
    op.phase = phase;
    if (
      process.env.OA_APP_TEST_CRASH_PHASE === phase &&
      process.env.NODE_ENV === "test"
    )
      throw Object.assign(Error("injected crash"), { crash: true });
  }
  async reconcile() {
    const installs = await this.db.rows(
      "SELECT i.* FROM app_installations i JOIN app_releases r ON r.id=i.release_id WHERE i.state='ready' AND r.quarantined=0",
    );
    for (const i of installs) {
      try {
        const r = await resourceRead(i.runtime.id);
        await stopRuntime(r);
        await startRuntime(r);
      } catch {
        console.error(`应用 ${i.id} 启动失败；其他安装继续恢复`);
      }
    }
  }
  async nextOperation() {
    return this.db.transaction(async (db) => {
      const op = await this.db.one(
        "SELECT * FROM app_operations WHERE status='queued' OR (status='running' AND (lease_until<NOW() OR lease_owner<>?)) ORDER BY created_at,id LIMIT 1 FOR UPDATE",
        [this.id],
        db,
      );
      if (!op) return null;
      await this.db.run(
        "UPDATE app_operations SET status='running',lease_owner=?,lease_until=DATE_ADD(NOW(),INTERVAL 30 SECOND),attempts=attempts+1,updated_at=NOW() WHERE id=?",
        [this.id, op.id],
        db,
      );
      return op;
    });
  }
  async process(op: any) {
    const i = await this.db.one("SELECT * FROM app_installations WHERE id=?", [
      op.installation_id,
    ]);
    assert(
      i && i.generation === op.generation,
      "安装代次已变化，任务不能执行",
      409,
    );
    const release = await this.db.one(
      "SELECT r.*,k.public_key FROM app_releases r JOIN publisher_keys k ON k.id=r.key_id WHERE r.id=?",
      [op.target_release_id],
    );
    let current: AppResource | undefined;
    let candidate: AppResource | undefined;
    const renew = setInterval(() => {
      void this.db
        .run(
          "UPDATE app_operations SET lease_until=DATE_ADD(NOW(),INTERVAL 30 SECOND) WHERE id=? AND lease_owner=? AND status='running'",
          [op.id, this.id],
        )
        .catch(() => {
          this.stopping = true;
        });
    }, 5000);
    try {
      current = i.runtime ? await resourceRead(i.runtime.id) : undefined;
      if (op.action === "inspect") {
        const result = current
          ? await inspectResource(current)
          : { records: 0, files: 0, bytes: 0, empty: true };
        await this.complete(op, i, i.state, current, result);
        return;
      }
      await this.phase(op, "freezing");
      if (current) {
        await stopRuntime(current);
        await drainDatabase(current);
      }
      if (op.action === "uninstall") {
        await this.phase(op, "checking");
        const result = current
          ? await inspectResource(current)
          : { records: 0, files: 0, bytes: 0, empty: true };
        assert(
          result.empty,
          `仍有 ${result.records} 条数据、${result.files} 个文件。请先单独清空数据，再卸载。`,
          409,
        );
        await this.phase(op, "releasing");
        if (current) await destroyResource(current);
        await this.removeUnreferenced(i.id);
        await this.complete(op, i, "removed", undefined, result);
        return;
      }
      if (op.action === "clear") {
        assert(current, "应用尚未成功安装，无需清空", 409);
        const result = await inspectResource(current);
        await this.phase(op, "clearing");
        // The user's explicit clear destroys the entire dedicated DB and file space, including immutable histories.
        await destroyResource(current, true);
        current.generation = i.generation;
        current.origin = this.origin(current);
        await resourceSave(current);
        await initializeDatabase(current);
        const empty = await inspectResource(current);
        assert(empty.empty, "应用结构含初始化数据，清空未完成", 409);
        await this.removeUnreferenced(i.id, current.id);
        await this.complete(op, i, "cleared", current, {
          deleted_records: result.records,
          deleted_files: result.files,
          ...empty,
        });
        return;
      }
      if (op.action === "initialize") {
        assert(current, "安装资源不存在", 409);
        current.generation = i.generation;
        current.origin = this.origin(current);
        await resourceSave(current);
        const root = await administrativeDatabase();
        try {
          await root.query(
            `UPDATE \`${current.database}\`.module_lifecycle SET enabled=1,revision=? WHERE team_id=?`,
            [i.generation, i.team_id],
          );
        } finally {
          await root.end();
        }
        await startRuntime(current);
        await this.complete(op, i, "ready", current, { ok: true });
        return;
      }
      assert(
        release && !release.quarantined && release.validation === "passed",
        "目标版本已不可安装",
        409,
      );
      await this.phase(op, "preparing");
      candidate = await prepareResource(i, release, op.id, release.public_key);
      // Before the atomic cutover this slot is disposable. A retry always copies the still-frozen original again.
      await stopRuntime(candidate);
      await destroyResource(candidate, true);
      await this.phase(op, "migrating");
      await initializeDatabase(
        candidate,
        op.action === "update" ? current : undefined,
      );
      await this.phase(op, "starting");
      await startRuntime(candidate);
      await this.phase(op, "publishing");
      await this.complete(
        op,
        i,
        "ready",
        candidate,
        { ok: true, version: release.version },
        release,
      );
      if (current && current.id !== candidate.id)
        await destroyResource(current).catch(() =>
          console.error("旧安装资源回收待重试"),
        );
    } catch (e: any) {
      if (e.crash) throw e;
      if (candidate) {
        try {
          await stopRuntime(candidate);
          await destroyResource(candidate);
        } catch {
          console.error("失败候选安装待回收");
        }
      }
      let state =
        op.action === "install"
          ? "failed"
          : op.action === "clear"
            ? "failed"
            : op.payload.previous_state || "ready";
      if (current && state === "ready") {
        try {
          current.generation = i.generation;
          current.origin = this.origin(current);
          await resourceSave(current);
          const root = await administrativeDatabase();
          try {
            await root.query(
              `UPDATE \`${current.database}\`.module_lifecycle SET revision=? WHERE team_id=?`,
              [i.generation, i.team_id],
            );
          } finally {
            await root.end();
          }
          await startRuntime(current);
        } catch {
          state = "failed";
          e.message += "；原运行环境恢复失败，请重试任务";
        }
      }
      await this.db.transaction(async (db) => {
        await this.db.run(
          "UPDATE app_installations SET state=?,runtime=?,revision=revision+1,updated_at=NOW() WHERE id=? AND generation=?",
          [
            state,
            current ? JSON.stringify(this.publicResource(current)) : null,
            i.id,
            op.generation,
          ],
          db,
        );
        await this.db.run(
          "UPDATE app_operations SET status='failed',error=?,lease_until=NULL,finished_at=NOW(),updated_at=NOW() WHERE id=? AND lease_owner=?",
          [String(e.message).slice(0, 2000), op.id, this.id],
          db,
        );
      });
    } finally {
      clearInterval(renew);
    }
  }
  origin(r: AppResource) {
    return appOrigin(r.installation_id, r.generation);
  }
  publicResource(r: AppResource) {
    return {
      id: r.id,
      database: r.database,
      origin: r.origin,
      generation: r.generation,
    };
  }
  async complete(
    op: any,
    i: any,
    state: string,
    r: AppResource | undefined,
    result: any,
    release?: any,
  ) {
    await this.db.transaction(async (db) => {
      const locked = await this.db.one(
        "SELECT generation FROM app_installations WHERE id=? FOR UPDATE",
        [i.id],
        db,
      );
      assert(locked.generation === op.generation, "执行结果已过期", 409);
      if (release) {
        const currentRelease = await this.db.one(
          "SELECT quarantined,validation FROM app_releases WHERE id=? FOR SHARE",
          [release.id],
          db,
        );
        assert(
          currentRelease &&
            !currentRelease.quarantined &&
            currentRelease.validation === "passed",
          "目标版本已被隔离，不能完成安装",
          409,
        );
      }
      const lease = await this.db.one(
        "SELECT status,lease_owner FROM app_operations WHERE id=? FOR UPDATE",
        [op.id],
        db,
      );
      assert(
        lease.status === "running" && lease.lease_owner === this.id,
        "任务租约已失效",
        409,
      );
      await this.db.run(
        "UPDATE app_installations SET state=?,release_id=?,runtime=?,revision=revision+1,updated_at=NOW() WHERE id=?",
        [
          state,
          release?.id || i.release_id,
          r ? JSON.stringify(this.publicResource(r)) : null,
          i.id,
        ],
        db,
      );
      if (op.action === "install") {
        const member = await this.db.one(
          "SELECT 1 FROM team_memberships m JOIN users u ON u.id=m.user_id WHERE m.team_id=? AND m.user_id=? AND m.status='active' AND u.active=1",
          [i.team_id, i.created_by],
          db,
        );
        if (member)
          await this.db.run(
            "INSERT INTO team_module_grants(team_id,user_id,module_id,installation_id,role) VALUES(?,?,?,?,?)",
            [i.team_id, i.created_by, i.app_id, i.id, i.initial_role],
            db,
          );
      }
      if (op.action === "update") {
        const grants = await this.db.rows(
          "SELECT user_id,role FROM team_module_grants WHERE installation_id=?",
          [i.id],
          db,
        );
        for (const grant of grants) {
          const role =
            op.payload.role_mapping?.[grant.role] === undefined
              ? grant.role
              : op.payload.role_mapping[grant.role];
          if (role === null)
            await this.db.run(
              "DELETE FROM team_module_grants WHERE installation_id=? AND user_id=?",
              [i.id, grant.user_id],
              db,
            );
          else
            await this.db.run(
              "UPDATE team_module_grants SET role=? WHERE installation_id=? AND user_id=?",
              [role, i.id, grant.user_id],
              db,
            );
        }
      }
      if (op.action === "uninstall")
        await this.db.run(
          "DELETE FROM team_module_grants WHERE installation_id=?",
          [i.id],
          db,
        );
      if (["uninstall", "update"].includes(op.action)) {
        const invitations = await this.db.rows(
          "SELECT id,grants,grant_versions FROM team_invitations WHERE team_id=? AND status='pending'",
          [i.team_id],
          db,
        );
        for (const invite of invitations) {
          delete invite.grants[i.app_id];
          delete invite.grant_versions[i.app_id];
          await this.db.run(
            "UPDATE team_invitations SET grants=?,grant_versions=? WHERE id=?",
            [
              JSON.stringify(invite.grants),
              JSON.stringify(invite.grant_versions),
              invite.id,
            ],
            db,
          );
        }
      }
      await this.db.run(
        "UPDATE app_operations SET status='succeeded',phase='completed',result=?,error=NULL,lease_until=NULL,finished_at=NOW(),updated_at=NOW() WHERE id=?",
        [JSON.stringify(result), op.id],
        db,
      );
      await this.db.run(
        "UPDATE teams SET revision=revision+1 WHERE id=?",
        [i.team_id],
        db,
      );
      await this.db.run(
        "INSERT INTO marketplace_audit(id,actor_id,team_id,app_id,installation_id,action,detail) VALUES(?,?,?,?,?,?,?)",
        [
          randomUUID(),
          op.requested_by,
          i.team_id,
          i.app_id,
          i.id,
          "应用操作完成",
          JSON.stringify({ action: op.action, ...result }),
        ],
        db,
      );
    });
  }
  async validateRelease() {
    const release = await this.db.one(
      "SELECT r.*,k.public_key FROM app_releases r JOIN publisher_keys k ON k.id=r.key_id WHERE r.validation IN ('pending','running') ORDER BY r.created_at LIMIT 1",
    );
    if (!release) return false;
    await this.db.run(
      "UPDATE app_releases SET validation='running' WHERE id=?",
      [release.id],
    );
    let resource: AppResource | undefined;
    try {
      resource = await prepareResource(
        { id: release.id, team_id: release.id, generation: 1 },
        release,
        release.id,
        release.public_key,
      );
      await stopRuntime(resource);
      await destroyResource(resource, true);
      await initializeDatabase(resource);
      await startRuntime(resource);
      const report = {
        checks: [
          "签名和不可变摘要",
          "独立数据库结构初始化",
          "沙箱启动和版本健康检查",
        ],
        checked_at: new Date().toISOString(),
      };
      await this.db.run(
        "UPDATE app_releases SET validation='passed',validation_report=? WHERE id=?",
        [JSON.stringify(report), release.id],
      );
    } catch (e: any) {
      await this.db.run(
        "UPDATE app_releases SET validation='failed',validation_report=? WHERE id=?",
        [
          JSON.stringify({ error: String(e.message).slice(0, 2000) }),
          release.id,
        ],
      );
    } finally {
      if (resource) {
        await stopRuntime(resource);
        await destroyResource(resource);
      }
    }
    return true;
  }
  async removeUnreferenced(installationId: string, keep?: string) {
    const directory = path.join(workerRoot(), "resources");
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === keep) continue;
      const r = JSON.parse(
        await readFile(
          path.join(directory, entry.name, "resource.json"),
          "utf8",
        ),
      ) as AppResource;
      if (r.installation_id === installationId) {
        await stopRuntime(r);
        await destroyResource(r);
      }
    }
  }
  async tick() {
    assert(!this.stopping, "执行器已停止");
    await this.db.run(
      "INSERT INTO app_worker_heartbeat(id,updated_at,driver,healthy) VALUES('primary',NOW(),?,1) ON DUPLICATE KEY UPDATE updated_at=NOW(),driver=VALUES(driver),healthy=1",
      [
        process.env.OA_APP_RUNTIME_DRIVER ||
          (process.platform === "darwin" ? "seatbelt" : "docker"),
      ],
    );
    if (Date.now() - this.lastHealth > 15000) {
      await this.checkRuntimes();
      this.lastHealth = Date.now();
    }
    if (Date.now() - this.lastCleanup > 60000) {
      await this.collectUnused();
      this.lastCleanup = Date.now();
    }
    const op = await this.nextOperation();
    if (op) {
      await this.process(op);
      return true;
    }
    return this.validateRelease();
  }
  async collectUnused() {
    const live = new Set<string>();
    for (const i of await this.db.rows(
      "SELECT runtime FROM app_installations WHERE runtime IS NOT NULL AND state<>'removed'",
    ))
      live.add(i.runtime.id);
    for (const op of await this.db.rows(
      "SELECT id FROM app_operations WHERE status IN ('queued','running')",
    ))
      live.add(op.id);
    const directory = path.join(workerRoot(), "resources");
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (e: any) {
      if (e.code === "ENOENT") return;
      throw e;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || live.has(entry.name)) continue;
      const r = await resourceRead(entry.name);
      await stopRuntime(r);
      await destroyResource(r);
      await rm(r.directory, { recursive: true, force: true });
    }
  }
  async checkRuntimes() {
    const installations = await this.db.rows(
      "SELECT i.*,r.quarantined FROM app_installations i JOIN app_releases r ON r.id=i.release_id WHERE i.state='ready'",
    );
    for (const i of installations) {
      let healthy = true,
        metrics: any = {},
        detail = "运行环境与专属数据库响应正常";
      try {
        const r = await resourceRead(i.runtime.id);
        if (i.quarantined) {
          await stopRuntime(r);
          continue;
        }
        await startRuntime(r);
        const result = await socketRequest(
          path.join(r.sockets, "runtime.sock"),
          "/health",
        );
        assert(
          result.status === 200 && JSON.parse(result.body.toString()).ok,
          "应用健康检查失败",
        );
        const telemetry = await socketRequest(
          path.join(r.sockets, "runtime.sock"),
          "/internal/telemetry",
          "GET",
          { "X-OA-Monitor-Key": r.runtime_key },
        );
        if (telemetry.status === 200) {
          const data = JSON.parse(telemetry.body.toString());
          metrics = data.metrics || {};
          metrics.version = data.version;
        }
      } catch {
        healthy = false;
        detail = "应用运行检查失败，请查看安装任务与运行日志";
      }
      await this.db.run(
        "INSERT INTO app_runtime_health(installation_id,generation,healthy,detail,metrics,checked_at) VALUES(?,?,?,?,?,UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE generation=VALUES(generation),healthy=VALUES(healthy),detail=VALUES(detail),metrics=VALUES(metrics),checked_at=VALUES(checked_at)",
        [i.id, i.generation, healthy, detail, JSON.stringify(metrics)],
      );
    }
  }
  async close() {
    if (this.stopping) return;
    this.stopping = true;
    await stopAllRuntimes();
    if (this.lock) {
      await this.lock.query("DO RELEASE_LOCK(?)", [
        "oa-app-worker:" + process.env.OA_PLATFORM_DB_NAME,
      ]);
      this.lock.release();
    }
    await this.db.pool.end();
  }
}
