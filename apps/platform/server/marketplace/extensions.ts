import { Router } from "express";
import { assert } from "../../../../packages/server/core.ts";
import { hash, requireOperator, requireVerified } from "../auth.ts";
import { one, rows } from "../db.ts";
import { issueAppToken, productCapabilityCatalog } from "./catalog.ts";
export const appExtensionsRouter = Router();
appExtensionsRouter.use(requireVerified, requireOperator);
appExtensionsRouter.use("/:appId/:entryId", async (req, res, next) => {
  const capability = `${req.params.appId}:${req.params.entryId}`;
  assert(
    await one(
      "SELECT 1 FROM platform_grants WHERE user_id=? AND capability=?",
      [res.locals.user.id, capability],
    ),
    "没有此应用扩展权限",
    403,
  );
  const entry = (await productCapabilityCatalog()).find(
    (e) => e.id === capability,
  );
  assert(entry, "此应用扩展当前不可用", 404);
  res.locals.entry = entry;
  next();
});
appExtensionsRouter.get("/:appId/:entryId", async (req, res) => {
  const records = await rows(
    "SELECT i.id,i.team_id,i.generation,r.manifest,t.code,t.name FROM app_installations i JOIN app_releases r ON r.id=i.release_id JOIN teams t ON t.id=i.team_id WHERE i.app_id=? AND i.state='ready' AND r.extensions_approved=1 AND r.quarantined=0 ORDER BY t.name,i.id",
    [req.params.appId],
  );
  res.json({
    entry: res.locals.entry,
    installations: records
      .filter((i) =>
        i.manifest.extensions.some((e: any) => e.id === req.params.entryId),
      )
      .map((i) => ({
        id: i.id,
        team_id: i.team_id,
        team_name: i.name,
        team_code: i.code,
        version: i.manifest.version,
      })),
  });
});
appExtensionsRouter.post(
  "/:appId/:entryId/installations/:installationId/open",
  async (req, res) => {
    const i = await one(
      "SELECT * FROM app_installations WHERE id=? AND app_id=?",
      [req.params.installationId, req.params.appId],
    );
    assert(i, "安装不存在", 404);
    const data = await issueAppToken(
      i.id,
      res.locals.user.id,
      i.generation,
      hash(req.cookies.oa_session),
      String(req.params.entryId),
    );
    res.json({
      installation_id: i.id,
      generation: i.generation,
      release_id: i.release_id,
      origin: i.runtime.origin,
      token: data.token,
      expires_in: 300,
      manifest: data.identity.manifest,
      team: data.identity.team,
      extension_id: req.params.entryId,
    });
  },
);
