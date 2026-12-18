import { Router } from "express";
import { z } from "zod";
import { assert } from "../../../../packages/server/core.ts";
import { one, rows } from "../db.ts";
import { pageQuery, paged, recordOperation } from "./common.ts";
export const router = Router();
router.get("/summary", async (_req, res) => {
  const result = await one("SELECT COUNT(*) n FROM teams");
  res.json({
    status: "normal",
    text: `${result.n} 个团队 · 仅查看平台基本资料`,
  });
});
router.get("/teams", async (req, res) => {
  const { q, page } = pageQuery(req),
    { module } = z
      .object({ module: z.string().max(64).default("") })
      .parse(req.query);
  if (module)
    assert(
      await one("SELECT 1 FROM marketplace_apps WHERE id=?", [module]),
      "应用不存在",
      400,
    );
  const params: any[] = [`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`];
  if (module) params.push(module);
  const data = await paged(
    `SELECT t.id,t.code,t.name,t.created_at,u.name AS owner_name,u.email AS owner_email,u.active AS owner_active,(SELECT COUNT(*) FROM team_memberships m JOIN users member ON member.id=m.user_id AND member.account_type='user' WHERE m.team_id=t.id AND m.status='active') AS member_count FROM teams t JOIN users u ON u.id=t.owner_user_id WHERE (t.name LIKE ? OR t.code LIKE ? OR u.name LIKE ? OR u.email LIKE ?) ${module ? "AND EXISTS(SELECT 1 FROM app_installations tm WHERE tm.team_id=t.id AND tm.app_id=? AND tm.state<>'removed')" : ""} ORDER BY t.created_at DESC,t.id`,
    params,
    page,
  );
  const enabled = data.items.length
    ? await rows(
        "SELECT i.team_id,i.app_id AS module_id,i.state,r.manifest FROM app_installations i JOIN app_releases r ON r.id=i.release_id WHERE i.state<>'removed' AND i.team_id IN (?)",
        [data.items.map((t) => t.id)],
      )
    : [];
  res.json({
    ...data,
    items: data.items.map((t) => ({
      ...t,
      applications: enabled
        .filter((m) => m.team_id === t.id)
        .map((m) => ({
          id: m.module_id,
          name: m.manifest.name,
          adjusting: m.state !== "ready",
        })),
    })),
    catalog: await rows(
      "SELECT id,name FROM marketplace_apps ORDER BY name,id",
    ),
  });
});
router.get("/teams/:id", async (req, res) => {
  const team = await one(
    "SELECT t.id,t.code,t.name,t.created_at,u.name AS owner_name,u.email AS owner_email,u.active AS owner_active,(SELECT COUNT(*) FROM team_memberships m JOIN users member ON member.id=m.user_id AND member.account_type='user' WHERE m.team_id=t.id AND m.status='active') AS member_count FROM teams t JOIN users u ON u.id=t.owner_user_id WHERE t.id=?",
    [req.params.id],
  );
  assert(team, "团队不存在", 404);
  const apps = await rows(
    "SELECT i.app_id AS module_id,i.state,i.updated_at,r.manifest FROM app_installations i JOIN app_releases r ON r.id=i.release_id WHERE i.team_id=? AND i.state<>'removed'",
    [team.id],
  );
  await recordOperation(
    "teams",
    res.locals.user.id,
    "查看团队资料",
    team.code,
    "",
  );
  res.json({
    team,
    applications: apps.map((m) => ({
      name: m.manifest.name,
      adjusting: m.state !== "ready",
      updated_at: m.updated_at,
    })),
  });
});
