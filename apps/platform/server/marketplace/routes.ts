import { Router } from "express";
import multer from "multer";
import { createPublicKey } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { assert, id, textField } from "../../../../packages/server/core.ts";
import {
  canonical,
  sha256,
  verifyPackage,
} from "../../../../packages/server/app-package.ts";
import { hash, requireBusinessAccount, requireVerified } from "../auth.ts";
import { one, rows, run, transaction } from "../db.ts";
import { manage, membership } from "../teams.ts";
import {
  appDirectory,
  issueAppToken,
  marketAudit,
  releaseAccess,
} from "./catalog.ts";
import {
  marketRoot,
  artifactPath,
} from "../../../../packages/server/app-storage.ts";

export const marketplaceRouter = Router();
marketplaceRouter.use(requireVerified);
marketplaceRouter.use("/teams", requireBusinessAccount);
const base = "/teams/:teamId/marketplace";
marketplaceRouter.get(base, async (req, res) => {
  const teamId = String(req.params.teamId);
  const member = await membership(teamId, res.locals.user.id);
  const canManage = member.team_role !== "member";
  const releases = await rows(
    "SELECT r.id,r.app_id,r.version,r.manifest,r.review,r.validation,r.validation_report,r.review_note,r.created_at,r.quarantined,p.name AS publisher,p.official,p.team_id AS publisher_team_id,a.listed FROM app_releases r JOIN marketplace_apps a ON a.id=r.app_id JOIN app_publishers p ON p.id=a.publisher_id WHERE p.team_id=? OR (r.review='approved' AND r.validation='passed' AND r.quarantined=0 AND p.suspended=0 AND a.listed=1) ORDER BY r.created_at DESC,r.id",
    [canManage ? teamId : null],
  );
  if (!canManage) {
    res.json({
      can_manage: false,
      team: await one("SELECT id,code,name FROM teams WHERE id=?", [teamId]),
      releases: releases.map(
        ({ validation_report, review_note, ...release }) => release,
      ),
      installations: [],
      publisher: null,
      keys: [],
      operations: [],
      worker_ready: false,
    });
    return;
  }
  const installations = await rows(
    "SELECT i.id,i.app_id,i.release_id,i.state,i.generation,i.revision,i.created_at,r.manifest,p.name AS publisher,p.official FROM app_installations i JOIN app_releases r ON r.id=i.release_id JOIN marketplace_apps a ON a.id=i.app_id JOIN app_publishers p ON p.id=a.publisher_id WHERE i.team_id=? AND i.state<>'removed' ORDER BY i.created_at,i.id",
    [teamId],
  );
  const publisher = await one(
    "SELECT id,namespace,name,official,suspended FROM app_publishers WHERE team_id=?",
    [teamId],
  );
  const keys = publisher
    ? await rows(
        "SELECT id,name,fingerprint,revoked_at,created_at FROM publisher_keys WHERE publisher_id=? ORDER BY created_at",
        [publisher.id],
      )
    : [];
  res.json({
    can_manage: true,
    team: await one("SELECT id,code,name FROM teams WHERE id=?", [teamId]),
    worker_ready: !!(await one(
      "SELECT 1 FROM app_worker_heartbeat WHERE healthy=1 AND updated_at>DATE_SUB(NOW(),INTERVAL 60 SECOND)",
    )),
    releases,
    installations,
    publisher: publisher || null,
    keys,
    operations: await rows(
      "SELECT id,installation_id,action,status,phase,result,error,created_at,finished_at FROM app_operations WHERE team_id=? ORDER BY created_at DESC,id DESC LIMIT 100",
      [teamId],
    ),
  });
});
marketplaceRouter.use(base, async (req, res, next) => {
  manage(await membership(String(req.params.teamId), res.locals.user.id));
  next();
});
marketplaceRouter.get(base + "/sdk", async (_req, res) => {
  res.download(path.resolve("dist/sdk/oa-app-sdk.tgz"), "oa-app-sdk.tgz");
});
marketplaceRouter.post(base + "/publisher", async (req, res) => {
  const data = z
    .object({
      namespace: z.string().regex(/^[a-z][a-z0-9-]{1,29}$/),
      name: textField(100),
    })
    .strict()
    .parse(req.body);
  assert(
    !["platform", "system", "operations", "admin"].includes(data.namespace),
    "此命名空间保留给平台基础框架",
  );
  await transaction(async (db) => {
    await one(
      "SELECT id FROM teams WHERE id=? FOR UPDATE",
      [req.params.teamId],
      db,
    );
    manage(await membership(String(req.params.teamId), res.locals.user.id, db));
    assert(
      !(await one(
        "SELECT 1 FROM app_publishers WHERE team_id=?",
        [req.params.teamId],
        db,
      )),
      "团队已创建发布身份",
      409,
    );
    await run(
      "INSERT INTO app_publishers(id,team_id,namespace,name,created_by) VALUES(?,?,?,?,?)",
      [id(), req.params.teamId, data.namespace, data.name, res.locals.user.id],
      db,
    );
    await marketAudit(
      res.locals.user.id,
      String(req.params.teamId),
      "创建应用发布身份",
      data,
      {},
      db,
    );
  });
  res.status(201).json({ ok: true });
});
async function publisherFor(teamId: string, db?: any) {
  const p = await one(
    "SELECT * FROM app_publishers WHERE team_id=?",
    [teamId],
    db,
  );
  assert(p, "请先创建团队发布身份", 409);
  assert(!p.suspended, "发布身份已被暂停", 403);
  return p;
}
marketplaceRouter.post(base + "/keys", async (req, res) => {
  const p = await publisherFor(String(req.params.teamId));
  const data = z
    .object({ name: textField(80), public_key: z.string().max(1000) })
    .strict()
    .parse(req.body);
  let key;
  try {
    key = createPublicKey(data.public_key);
  } catch {
    assert(false, "公钥格式无效");
  }
  assert(key.asymmetricKeyType === "ed25519", "只支持 Ed25519 公钥");
  const normalized = key.export({ type: "spki", format: "pem" }).toString(),
    kid = id();
  await run(
    "INSERT INTO publisher_keys(id,publisher_id,name,public_key,fingerprint) VALUES(?,?,?,?,?)",
    [kid, p.id, data.name, normalized, sha256(normalized)],
  );
  await marketAudit(
    res.locals.user.id,
    String(req.params.teamId),
    "登记发布公钥",
    { key_id: kid, name: data.name },
  );
  res.status(201).json({ id: kid });
});
marketplaceRouter.delete(base + "/keys/:keyId", async (req, res) => {
  const p = await publisherFor(String(req.params.teamId));
  const r = await run(
    "UPDATE publisher_keys SET revoked_at=NOW() WHERE id=? AND publisher_id=? AND revoked_at IS NULL",
    [req.params.keyId, p.id],
  );
  assert(r.affectedRows, "公钥不存在或已撤销", 404);
  await marketAudit(
    res.locals.user.id,
    String(req.params.teamId),
    "撤销发布公钥",
    { key_id: req.params.keyId },
  );
  res.json({ ok: true });
});
marketplaceRouter.post(
  base + "/releases",
  multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 180 * 1024 * 1024, files: 1, fields: 0 },
  }).single("package"),
  async (req, res) => {
    assert(req.file, "请选择 .oa-app 发布包");
    let raw: any;
    try {
      raw = JSON.parse(req.file.buffer.toString("utf8"));
    } catch {
      assert(false, "发布包不是有效 JSON");
    }
    const teamId = String(req.params.teamId),
      p = await publisherFor(teamId);
    const key = await one(
      "SELECT * FROM publisher_keys WHERE id=? AND publisher_id=? AND revoked_at IS NULL",
      [String(raw.key_id || ""), p.id],
    );
    assert(key, "签名公钥未登记或已撤销", 403);
    const verified = verifyPackage(raw, key.public_key),
      m = verified.package.manifest;
    assert(
      m.id.startsWith(p.namespace + "."),
      "应用标识必须属于本团队发布命名空间",
      403,
    );
    assert(
      m.support_until >= new Date().toISOString().slice(0, 10),
      "支持截止日期不能早于今天",
    );
    await mkdir(path.join(marketRoot(), "artifacts"), {
      recursive: true,
      mode: 0o700,
    });
    const canonicalPackage = canonical(verified.package),
      file = artifactPath(verified.digest);
    try {
      await writeFile(file, canonicalPackage, { flag: "wx", mode: 0o600 });
    } catch (e: any) {
      if (e.code !== "EEXIST") throw e;
      assert(
        (await readFile(file, "utf8")) === canonicalPackage,
        "发布摘要冲突",
        409,
      );
    }
    const releaseId = id();
    await transaction(async (db) => {
      manage(await membership(teamId, res.locals.user.id, db));
      const activePublisher = await publisherFor(teamId, db);
      assert(
        activePublisher.id === p.id &&
          (await one(
            "SELECT 1 FROM publisher_keys WHERE id=? AND publisher_id=? AND revoked_at IS NULL FOR SHARE",
            [key.id, p.id],
            db,
          )),
        "发布身份或公钥已被撤销",
        403,
      );
      const owner = await one(
        "SELECT publisher_id FROM marketplace_apps WHERE id=?",
        [m.id],
        db,
      );
      assert(!owner || owner.publisher_id === p.id, "应用标识已被占用", 409);
      await run(
        "INSERT INTO marketplace_apps(id,publisher_id,name,description,category) VALUES(?,?,?,?,?) ON DUPLICATE KEY UPDATE id=id",
        [m.id, p.id, m.name, m.description, m.category],
        db,
      );
      await run(
        "INSERT INTO app_releases(id,app_id,version,manifest,digest,key_id,bytes,created_by) VALUES(?,?,?,?,?,?,?,?)",
        [
          releaseId,
          m.id,
          m.version,
          JSON.stringify(m),
          verified.digest,
          key.id,
          verified.bytes,
          res.locals.user.id,
        ],
        db,
      );
      await marketAudit(
        res.locals.user.id,
        teamId,
        "上传应用版本",
        { version: m.version, digest: verified.digest },
        { app: m.id, release: releaseId },
        db,
      );
    });
    res.status(201).json({ id: releaseId, validation: "pending" });
  },
);
marketplaceRouter.post(
  base + "/releases/:releaseId/submit",
  async (req, res) => {
    const p = await publisherFor(String(req.params.teamId));
    const r = await run(
      "UPDATE app_releases r JOIN marketplace_apps a ON a.id=r.app_id SET r.review='pending',r.review_note='',r.reviewed_by=NULL,r.reviewed_at=NULL WHERE r.id=? AND a.publisher_id=? AND r.validation='passed' AND r.quarantined=0 AND r.review IN ('private','rejected','withdrawn')",
      [req.params.releaseId, p.id],
    );
    assert(r.affectedRows, "版本未通过检查、已提交或不可访问", 409);
    await marketAudit(
      res.locals.user.id,
      String(req.params.teamId),
      "提交公开市场审核",
      {},
      { release: String(req.params.releaseId) },
    );
    res.json({ ok: true });
  },
);
marketplaceRouter.get(
  base + "/releases/:releaseId/download",
  async (req, res) => {
    const r = await releaseAccess(
      String(req.params.releaseId),
      String(req.params.teamId),
    );
    res.download(artifactPath(r.digest), `${r.app_id}-${r.version}.oa-app`);
  },
);
marketplaceRouter.post(
  base + "/releases/:releaseId/withdraw",
  async (req, res) => {
    const p = await publisherFor(String(req.params.teamId));
    const r = await run(
      "UPDATE app_releases r JOIN marketplace_apps a ON a.id=r.app_id SET r.review='withdrawn' WHERE r.id=? AND a.publisher_id=? AND r.review IN ('pending','approved')",
      [req.params.releaseId, p.id],
    );
    assert(r.affectedRows, "版本不可撤回", 409);
    await marketAudit(
      res.locals.user.id,
      String(req.params.teamId),
      "撤回公开版本",
      {},
      { release: String(req.params.releaseId) },
    );
    res.json({ ok: true });
  },
);
marketplaceRouter.get("/teams/:teamId/applications", async (req, res) => {
  manage(await membership(String(req.params.teamId), res.locals.user.id));
  const items = await rows(
    "SELECT i.*,r.manifest FROM app_installations i JOIN app_releases r ON r.id=i.release_id WHERE i.team_id=? AND i.state<>'removed'",
    [req.params.teamId],
  );
  res.json(
    items.map((i) => ({
      ...appDirectory(i.manifest, i),
      state: i.state,
      enabled: i.state === "ready",
      pending_action: !["ready", "cleared"].includes(i.state) ? i.state : null,
    })),
  );
});
marketplaceRouter.post("/teams/:teamId/apps/:appId/open", async (req, res) => {
  await membership(String(req.params.teamId), res.locals.user.id);
  const i = await one(
    "SELECT * FROM app_installations WHERE team_id=? AND app_id=? AND state<>'removed'",
    [req.params.teamId, req.params.appId],
  );
  assert(i, "此应用尚未安装", 404);
  const data = await issueAppToken(
    i.id,
    res.locals.user.id,
    i.generation,
    hash(req.cookies.oa_session),
  );
  res.json({
    installation_id: i.id,
    generation: i.generation,
    release_id: i.release_id,
    origin: i.runtime?.origin,
    token: data.token,
    expires_in: 300,
    manifest: data.identity.manifest,
    team: data.identity.team,
  });
});
