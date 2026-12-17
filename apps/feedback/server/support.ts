import { Router } from "express";
import { z } from "zod";
import { assert, id, HttpError } from "../../../packages/server/core.ts";
import {
  authenticate,
  identity,
  identityApplications,
} from "../../../packages/server/identity.ts";
import { inTeam, validTeamId } from "../../../packages/server/team-context.ts";
import {
  feedbackActions,
  feedbackScopes,
  feedbackStates,
  feedbackTypes,
} from "../shared/policy.ts";
import { pool, run } from "./db.ts";
export const supportRouter = Router();
supportRouter.use(authenticate("feedback", "support"));
supportRouter.get("/bootstrap", (_req, res) =>
  res.json({
    user: identity(),
    users: [],
    scopes: feedbackScopes(identityApplications()),
  }),
);
export async function supportAudit(action: string, resource: string | null) {
  await run(
    "INSERT INTO support_audit(id,actor_id,action,resource_id) VALUES(?,?,?,?)",
    [id(), identity().id, action, resource],
  );
}
// This is the only cross-team business reader. SQL is fixed here and accepts validated filters only.
// It never exposes a generic unscoped query function or a team-admin override.
supportRouter.get("/feedback", async (req, res) => {
  const q = z
    .object({
      q: z.string().trim().max(160).default(""),
      status: z.string().default(""),
      type: z.string().default(""),
      scope: z.string().default(""),
      unread: z.enum(["0", "1"]).default("0"),
      view: z.enum(["all", "mine"]).default("all"),
      team: z.string().trim().max(100).default(""),
      assignment: z.enum(["", "unassigned", "assigned_to_me"]).default(""),
      creator: z.literal("").default(""),
      page: z.coerce.number().int().min(1).max(1000000).default(1),
      page_size: z.coerce.number().int().min(1).max(50).default(20),
    })
    .strict()
    .parse(req.query);
  assert(!q.status || Object.hasOwn(feedbackStates, q.status), "状态无效");
  assert(!q.type || Object.hasOwn(feedbackTypes, q.type), "类型无效");
  assert(
    !q.scope || Object.hasOwn(feedbackScopes(identityApplications()), q.scope),
    "范围无效",
  );
  const conditions = [
      "f.team_id=?",
    ],
    values: any[] = [process.env.OA_APP_TEAM_ID];
  if (q.team) {
    conditions.push("(LOCATE(?,f.team_name)>0 OR f.team_code=?)");
    values.push(q.team, q.team.toUpperCase());
  }
  if (q.assignment) {
    conditions.push(
      q.assignment === "unassigned" ? "f.handler_id IS NULL" : "f.handler_id=?",
    );
    if (q.assignment === "assigned_to_me") values.push(identity().id);
  }
  if (q.q) {
    conditions.push(
      "(LOCATE(?,f.title)>0 OR LOCATE(?,f.description)>0 OR LOCATE(?,f.code)>0 OR EXISTS(SELECT 1 FROM messages m WHERE m.team_id=f.team_id AND m.feedback_id=f.id AND LOCATE(?,m.body)>0))",
    );
    values.push(q.q, q.q, q.q, q.q);
  }
  for (const k of ["type", "scope"] as const)
    if (q[k]) {
      conditions.push(`f.${k}=?`);
      values.push(q[k]);
    }
  const unread =
    "EXISTS(SELECT 1 FROM messages m WHERE m.team_id=f.team_id AND m.feedback_id=f.id AND m.author_id<>? AND m.sequence>COALESCE(r.last_sequence,0))";
  const from =
    "FROM feedback f LEFT JOIN readers r ON r.team_id=f.team_id AND r.feedback_id=f.id AND r.user_id=?";
  if (q.unread === "1") {
    conditions.push(unread);
    values.push(identity().id);
  }
  const [countRows] = await pool.query(
    `SELECT f.status,COUNT(*) AS n ${from} WHERE ${conditions.join(" AND ")} GROUP BY f.status`,
    [identity().id, ...values],
  );
  const counts: Record<string, number> = Object.fromEntries(
    Object.keys(feedbackStates).map((k) => [k, 0]),
  );
  for (const c of countRows as any[]) counts[c.status] = Number(c.n);
  if (q.status) {
    conditions.push("f.status=?");
    values.push(q.status);
  }
  const [rows] = await pool.query(
    `SELECT (SELECT revision FROM module_lifecycle gate WHERE gate.team_id=f.team_id) AS module_revision,f.team_id,f.team_name,f.team_code,f.creator_name,f.id,f.code,f.creator_id,f.type,f.scope,f.title,f.description,f.occurred_at,f.status,f.result,f.handler_id,f.handler_name,f.handler_role,f.handled_at,f.revision,f.created_at,f.updated_at,${unread} AS unread ${from} WHERE ${conditions.join(" AND ")} ORDER BY f.updated_at DESC,f.team_id,f.id LIMIT ? OFFSET ?`,
    [
      identity().id,
      identity().id,
      ...values,
      q.page_size,
      (q.page - 1) * q.page_size,
    ],
  );
  for (const teamId of new Set((rows as any[]).map((r) => r.team_id))) {
    const revision = (rows as any[]).find(
      (r) => r.team_id === teamId,
    ).module_revision;
    try {
      await inTeam(
        {
          teamId,
          actorId: identity().id,
          module: "feedback",
          moduleRevision: revision,
        },
        () => supportAudit("查看客服队列", null),
      );
    } catch (e) {
      if (!(e instanceof HttpError) || e.status !== 403) throw e;
    }
  }
  res.setHeader("Cache-Control", "private, no-store");
  res.json({
    items: (rows as any[]).map(({ module_revision: _revision, ...f }) => ({
      ...f,
      permissions: feedbackActions(identity(), f),
    })),
    counts,
    total: q.status
      ? counts[q.status]
      : Object.values(counts).reduce((a, b) => a + b, 0),
    page: q.page,
    page_size: q.page_size,
  });
});
export const supportTeamRouter = Router({ mergeParams: true });
supportTeamRouter.use(
  authenticate("feedback", "support"),
  async (req, res, next) => {
    const teamId = req.params.teamId;
    assert(validTeamId(teamId), "团队编号无效", 400);
    const allowed =
      (req.method === "GET" && /^\/feedback\/[a-f0-9-]{36}$/.test(req.path)) ||
      (req.method === "POST" &&
        /^\/feedback\/[a-f0-9-]{36}\/(messages|read)$/.test(req.path)) ||
      (req.method === "GET" &&
        /^\/attachments\/[a-f0-9-]{36}\/content$/.test(req.path));
    assert(allowed, "产品客服仅能处理已提交反馈及其附件", 403);
    assert(
      !req.body?.attachment_ids?.length,
      "产品客服回复不使用用户暂存附件",
      403,
    );
    inTeam(
      {
        teamId,
        actorId: identity().id,
        module: "feedback",
        moduleRevision: res.locals.moduleRevision,
      },
      () => next(),
    );
  },
);
