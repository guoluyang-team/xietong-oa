import { Router } from "express";
import { z } from "zod";
import { assert, textField } from "../../../../packages/server/core.ts";
import { artifactPath } from "../../../../packages/server/app-storage.ts";
import { one, rows, run, transaction } from "../db.ts";
import { marketAudit } from "../marketplace/catalog.ts";
import { recordOperation } from "./common.ts";
export const router = Router();
router.get("/summary", async (_req, res) => {
  const pending = await one(
    "SELECT COUNT(*) AS n FROM app_releases WHERE review='pending'",
  );
  const failed = await one(
    "SELECT COUNT(*) AS n FROM app_operations WHERE status='failed'",
  );
  res.json({
    status: pending.n || failed.n ? "attention" : "normal",
    text: pending.n
      ? `${pending.n} 个版本待审核`
      : failed.n
        ? `${failed.n} 个安装任务未完成`
        : "应用发布与安装正常",
  });
});
router.get("/", async (_req, res) => {
  res.json({
    releases: await rows(
      "SELECT r.id,r.app_id,r.version,r.manifest,r.review,r.validation,r.validation_report,r.review_note,r.extensions_approved,r.quarantined,r.created_at,p.name AS publisher,p.official,p.team_id FROM app_releases r JOIN marketplace_apps a ON a.id=r.app_id JOIN app_publishers p ON p.id=a.publisher_id ORDER BY (r.review='pending') DESC,r.created_at DESC LIMIT 300",
    ),
    publishers: await rows(
      "SELECT p.id,p.namespace,p.name,p.official,p.suspended,t.name AS team_name,t.code AS team_code FROM app_publishers p JOIN teams t ON t.id=p.team_id ORDER BY p.created_at",
    ),
    operations: await rows(
      "SELECT o.id,o.action,o.status,o.phase,o.error,o.created_at,i.app_id,t.name AS team_name FROM app_operations o JOIN app_installations i ON i.id=o.installation_id JOIN teams t ON t.id=o.team_id ORDER BY o.created_at DESC LIMIT 100",
    ),
    workers: await rows(
      "SELECT id,driver,healthy,updated_at FROM app_worker_heartbeat",
    ),
  });
});
router.get("/releases/:releaseId/download", async (req, res) => {
  const r = await one(
    "SELECT digest,app_id,version FROM app_releases WHERE id=?",
    [req.params.releaseId],
  );
  assert(r, "版本不存在", 404);
  await recordOperation(
    "marketplace",
    res.locals.user.id,
    "下载待审核发布包",
    r.app_id,
    "代码与行为审核",
    {},
  );
  res.download(artifactPath(r.digest), `${r.app_id}-${r.version}.oa-app`);
});
router.post("/releases/:releaseId/review", async (req, res) => {
  const data = z
    .object({
      decision: z.enum(["approve", "reject"]),
      reason: textField(2000),
      approve_extensions: z.boolean().default(false),
    })
    .strict()
    .parse(req.body);
  await transaction(async (db) => {
    const r = await one(
      "SELECT * FROM app_releases WHERE id=? FOR UPDATE",
      [req.params.releaseId],
      db,
    );
    assert(r && r.review === "pending", "该版本不在审核队列", 409);
    assert(
      r.validation === "passed" && !r.quarantined,
      "自动检查未通过或版本已隔离，不能发布",
      409,
    );
    await run(
      "UPDATE app_releases SET review=?,review_note=?,extensions_approved=?,reviewed_by=?,reviewed_at=NOW() WHERE id=?",
      [
        data.decision === "approve" ? "approved" : "rejected",
        data.reason,
        data.decision === "approve" && data.approve_extensions,
        res.locals.user.id,
        r.id,
      ],
      db,
    );
    await marketAudit(
      res.locals.user.id,
      null,
      data.decision === "approve" ? "批准公开应用版本" : "拒绝公开应用版本",
      { reason: data.reason, extensions_approved: data.approve_extensions },
      { app: r.app_id, release: r.id },
      db,
    );
    await recordOperation(
      "marketplace",
      res.locals.user.id,
      "审核应用版本",
      r.app_id + " " + r.version,
      data.reason,
      { decision: data.decision, extensions_approved: data.approve_extensions },
      db,
    );
  });
  res.json({ ok: true });
});
router.post("/releases/:releaseId/quarantine", async (req, res) => {
  const data = z
    .object({ quarantined: z.boolean(), reason: textField(500) })
    .strict()
    .parse(req.body);
  await transaction(async (db) => {
    const r = await one(
      "SELECT * FROM app_releases WHERE id=? FOR UPDATE",
      [req.params.releaseId],
      db,
    );
    assert(r, "版本不存在", 404);
    await run(
      "UPDATE app_releases SET quarantined=? WHERE id=?",
      [data.quarantined, r.id],
      db,
    );
    await run(
      "DELETE t FROM app_access_tokens t JOIN app_installations i ON i.id=t.installation_id WHERE i.release_id=?",
      [r.id],
      db,
    );
    await marketAudit(
      res.locals.user.id,
      null,
      data.quarantined ? "隔离应用版本" : "解除版本隔离",
      { reason: data.reason },
      { app: r.app_id, release: r.id },
      db,
    );
    await recordOperation(
      "marketplace",
      res.locals.user.id,
      data.quarantined ? "隔离应用版本" : "解除版本隔离",
      r.app_id + " " + r.version,
      data.reason,
      {},
      db,
    );
  });
  res.json({ ok: true });
});
router.patch("/publishers/:publisherId", async (req, res) => {
  const data = z
    .object({
      official: z.boolean(),
      suspended: z.boolean(),
      reason: textField(500),
    })
    .strict()
    .parse(req.body);
  const p = await one("SELECT * FROM app_publishers WHERE id=?", [
    req.params.publisherId,
  ]);
  assert(p, "发布身份不存在", 404);
  await transaction(async (db) => {
    await run(
      "UPDATE app_publishers SET official=?,suspended=? WHERE id=?",
      [data.official, data.suspended, p.id],
      db,
    );
    await marketAudit(
      res.locals.user.id,
      p.team_id,
      "调整发布身份",
      {
        official: data.official,
        suspended: data.suspended,
        reason: data.reason,
      },
      {},
      db,
    );
    await recordOperation(
      "marketplace",
      res.locals.user.id,
      "调整发布身份",
      p.name,
      data.reason,
      { official: data.official, suspended: data.suspended },
      db,
    );
  });
  res.json({ ok: true });
});
router.patch("/apps/:appId", async (req, res) => {
  const data = z
    .object({ listed: z.boolean(), reason: textField(500) })
    .strict()
    .parse(req.body);
  const app = await one("SELECT * FROM marketplace_apps WHERE id=?", [
    req.params.appId,
  ]);
  assert(app, "应用不存在", 404);
  await run("UPDATE marketplace_apps SET listed=? WHERE id=?", [
    data.listed,
    app.id,
  ]);
  await marketAudit(
    res.locals.user.id,
    null,
    data.listed ? "上架应用" : "下架应用",
    { reason: data.reason },
    { app: app.id },
  );
  await recordOperation(
    "marketplace",
    res.locals.user.id,
    data.listed ? "上架应用" : "下架应用",
    app.name,
    data.reason,
    {},
  );
  res.json({ ok: true });
});
