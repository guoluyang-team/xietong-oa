import { randomBytes } from "node:crypto";
import type { AppManifest } from "../../../../packages/contracts/apps.ts";
import type { ModuleManifest } from "../../../../packages/contracts/modules.ts";
import { assert, id } from "../../../../packages/server/core.ts";
import type { DB } from "../../../../packages/server/db.ts";
import { one, rows, run } from "../db.ts";
import { hash, safeFields } from "../auth.ts";
import { operationsModules } from "../../../../packages/server/operations-registry.ts";
import type { ProductCapability } from "../../../../packages/contracts/modules.ts";

export async function productCapabilityCatalog(): Promise<ProductCapability[]> {
  const entries: ProductCapability[] = operationsModules.map((m) => ({
    id: m.capability,
    module: m.id,
    scope: "system",
    runtime: "platform",
    name: m.name,
    description: m.description,
    path: `/operations/${m.id}/`,
    role_label: m.role_label,
    icon: m.icon,
    color: m.color,
  }));
  const releases = await rows(
    "SELECT DISTINCT r.app_id,r.manifest FROM app_installations i JOIN app_releases r ON r.id=i.release_id WHERE i.state='ready' AND r.quarantined=0 AND r.extensions_approved=1",
  );
  const ids = new Set<string>();
  for (const r of releases)
    for (const e of (r.manifest as AppManifest).extensions) {
      const capability = r.app_id + ":" + e.id;
      if (ids.has(capability)) continue;
      ids.add(capability);
      entries.push({
        id: capability,
        module: r.app_id,
        scope: "system",
        runtime: "extension",
        name: e.name,
        description: e.description,
        path: `/extensions/${r.app_id}/${e.id}/`,
        role_label: e.role_label,
        icon: r.manifest.icon,
        color: r.manifest.color,
      });
    }
  return entries;
}

export function appDirectory(
  manifest: AppManifest,
  installation?: any,
): ModuleManifest & {
  installation_id?: string;
  generation?: number;
  version: string;
  state: string;
} {
  return {
    contract_version: 3,
    id: manifest.id,
    name: manifest.name,
    description: manifest.description,
    path: `/apps/${manifest.id}/`,
    color: manifest.color,
    icon: manifest.icon,
    order: 0,
    service_port: 0,
    web_port: 0,
    roles: Object.fromEntries(
      Object.entries(manifest.roles).map(([k, v]) => [k, v.name]),
    ),
    role_help: Object.fromEntries(
      Object.entries(manifest.roles).map(([k, v]) => [k, v.description]),
    ),
    default_role: manifest.default_role,
    departure: manifest.departure,
    product_entries: [],
    capabilities: manifest.capabilities,
    installation_id: installation?.id,
    generation: installation?.generation,
    version: manifest.version,
    state: installation?.state || "ready",
  };
}
export async function installedCatalog(
  teamId: string,
  db?: DB,
): Promise<Record<string, ReturnType<typeof appDirectory>>> {
  const records = await rows(
    "SELECT i.id,i.generation,i.state,r.manifest FROM app_installations i JOIN app_releases r ON r.id=i.release_id WHERE i.team_id=? AND i.state IN ('ready','cleared') AND r.quarantined=0 ORDER BY i.created_at,i.id",
    [teamId],
    db,
  );
  return Object.fromEntries(
    records.map((i) => [i.manifest.id, appDirectory(i.manifest, i)]),
  );
}
export async function marketAudit(
  actorId: string | null,
  teamId: string | null,
  action: string,
  detail: unknown,
  refs: { app?: string; release?: string; installation?: string } = {},
  db?: DB,
) {
  await run(
    "INSERT INTO marketplace_audit(id,actor_id,team_id,app_id,release_id,installation_id,action,detail) VALUES(?,?,?,?,?,?,?,?)",
    [
      id(),
      actorId,
      teamId,
      refs.app || null,
      refs.release || null,
      refs.installation || null,
      action,
      JSON.stringify(detail),
    ],
    db,
  );
}
export async function releaseAccess(
  releaseId: string,
  teamId: string,
  db?: DB,
) {
  const release = await one(
    "SELECT r.*,p.team_id AS publisher_team_id,p.name AS publisher_name,p.official,p.suspended,a.listed FROM app_releases r JOIN marketplace_apps a ON a.id=r.app_id JOIN app_publishers p ON p.id=a.publisher_id WHERE r.id=? AND (p.team_id=? OR r.review='approved')",
    [releaseId, teamId],
    db,
  );
  assert(release, "此版本不存在或不可访问", 404);
  assert(
    !release.suspended &&
      !release.quarantined &&
      release.validation === "passed",
    "此版本尚未通过检查或已被隔离",
    409,
  );
  assert(
    release.listed || release.publisher_team_id === teamId,
    "此应用已下架，不能安装或更新",
    409,
  );
  assert(
    release.manifest.support_until >= new Date().toISOString().slice(0, 10),
    "此版本已停止支持，请选择其他版本",
    409,
  );
  return release;
}
export async function installationIdentity(
  installationId: string,
  userId: string,
  generation: number,
  extensionId?: string | null,
) {
  const i = await one(
    "SELECT i.*,r.manifest,r.quarantined,r.extensions_approved FROM app_installations i JOIN app_releases r ON r.id=i.release_id WHERE i.id=?",
    [installationId],
  );
  assert(
    i && i.state === "ready" && !i.quarantined,
    "应用暂不可用，请返回应用管理查看状态",
    409,
  );
  assert(i.generation === generation, "应用版本已变化，请刷新页面", 409);
  const user = await one(
    `SELECT ${safeFields} FROM users u WHERE u.id=? AND u.active=1 AND u.email_verified_at IS NOT NULL`,
    [userId],
  );
  assert(user, "账号已停用或不可用", 401);
  const team = await one("SELECT id,code,name FROM teams WHERE id=?", [
    i.team_id,
  ]);
  if (extensionId) {
    const ext = (i.manifest as AppManifest).extensions.find(
      (e) => e.id === extensionId,
    );
    assert(
      user.account_type === "operator" && ext && i.extensions_approved,
      "不能访问此产品扩展",
      403,
    );
    assert(
      await one(
        "SELECT 1 FROM platform_grants WHERE user_id=? AND capability=?",
        [userId, `${i.app_id}:${extensionId}`],
      ),
      "没有此产品扩展权限",
      403,
    );
    return {
      user: { ...user, role: ext.role, title: ext.role_label },
      users: [],
      applications: [],
      team,
      team_id: i.team_id,
      product_access: ext.id,
      module_revision: generation,
      installation_id: i.id,
      generation,
      manifest: i.manifest,
    };
  }
  assert(user.account_type === "user", "运维账号不能开展团队业务", 403);
  const member = await one(
    "SELECT m.* FROM team_memberships m WHERE m.team_id=? AND m.user_id=? AND m.status='active'",
    [i.team_id, userId],
  );
  const grant = await one(
    "SELECT role FROM team_module_grants WHERE team_id=? AND user_id=? AND module_id=? AND installation_id=?",
    [i.team_id, userId, i.app_id, i.id],
  );
  assert(
    member && grant && Object.hasOwn(i.manifest.roles, grant.role),
    "你没有此应用的访问权限",
    403,
  );
  const people = i.manifest.capabilities.includes("directory")
    ? await rows(
        "SELECT u.id,u.name,u.email,m.title,u.color,(u.active AND m.status='active' AND g.user_id IS NOT NULL) AS active,COALESCE(g.role,?) AS role FROM team_memberships m JOIN users u ON u.id=m.user_id LEFT JOIN team_module_grants g ON g.team_id=m.team_id AND g.user_id=m.user_id AND g.installation_id=? WHERE m.team_id=? AND u.account_type='user' ORDER BY u.name,u.id",
        [i.manifest.default_role, i.id, i.team_id],
      )
    : [];
  return {
    user: { ...user, role: grant.role, title: member.title },
    users: people,
    applications: i.manifest.capabilities.includes("app-directory")
      ? Object.values(await installedCatalog(i.team_id))
          .filter((m) => m.state === "ready")
          .map((m) => ({ id: m.id, name: m.name }))
      : [{ id: i.app_id, name: i.manifest.name }],
    team,
    team_id: i.team_id,
    module_revision: generation,
    installation_id: i.id,
    generation,
    manifest: i.manifest,
  };
}
export async function issueAppToken(
  installationId: string,
  userId: string,
  generation: number,
  sessionId: string,
  extension?: string,
) {
  const identity = await installationIdentity(
    installationId,
    userId,
    generation,
    extension,
  );
  const token = randomBytes(32).toString("base64url");
  await run("DELETE FROM app_access_tokens WHERE expires_at<NOW()");
  await run(
    "INSERT INTO app_access_tokens(token_hash,installation_id,user_id,generation,session_id,extension_id,expires_at) VALUES(?,?,?,?,?,?,DATE_ADD(NOW(),INTERVAL 5 MINUTE))",
    [
      hash(token),
      installationId,
      userId,
      generation,
      sessionId,
      extension || null,
    ],
  );
  return { token, identity };
}
export async function verifyAppToken(token: string, installationId: string) {
  const claim = await one(
    "SELECT t.* FROM app_access_tokens t JOIN sessions s ON s.id=t.session_id AND s.user_id=t.user_id AND s.expires_at>NOW() WHERE t.token_hash=? AND t.installation_id=? AND t.expires_at>NOW()",
    [hash(token), installationId],
  );
  assert(claim, "应用会话已失效，请返回平台重新打开", 401);
  return installationIdentity(
    installationId,
    claim.user_id,
    claim.generation,
    claim.extension_id,
  );
}
