import { Router, type Request, type Response } from "express";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { installedCatalog } from "./marketplace/catalog.ts";
import {
  teamModule,
  marketplaceModule,
  type ModuleManifest,
} from "../../../packages/contracts/modules.ts";
import {
  layoutApplications,
  reconcileGroups,
  ungroupedId,
  type ApplicationGroup,
} from "../../../packages/contracts/application-layout.ts";
import { assert, id, textField } from "../../../packages/server/core.ts";
import type { DB } from "../../../packages/server/db.ts";
import { hash, requireVerified, requireBusinessAccount } from "./auth.ts";
import { one, rows, run, transaction } from "./db.ts";

import { insertTeam } from "./team-code.ts";
import { sendTeamInvitation } from "./mail.ts";

export const teamRouter = Router();
teamRouter.use(requireVerified);
teamRouter.use(["/teams", "/invitations"], requireBusinessAccount);
export const grantSchema = z.record(z.string().max(64), z.string().max(30));
export const enabledModules = installedCatalog;
async function validateGrants(
  teamId: string,
  grants: Record<string, string>,
  db: DB,
) {
  const enabled = await enabledModules(teamId, db);
  assert(
    Object.entries(grants).every(
      ([m, role]) => enabled[m] && Object.hasOwn(enabled[m].roles, role),
    ),
    "只能分配团队当前安装版本中的岗位",
    409,
  );
}
export async function audit(
  actorId: string,
  teamId: string | null,
  action: string,
  entityId: string | null,
  detail: unknown,
  db?: DB,
) {
  await run(
    "INSERT INTO audit_log(id,actor_id,team_id,action,entity_id,detail) VALUES(?,?,?,?,?,?)",
    [id(), actorId, teamId, action, entityId, JSON.stringify(detail)],
    db,
  );
}
export async function membership(teamId: string, userId: string, db?: DB) {
  const member = await one(
    "SELECT m.*,IF(t.owner_user_id=m.user_id,'owner',m.role) AS team_role FROM team_memberships m JOIN teams t ON t.id=m.team_id JOIN users u ON u.id=m.user_id WHERE m.team_id=? AND m.user_id=? AND m.status='active' AND u.active=1 AND u.account_type='user'",
    [teamId, userId],
    db,
  );
  assert(member, "你不是此团队的有效成员", 403);
  return member;
}
export function manage(member: any) {
  assert(
    ["owner", "admin"].includes(member.team_role),
    "仅团队所有者和管理员可管理团队",
    403,
  );
}
export async function saveGrants(
  teamId: string,
  uid: string,
  grants: Record<string, string>,
  db: DB,
) {
  await validateGrants(teamId, grants, db);
  const catalog = await installedCatalog(teamId, db);
  await run(
    "DELETE FROM team_module_grants WHERE team_id=? AND user_id=?",
    [teamId, uid],
    db,
  );
  for (const [module, role] of Object.entries(grants))
    await run(
      "INSERT INTO team_module_grants(team_id,user_id,module_id,installation_id,role) VALUES(?,?,?,?,?)",
      [teamId, uid, module, catalog[module].installation_id, role],
      db,
    );
  const preference = await one(
    "SELECT application_groups FROM team_home_preferences WHERE team_id=? AND user_id=?",
    [teamId, uid],
    db,
  );
  if (preference) {
    const allowed = new Set([
      ...Object.keys(grants),
      marketplaceModule.id,
      teamModule.id,
    ]);
    const groups = (preference.application_groups as ApplicationGroup[]).map(
      (group) => ({
        ...group,
        applications: group.applications.filter((app) => allowed.has(app)),
      }),
    );
    if (
      JSON.stringify(groups) !== JSON.stringify(preference.application_groups)
    )
      await run(
        "UPDATE team_home_preferences SET application_groups=?,revision=revision+1 WHERE team_id=? AND user_id=?",
        [JSON.stringify(groups), teamId, uid],
        db,
      );
  }
}
export function revision(req: Request, team: any) {
  const value = req.headers["if-match"];
  assert(
    typeof value === "string" && /^"?\d+"?$/.test(value),
    "请刷新团队资料后重试",
    428,
  );
  assert(
    Number(value.replaceAll('"', "")) === team.revision,
    "团队资料已变化，请刷新后重试",
    409,
  );
}
export async function mutateTeam(
  req: Request,
  res: Response,
  fn: (team: any, member: any, db: DB) => Promise<any>,
  checkVersion = true,
) {
  const result = await transaction(async (db) => {
    const team = await one(
      "SELECT * FROM teams WHERE id=? FOR UPDATE",
      [req.params.teamId],
      db,
    );
    assert(team, "团队不存在", 404);
    const member = await membership(team.id, res.locals.user.id, db);
    if (checkVersion) revision(req, team);
    const result = await fn(team, member, db);
    await run("UPDATE teams SET revision=revision+1 WHERE id=?", [team.id], db);
    return { ...result, revision: team.revision + 1 };
  });
  res.json(result);
}
export async function teamBootstrap(teamId: string, userId: string, db?: DB) {
  const member = await membership(teamId, userId, db);
  const team = await one(
    "SELECT id,code,name,owner_user_id,created_by,revision,created_at FROM teams WHERE id=?",
    [teamId],
    db,
  );
  const grants = await rows(
    "SELECT module_id,role FROM team_module_grants WHERE team_id=? AND user_id=?",
    [teamId, userId],
    db,
  );
  const enabled = await enabledModules(teamId, db);
  const applications = [
    ...Object.keys(enabled).flatMap((module) => {
      const grant = grants.find((g) => g.module_id === module);
      return grant && enabled[module].state === "ready"
        ? [
            {
              ...enabled[module],
              path: `/t/${teamId}${enabled[module].path}`,
              role: grant.role,
            },
          ]
        : [];
    }),
    ...[marketplaceModule, teamModule].map((app) => ({
      ...app,
      path: `/t/${teamId}${app.path}`,
      role: member.team_role,
    })),
  ];
  const preference = await one(
    "SELECT application_groups,catalog,revision FROM team_home_preferences WHERE team_id=? AND user_id=?",
    [teamId, userId],
    db,
  );
  const catalog = Object.fromEntries(
    applications.map((app) => [
      app.id,
      "installation_id" in app ? app.installation_id : app.id,
    ]),
  );
  const saved = (preference?.application_groups || []) as ApplicationGroup[];
  const groups = reconcileGroups(
    applications,
    saved.map((group) => ({
      ...group,
      applications: group.applications.filter(
        (id) => preference.catalog[id] === catalog[id],
      ),
    })),
  );
  return {
    team: { ...team, role: member.team_role, title: member.title },
    modules: layoutApplications(applications, groups),
    home_layout: { groups, revision: preference?.revision || 0 },
    default_home_groups: reconcileGroups(applications),
  };
}
teamRouter.get("/teams", async (_req, res) => {
  res.json(
    await rows(
      "SELECT t.id,t.code,t.name,t.owner_user_id,t.created_by,t.revision,t.created_at,IF(t.owner_user_id=m.user_id,'owner',m.role) AS role,m.title FROM teams t JOIN team_memberships m ON m.team_id=t.id WHERE m.user_id=? AND m.status='active' ORDER BY t.created_at,t.id",
      [res.locals.user.id],
    ),
  );
});
teamRouter.post("/teams", async (req, res) => {
  const data = z
      .object({ name: textField(100), request_key: z.uuid() })
      .strict()
      .parse(req.body),
    teamId = id(),
    uid = res.locals.user.id;
  const result = await transaction(async (db) => {
    // Serialize retries from this creator before allocating a permanent team.
    await one("SELECT id FROM users WHERE id=? FOR UPDATE", [uid], db);
    const previous = await one(
      "SELECT id,create_hash FROM teams WHERE created_by=? AND create_key=?",
      [uid, data.request_key],
      db,
    );
    const payloadHash = hash(data.name);
    if (previous) {
      assert(
        previous.create_hash === payloadHash,
        "此创建请求已用于其他团队名称，请重新打开创建窗口",
        409,
      );
      return { id: previous.id, created: false };
    }
    await insertTeam(
      {
        id: teamId,
        name: data.name,
        ownerId: uid,
        createKey: data.request_key,
        createHash: payloadHash,
      },
      db,
    );
    await run(
      "INSERT INTO team_memberships(id,team_id,user_id) VALUES(?,?,?)",
      [id(), teamId, uid],
      db,
    );
    await audit(uid, teamId, "创建团队", teamId, { name: data.name }, db);
    return { id: teamId, created: true };
  });
  res.status(result.created ? 201 : 200).json({ id: result.id });
});
teamRouter.get("/teams/:teamId/bootstrap", async (req, res) =>
  res.json({
    user: res.locals.user,
    ...(await teamBootstrap(String(req.params.teamId), res.locals.user.id)),
  }),
);
const groupSchema = z
  .object({
    id: z.union([z.uuid(), z.literal(ungroupedId)]),
    name: textField(24),
    collapsed: z.boolean(),
    applications: z.array(z.string().min(1).max(64)).max(1000),
  })
  .strict();
teamRouter.put("/teams/:teamId/home-layout", async (req, res) => {
  const { groups } = z
    .object({ groups: z.array(groupSchema).min(1).max(51) })
    .strict()
    .parse(req.body);
  const ids = groups.flatMap((group) => group.applications);
  assert(
    new Set(groups.map((group) => group.id)).size === groups.length,
    "分组编号不能重复",
  );
  assert(
    new Set(groups.map((group) => group.name.toLocaleLowerCase())).size ===
      groups.length,
    "分组名称不能重复",
  );
  assert(
    groups.at(-1)?.id === ungroupedId && groups.at(-1)?.name === "未分组",
    "未分组必须保留在最后",
  );
  assert(
    ids.length <= 1000 && new Set(ids).size === ids.length,
    "每个应用只能出现在一个分组中",
  );
  const teamId = String(req.params.teamId),
    userId = res.locals.user.id;
  const result = await transaction(async (db) => {
    // Same lock order as team governance; preferences never change the team's revision.
    await one("SELECT id FROM teams WHERE id=? FOR UPDATE", [teamId], db);
    const current = await teamBootstrap(teamId, userId, db);
    const supplied = req.headers["if-match"];
    assert(
      typeof supplied === "string" && /^"?\d+"?$/.test(supplied),
      "请重新加载布局后保存",
      428,
    );
    assert(
      Number(supplied.replaceAll('"', "")) === current.home_layout.revision,
      "布局已在其他页面修改，请重新加载后调整",
      409,
    );
    const available = new Set(current.modules.map((app) => app.id));
    assert(
      ids.length === available.size && ids.every((id) => available.has(id)),
      "可用应用已变化，请重新加载后调整布局",
      409,
    );
    const catalog = Object.fromEntries(
      current.modules.map((app) => [
        app.id,
        "installation_id" in app ? app.installation_id : app.id,
      ]),
    );
    const nextRevision = current.home_layout.revision + 1;
    await run(
      "INSERT INTO team_home_preferences(team_id,user_id,application_groups,catalog,revision) VALUES(?,?,?,?,?) ON DUPLICATE KEY UPDATE application_groups=?,catalog=?,revision=?",
      [
        teamId,
        userId,
        JSON.stringify(groups),
        JSON.stringify(catalog),
        nextRevision,
        JSON.stringify(groups),
        JSON.stringify(catalog),
        nextRevision,
      ],
      db,
    );
    return { groups, revision: nextRevision };
  });
  res.json(result);
});
function visibleAudit(detail: any, catalog: Record<string, ModuleManifest>) {
  const result = structuredClone(detail);
  for (const value of [result, result?.before, result?.after]) {
    if (!value || typeof value !== "object") continue;
    if (Array.isArray(value.grants))
      value.grants = value.grants.filter((g: any) => catalog[g.module_id]);
    else if (value.grants)
      value.grants = Object.fromEntries(
        Object.entries(value.grants).filter(([m]) => catalog[m]),
      );
  }
  return result;
}
teamRouter.get("/teams/:teamId", async (req, res) => {
  const teamId = String(req.params.teamId),
    member = await membership(teamId, res.locals.user.id);
  const team = await one(
    "SELECT id,code,name,owner_user_id,created_by,revision,created_at FROM teams WHERE id=?",
    [teamId],
  );
  const transfers = await rows(
    "SELECT x.*,u.name AS to_name FROM team_owner_transfers x JOIN users u ON u.id=x.to_user_id WHERE x.team_id=? AND x.status='pending' AND x.expires_at>NOW() AND (x.to_user_id=? OR x.from_user_id=?)",
    [teamId, res.locals.user.id, res.locals.user.id],
  );
  const contacts = await rows(
    "SELECT u.name,u.email,IF(t.owner_user_id=m.user_id,'owner','admin') AS role FROM team_memberships m JOIN teams t ON t.id=m.team_id JOIN users u ON u.id=m.user_id WHERE m.team_id=? AND m.status='active' AND u.active=1 AND u.account_type='user' AND (t.owner_user_id=m.user_id OR m.role='admin') ORDER BY (t.owner_user_id=m.user_id) DESC,u.name,u.id",
    [teamId],
  );
  const catalog = await enabledModules(teamId);
  const ownModules = (
    await rows(
      "SELECT module_id FROM team_module_grants WHERE team_id=? AND user_id=?",
      [teamId, res.locals.user.id],
    )
  )
    .map((g) => g.module_id)
    .filter((m) => catalog[m]);
  if (!["owner", "admin"].includes(member.team_role)) {
    res.json({
      team,
      role: member.team_role,
      contacts,
      ownModules,
      transfers,
      modules: catalog,
    });
    return;
  }
  res.json({
    team,
    role: member.team_role,
    contacts,
    ownModules,
    transfers,
    modules: catalog,
    members: await rows(
      "SELECT m.*,u.name,u.email,u.color,u.active,IF(t.owner_user_id=m.user_id,'owner',m.role) AS team_role FROM team_memberships m JOIN teams t ON t.id=m.team_id JOIN users u ON u.id=m.user_id WHERE m.team_id=? AND u.account_type='user' ORDER BY m.joined_at,m.id",
      [teamId],
    ),
    grants: (
      await rows(
        "SELECT user_id,module_id,role FROM team_module_grants WHERE team_id=?",
        [teamId],
      )
    ).filter((g) => catalog[g.module_id]),
    invitations: await rows(
      "SELECT id,email,grants,invited_by,IF(status='pending' AND expires_at<=NOW(),'expired',status) AS status,expires_at,created_at,delivery_status FROM team_invitations WHERE team_id=? ORDER BY created_at DESC",
      [teamId],
    ),
    audit: (
      await rows(
        "SELECT a.id,a.action,a.entity_id,a.detail,a.created_at,u.name AS actor_name FROM audit_log a JOIN users u ON u.id=a.actor_id WHERE a.team_id=? ORDER BY a.created_at DESC,a.id DESC LIMIT 100",
        [teamId],
      )
    )
      .filter((a) => !a.detail?.module || catalog[a.detail.module])
      .map((a) => ({ ...a, detail: visibleAudit(a.detail, catalog) })),
  });
});
teamRouter.patch("/teams/:teamId", async (req, res) => {
  const data = z
    .object({ name: textField(100) })
    .strict()
    .parse(req.body);
  await mutateTeam(req, res, async (team, member, db) => {
    manage(member);
    await run("UPDATE teams SET name=? WHERE id=?", [data.name, team.id], db);
    await audit(
      res.locals.user.id,
      team.id,
      "修改团队名称",
      team.id,
      { before: team.name, after: data.name },
      db,
    );
    return { ok: true };
  });
});
teamRouter.patch("/teams/:teamId/members/:userId", async (req, res) => {
  const data = z
    .object({
      role: z.enum(["admin", "member"]),
      title: z.string().trim().max(100),
      grants: grantSchema,
    })
    .strict()
    .parse(req.body);
  await mutateTeam(req, res, async (team, actor, db) => {
    manage(actor);
    const uid = String(req.params.userId),
      target = await membership(team.id, uid, db);
    if (target.role !== data.role) {
      assert(actor.team_role === "owner", "仅所有者可任免管理员", 403);
      assert(uid !== team.owner_user_id, "所有者角色只能通过转交改变");
    }
    const before = await rows(
      "SELECT module_id,role FROM team_module_grants WHERE team_id=? AND user_id=?",
      [team.id, uid],
      db,
    );
    await run(
      "UPDATE team_memberships SET role=?,title=? WHERE team_id=? AND user_id=?",
      [data.role, data.title, team.id, uid],
      db,
    );
    await saveGrants(team.id, uid, data.grants, db);
    await audit(
      res.locals.user.id,
      team.id,
      "修改成员与应用授权",
      uid,
      {
        before: { role: target.role, title: target.title, grants: before },
        after: data,
        self: uid === res.locals.user.id,
      },
      db,
    );
    return { ok: true };
  });
});
async function remove(req: Request, res: Response, self: boolean) {
  await mutateTeam(req, res, async (team, actor, db) => {
    const uid = self ? res.locals.user.id : String(req.params.userId);
    const target = await membership(team.id, uid, db);
    assert(uid !== team.owner_user_id, "所有者须先完成所有权转交");
    if (!self) {
      manage(actor);
      assert(
        target.team_role !== "admin" || actor.team_role === "owner",
        "仅所有者可移除管理员",
        403,
      );
    }
    await run(
      "UPDATE team_memberships SET status=?,left_at=NOW() WHERE team_id=? AND user_id=?",
      [self ? "left" : "removed", team.id, uid],
      db,
    );
    await run(
      "DELETE FROM team_module_grants WHERE team_id=? AND user_id=?",
      [team.id, uid],
      db,
    );
    await run(
      "UPDATE team_owner_transfers SET status='cancelled' WHERE team_id=? AND to_user_id=? AND status='pending'",
      [team.id, uid],
      db,
    );
    await audit(
      res.locals.user.id,
      team.id,
      self ? "退出团队" : "移除成员",
      uid,
      {},
      db,
    );
    return { ok: true };
  });
}
teamRouter.delete("/teams/:teamId/members/:userId", (req, res) =>
  remove(req, res, false),
);
teamRouter.post("/teams/:teamId/leave", (req, res) => remove(req, res, true));
teamRouter.post("/teams/:teamId/invitations", async (req, res) => {
  const data = z
    .object({
      email: z.email().max(190),
      grants: grantSchema.default({}),
    })
    .strict()
    .parse(req.body);
  await mutateTeam(req, res, async (team, actor, db) => {
    manage(actor);
    await validateGrants(team.id, data.grants, db);
    const email = data.email.toLowerCase(),
      token = randomBytes(32).toString("hex"),
      iid = id();
    await run(
      "UPDATE team_invitations SET status='cancelled' WHERE team_id=? AND email=? AND status='pending'",
      [team.id, email],
      db,
    );
    await run(
      "INSERT INTO team_invitations(id,team_id,email,token_hash,grants,grant_versions,invited_by,expires_at) VALUES(?,?,?,?,?,?,?,DATE_ADD(NOW(),INTERVAL 7 DAY))",
      [
        iid,
        team.id,
        email,
        hash(token),
        JSON.stringify(data.grants),
        JSON.stringify(
          Object.fromEntries(
            Object.entries(await installedCatalog(team.id, db))
              .filter(([key]) => data.grants[key])
              .map(([key, m]) => [
                key,
                {
                  installation_id: m.installation_id,
                  generation: m.generation,
                },
              ]),
          ),
        ),
        res.locals.user.id,
      ],
      db,
    );
    await audit(
      res.locals.user.id,
      team.id,
      "邀请成员",
      iid,
      {
        email,
        grants: data.grants,
      },
      db,
    );
    return { id: iid, url: `/invite?token=${token}` };
  });
});
teamRouter.delete(
  "/teams/:teamId/invitations/:invitationId",
  async (req, res) => {
    await mutateTeam(req, res, async (team, actor, db) => {
      manage(actor);
      const result = await run(
        "UPDATE team_invitations SET status='cancelled' WHERE team_id=? AND id=? AND status='pending'",
        [team.id, req.params.invitationId],
        db,
      );
      assert(result.affectedRows, "邀请不存在或已处理", 404);
      await audit(
        res.locals.user.id,
        team.id,
        "取消邀请",
        String(req.params.invitationId),
        {},
        db,
      );
      return { ok: true };
    });
  },
);
teamRouter.post(
  "/teams/:teamId/invitations/:invitationId/send",
  async (req, res) => {
    const { token } = z
      .object({ token: z.string().regex(/^[a-f0-9]{64}$/) })
      .strict()
      .parse(req.body);
    const teamId = String(req.params.teamId),
      invitationId = String(req.params.invitationId);
    const { entry, team } = await transaction(async (db) => {
      const team = await one(
        "SELECT * FROM teams WHERE id=? FOR UPDATE",
        [teamId],
        db,
      );
      assert(team, "团队不存在", 404);
      manage(await membership(teamId, res.locals.user.id, db));
      const entry = await one(
        "SELECT *,delivery_attempt_at>DATE_SUB(NOW(),INTERVAL 60 SECOND) AS recent FROM team_invitations WHERE team_id=? AND id=? AND token_hash=? AND status='pending' AND expires_at>NOW() FOR UPDATE",
        [teamId, invitationId, hash(token)],
        db,
      );
      assert(entry, "邀请已失效，请重新生成", 409);
      const inviter = await one(
        "SELECT m.role,t.owner_user_id,u.active FROM team_memberships m JOIN teams t ON t.id=m.team_id JOIN users u ON u.id=m.user_id WHERE m.team_id=? AND m.user_id=? AND m.status='active'",
        [teamId, entry.invited_by],
        db,
      );
      assert(
        inviter?.active &&
          (inviter.role === "admin" ||
            inviter.owner_user_id === entry.invited_by),
        "邀请人已无管理权限，请重新生成邀请",
        409,
      );
      assert(!entry.recent, "请一分钟后再试；也可以复制邀请链接", 429);
      await run(
        "UPDATE team_invitations SET delivery_attempt_at=NOW() WHERE id=?",
        [invitationId],
        db,
      );
      return { entry, team };
    });
    let delivered = false;
    try {
      await sendTeamInvitation(entry.email, token, team, res.locals.user.name);
      delivered = true;
    } catch {
      /* The valid invitation remains available for copying or retrying. */
    }
    await transaction(async (db) => {
      await run(
        "UPDATE team_invitations SET delivery_status=? WHERE id=?",
        [delivered ? "sent" : "failed", invitationId],
        db,
      );
      await audit(
        res.locals.user.id,
        teamId,
        delivered ? "发送邀请邮件" : "邀请邮件发送失败",
        invitationId,
        { email: entry.email },
        db,
      );
    });
    res.status(delivered ? 200 : 502).json(
      delivered
        ? { ok: true }
        : {
            error:
              "邮件发送失败，邀请链接仍然有效。可复制链接，或一分钟后重试。",
          },
    );
  },
);
teamRouter.get("/invitations", async (_req, res) => {
  res.json(
    await rows(
      "SELECT i.id,i.team_id,t.name AS team_name,t.code AS team_code,u.name AS inviter_name,i.grants,IF(i.status='pending' AND i.expires_at<=NOW(),'expired',i.status) AS status,i.expires_at FROM team_invitations i JOIN teams t ON t.id=i.team_id JOIN users u ON u.id=i.invited_by WHERE i.email=? ORDER BY i.created_at DESC",
      [res.locals.user.email],
    ),
  );
});
async function invitation(req: Request, res: Response, db?: DB, lock = false) {
  const byId = req.params.invitationId !== undefined;
  const key = byId
    ? z.uuid().parse(req.params.invitationId)
    : hash(
        z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .parse(req.params.token),
      );
  const invite = await one(
    `SELECT *,expires_at>NOW() AS valid FROM team_invitations WHERE ${byId ? "id" : "token_hash"}=?` +
      (lock ? " FOR UPDATE" : ""),
    [key],
    db,
  );
  assert(
    invite &&
      invite.email.toLowerCase() === res.locals.user.email.toLowerCase(),
    "邀请不可访问，请使用受邀邮箱登录",
    404,
  );
  return invite;
}
teamRouter.get(
  ["/invitations/:token", "/invitations/by-id/:invitationId"],
  async (req, res) => {
    const entry = await invitation(req, res);
    const team = await one("SELECT id,code,name FROM teams WHERE id=?", [
      entry.team_id,
    ]);
    const inviter = await one("SELECT name FROM users WHERE id=?", [
      entry.invited_by,
    ]);
    const catalog = await enabledModules(entry.team_id);
    res.json({
      id: entry.id,
      team,
      inviter: inviter.name,
      modules: catalog,
      grants: Object.fromEntries(
        Object.entries(entry.grants).filter(([m]) => catalog[m]),
      ),
      status:
        entry.status === "pending" && !entry.valid ? "expired" : entry.status,
      expires_at: entry.expires_at,
    });
  },
);
for (const action of ["accept", "decline"] as const)
  teamRouter.post(
    [
      `/invitations/:token/${action}`,
      `/invitations/by-id/:invitationId/${action}`,
    ],
    async (req, res) => {
      const initial = await invitation(req, res);
      const result = await transaction(async (db) => {
        const team = await one(
          "SELECT * FROM teams WHERE id=? FOR UPDATE",
          [initial.team_id],
          db,
        );
        const entry = await invitation(req, res, db, true);
        if (
          entry.status === "accepted" &&
          entry.accepted_by === res.locals.user.id &&
          action === "accept"
        )
          return { ok: true, team_id: team.id };
        assert(
          entry.status === "pending" && entry.valid,
          "邀请已失效或已处理",
          409,
        );
        const inviter = await membership(team.id, entry.invited_by, db);
        manage(inviter);
        if (action === "decline") {
          await run(
            "UPDATE team_invitations SET status='declined' WHERE id=?",
            [entry.id],
            db,
          );
        } else {
          const grants = grantSchema.parse(
            typeof entry.grants === "string"
              ? JSON.parse(entry.grants)
              : entry.grants,
          );
          const currentApps = await installedCatalog(team.id, db);
          for (const key of Object.keys(grants)) {
            const pinned = entry.grant_versions[key];
            assert(
              pinned &&
                currentApps[key]?.installation_id === pinned.installation_id &&
                currentApps[key]?.generation === pinned.generation,
              "邀请中的应用版本已变化，请让管理员重新发出邀请",
              409,
            );
          }
          const existing = await one(
            "SELECT * FROM team_memberships WHERE team_id=? AND user_id=?",
            [team.id, res.locals.user.id],
            db,
          );
          // Joining an already active team never overwrites existing roles.
          if (!existing || existing.status !== "active") {
            await run(
              "INSERT INTO team_memberships(id,team_id,user_id) VALUES(?,?,?) ON DUPLICATE KEY UPDATE role='member',status='active',title='',joined_at=NOW(),left_at=NULL",
              [id(), team.id, res.locals.user.id],
              db,
            );
            await saveGrants(team.id, res.locals.user.id, grants, db);
          }
          await run(
            "UPDATE team_invitations SET status='accepted',accepted_by=? WHERE id=?",
            [res.locals.user.id, entry.id],
            db,
          );
        }
        await run(
          "UPDATE teams SET revision=revision+1 WHERE id=?",
          [team.id],
          db,
        );
        await audit(
          res.locals.user.id,
          team.id,
          action === "accept" ? "接受邀请" : "拒绝邀请",
          entry.id,
          {},
          db,
        );
        return { ok: true, team_id: team.id };
      });
      res.json(result);
    },
  );
teamRouter.post("/teams/:teamId/ownership", async (req, res) => {
  const data = z.object({ user_id: z.uuid() }).strict().parse(req.body);
  await mutateTeam(req, res, async (team, actor, db) => {
    assert(actor.team_role === "owner", "仅所有者可转交团队", 403);
    assert(data.user_id !== team.owner_user_id, "不能转交给自己");
    await membership(team.id, data.user_id, db);
    await run(
      "UPDATE team_owner_transfers SET status='cancelled' WHERE team_id=? AND status='pending'",
      [team.id],
      db,
    );
    const transferId = id();
    await run(
      "INSERT INTO team_owner_transfers(id,team_id,from_user_id,to_user_id,expires_at) VALUES(?,?,?,?,DATE_ADD(NOW(),INTERVAL 3 DAY))",
      [transferId, team.id, res.locals.user.id, data.user_id],
      db,
    );
    await audit(
      res.locals.user.id,
      team.id,
      "发起所有权转交",
      transferId,
      { to: data.user_id },
      db,
    );
    return { id: transferId };
  });
});
teamRouter.post(
  "/teams/:teamId/ownership/:transferId/accept",
  async (req, res) => {
    await mutateTeam(
      req,
      res,
      async (team, _actor, db) => {
        const transfer = await one(
          "SELECT *,expires_at>NOW() AS valid FROM team_owner_transfers WHERE id=? AND team_id=? FOR UPDATE",
          [req.params.transferId, team.id],
          db,
        );
        assert(
          transfer && transfer.to_user_id === res.locals.user.id,
          "转交不可访问",
          404,
        );
        if (
          transfer.status === "accepted" &&
          team.owner_user_id === res.locals.user.id
        )
          return { ok: true };
        assert(
          transfer.status === "pending" &&
            transfer.valid &&
            team.owner_user_id === transfer.from_user_id,
          "转交已失效",
          409,
        );
        await run(
          "UPDATE team_memberships SET role='admin' WHERE team_id=? AND user_id=?",
          [team.id, team.owner_user_id],
          db,
        );
        await run(
          "UPDATE teams SET owner_user_id=? WHERE id=?",
          [res.locals.user.id, team.id],
          db,
        );
        await run(
          "UPDATE team_owner_transfers SET status='accepted' WHERE id=?",
          [transfer.id],
          db,
        );
        await audit(
          res.locals.user.id,
          team.id,
          "接受所有权转交",
          transfer.id,
          { from: team.owner_user_id, to: res.locals.user.id },
          db,
        );
        return { ok: true };
      },
      false,
    );
  },
);
teamRouter.delete("/teams/:teamId/ownership/:transferId", async (req, res) => {
  await mutateTeam(req, res, async (team, actor, db) => {
    assert(actor.team_role === "owner", "仅所有者可取消转交", 403);
    const result = await run(
      "UPDATE team_owner_transfers SET status='cancelled' WHERE team_id=? AND id=? AND status='pending'",
      [team.id, req.params.transferId],
      db,
    );
    assert(result.affectedRows, "转交不存在或已处理", 404);
    await audit(
      res.locals.user.id,
      team.id,
      "取消所有权转交",
      String(req.params.transferId),
      {},
      db,
    );
    return { ok: true };
  });
});
