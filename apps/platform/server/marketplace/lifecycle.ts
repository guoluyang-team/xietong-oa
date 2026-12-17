import { Router } from "express";
import { z } from "zod";
import { assert, id } from "../../../../packages/server/core.ts";
import { canonical, sha256 } from "../../../../packages/server/app-package.ts";
import type {
  AppManifest,
  AppOperation,
} from "../../../../packages/contracts/apps.ts";
import { requireBusinessAccount, requireVerified } from "../auth.ts";
import { one, run, transaction } from "../db.ts";
import { manage, membership } from "../teams.ts";
import { marketAudit, releaseAccess } from "./catalog.ts";

export const appLifecycleRouter = Router();
appLifecycleRouter.use(requireVerified);
appLifecycleRouter.use("/teams", requireBusinessAccount);
const dataSchema = z
  .object({
    request_key: z.uuid(),
    release_id: z.uuid().optional(),
    initial_role: z.string().max(30).optional(),
    confirmation: z.string().max(160).optional(),
    acknowledge_changes: z.boolean().optional(),
    role_mapping: z
      .record(z.string().max(30), z.string().max(30).nullable())
      .optional(),
  })
  .strict();
const stateFor: Record<AppOperation, string> = {
  install: "installing",
  update: "updating",
  inspect: "ready",
  clear: "clearing",
  uninstall: "uninstalling",
  initialize: "installing",
};
export function laterVersion(next: string, current: string) {
  const a = next.split(".").map(Number),
    b = current.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}
appLifecycleRouter.post(
  "/teams/:teamId/marketplace/install",
  async (req, res) => {
    const data = dataSchema.parse(req.body),
      teamId = z.uuid().parse(req.params.teamId),
      actor = res.locals.user.id;
    assert(data.release_id && data.initial_role, "请选择版本与初始岗位");
    const requestHash = sha256(canonical({ action: "install", ...data }));
    const result = await transaction(async (db) => {
      const team = await one(
        "SELECT * FROM teams WHERE id=? FOR UPDATE",
        [teamId],
        db,
      );
      assert(team, "团队不存在", 404);
      manage(await membership(teamId, actor, db));
      const previous = await one(
        "SELECT id,request_hash,installation_id FROM app_operations WHERE team_id=? AND request_key=?",
        [teamId, data.request_key],
        db,
      );
      if (previous) {
        assert(
          previous.request_hash === requestHash,
          "请求编号已用于其他操作",
          409,
        );
        return { id: previous.id, installation_id: previous.installation_id };
      }
      const release = await releaseAccess(data.release_id!, teamId, db),
        m: AppManifest = release.manifest;
      assert(Object.hasOwn(m.roles, data.initial_role!), "初始岗位不存在");
      assert(data.acknowledge_changes === true, "请确认应用功能和所需能力");
      assert(
        !(await one(
          "SELECT id FROM app_installations WHERE team_id=? AND app_id=? AND state<>'removed'",
          [teamId, m.id],
          db,
        )),
        "此应用已安装或正在安装",
        409,
      );
      const count = await one(
        "SELECT COUNT(*) AS n FROM app_installations WHERE team_id=? AND state<>'removed'",
        [teamId],
        db,
      );
      assert(count.n < 30, "团队最多安装 30 个应用", 409);
      const installation = id(),
        operation = id();
      await run(
        "INSERT INTO app_installations(id,team_id,app_id,release_id,state,initial_role,created_by) VALUES(?,?,?,?,'installing',?,?)",
        [installation, teamId, m.id, release.id, data.initial_role, actor],
        db,
      );
      await run(
        "INSERT INTO app_operations(id,installation_id,team_id,action,request_key,request_hash,requested_by,target_release_id,generation,payload) VALUES(?,?,?,'install',?,?,?,?,1,?)",
        [
          operation,
          installation,
          teamId,
          data.request_key,
          requestHash,
          actor,
          release.id,
          JSON.stringify(data),
        ],
        db,
      );
      await marketAudit(
        actor,
        teamId,
        "申请安装应用",
        { version: m.version },
        { app: m.id, release: release.id, installation },
        db,
      );
      await run(
        "UPDATE teams SET revision=revision+1 WHERE id=?",
        [teamId],
        db,
      );
      return { id: operation, installation_id: installation };
    });
    res.status(202).json(result);
  },
);
appLifecycleRouter.post(
  "/teams/:teamId/installations/:installationId/:action",
  async (req, res) => {
    const action = z
        .enum(["update", "inspect", "clear", "uninstall", "initialize"])
        .parse(req.params.action),
      data = dataSchema.parse(req.body),
      teamId = z.uuid().parse(req.params.teamId),
      actor = res.locals.user.id;
    const requestHash = sha256(
      canonical({ action, installation: req.params.installationId, ...data }),
    );
    const result = await transaction(async (db) => {
      const team = await one(
        "SELECT * FROM teams WHERE id=? FOR UPDATE",
        [teamId],
        db,
      );
      assert(team, "团队不存在", 404);
      manage(await membership(teamId, actor, db));
      const previous = await one(
        "SELECT id,request_hash FROM app_operations WHERE team_id=? AND request_key=?",
        [teamId, data.request_key],
        db,
      );
      if (previous) {
        assert(
          previous.request_hash === requestHash,
          "请求编号已用于其他操作",
          409,
        );
        return { id: previous.id };
      }
      const i = await one(
        "SELECT i.*,r.manifest FROM app_installations i JOIN app_releases r ON r.id=i.release_id WHERE i.id=? AND i.team_id=? AND i.state<>'removed' FOR UPDATE",
        [req.params.installationId, teamId],
        db,
      );
      assert(i, "此安装不存在", 404);
      assert(
        req.headers["if-match"] !== undefined,
        "请刷新安装信息后重试",
        428,
      );
      assert(
        String(i.revision) ===
          String(req.headers["if-match"]).replaceAll('"', ""),
        "安装状态已变化，请刷新后重试",
        409,
      );
      assert(
        !(await one(
          "SELECT 1 FROM app_operations WHERE installation_id=? AND status IN ('queued','running')",
          [i.id],
          db,
        )),
        "此应用正在执行其他操作",
        409,
      );
      assert(
        ["ready", "cleared"].includes(i.state) ||
          (i.state === "failed" && action === "uninstall"),
        "当前状态不能执行此操作，请先重试未完成操作",
        409,
      );
      let releaseId = i.release_id;
      if (action === "update") {
        assert(
          i.state === "ready" && data.release_id,
          "请选择要更新的版本",
          409,
        );
        const target = await releaseAccess(data.release_id!, teamId, db);
        assert(target.app_id === i.app_id, "目标版本不属于此应用");
        assert(
          laterVersion(target.version, i.manifest.version),
          "只能更新到更高版本；不能用旧快照覆盖新的业务数据",
          409,
        );
        assert(
          target.manifest.database.migrations.some(
            (m: any) => m.from === i.manifest.version,
          ),
          "此版本没有提供从当前版本升级的数据迁移",
          409,
        );
        assert(data.acknowledge_changes === true, "请确认版本、岗位和能力变化");
        for (const oldRole of Object.keys(i.manifest.roles)) {
          const mapped =
            data.role_mapping?.[oldRole] === undefined
              ? oldRole
              : data.role_mapping[oldRole];
          assert(
            mapped === null || Object.hasOwn(target.manifest.roles, mapped),
            "请为已删除的岗位选择新岗位或撤销授权",
          );
        }
        releaseId = target.id;
      }
      if (action === "clear")
        assert(
          data.confirmation === team.code + "/" + i.manifest.name,
          "请输入团队编号和应用名称以确认清空",
        );
      if (action === "initialize")
        assert(i.state === "cleared", "只有已清空的应用可重新初始化", 409);
      const generation = i.generation + (action === "inspect" ? 0 : 1),
        operation = id();
      await run(
        "INSERT INTO app_operations(id,installation_id,team_id,action,request_key,request_hash,requested_by,target_release_id,generation,payload) VALUES(?,?,?,?,?,?,?,?,?,?)",
        [
          operation,
          i.id,
          teamId,
          action,
          data.request_key,
          requestHash,
          actor,
          releaseId,
          generation,
          JSON.stringify({
            ...data,
            previous_state: i.state,
            previous_generation: i.generation,
          }),
        ],
        db,
      );
      if (action !== "inspect") {
        await run(
          "UPDATE app_installations SET state=?,generation=?,revision=revision+1,updated_at=NOW() WHERE id=?",
          [stateFor[action], generation, i.id],
          db,
        );
        await run(
          "DELETE FROM app_access_tokens WHERE installation_id=?",
          [i.id],
          db,
        );
      }
      await marketAudit(
        actor,
        teamId,
        "申请应用操作",
        { action },
        { app: i.app_id, release: releaseId, installation: i.id },
        db,
      );
      await run(
        "UPDATE teams SET revision=revision+1 WHERE id=?",
        [teamId],
        db,
      );
      return { id: operation };
    });
    res.status(202).json(result);
  },
);
appLifecycleRouter.post(
  "/teams/:teamId/app-operations/:operationId/retry",
  async (req, res) => {
    const teamId = String(req.params.teamId);
    await transaction(async (db) => {
      await one("SELECT id FROM teams WHERE id=? FOR UPDATE", [teamId], db);
      manage(await membership(teamId, res.locals.user.id, db));
      const op = await one(
        "SELECT o.*,i.state FROM app_operations o JOIN app_installations i ON i.id=o.installation_id WHERE o.id=? AND o.team_id=? FOR UPDATE",
        [req.params.operationId, teamId],
        db,
      );
      assert(
        op && op.status === "failed" && op.state !== "removed",
        "此任务不可重试",
        409,
      );
      const current = await one(
        "SELECT generation FROM app_installations WHERE id=?",
        [op.installation_id],
        db,
      );
      assert(
        current.generation === op.generation,
        "安装已执行后续操作，不能重试旧任务",
        409,
      );
      await run(
        "UPDATE app_operations SET status='queued',error=NULL,lease_owner=NULL,lease_until=NULL,finished_at=NULL WHERE id=?",
        [op.id],
        db,
      );
      if (op.action !== "inspect")
        await run(
          "UPDATE app_installations SET state=?,revision=revision+1 WHERE id=?",
          [stateFor[op.action as AppOperation], op.installation_id],
          db,
        );
      await marketAudit(
        res.locals.user.id,
        teamId,
        "重试应用操作",
        { operation: op.id },
        { installation: op.installation_id },
        db,
      );
    });
    res.status(202).json({ id: req.params.operationId });
  },
);
