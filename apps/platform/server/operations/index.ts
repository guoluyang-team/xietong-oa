import { Router, type ErrorRequestHandler } from "express";
import { operationsModules } from "../../../../packages/server/operations-registry.ts";
import { assert } from "../../../../packages/server/core.ts";
import { requireOperator, requireVerified } from "../auth.ts";
import { one } from "../db.ts";
import { auditRouter, recordOperation } from "./common.ts";

export const operationsRouter = Router();
operationsRouter.use(requireVerified, requireOperator);
for (const manifest of operationsModules) {
  const implementation = await import(`./${manifest.id}.ts`);
  const router = Router();
  router.use(async (_req, res, next) => {
    assert(
      await one(
        "SELECT 1 FROM platform_grants WHERE user_id=? AND capability=?",
        [res.locals.user.id, manifest.capability],
      ),
      "没有此运维应用的访问权限",
      403,
    );
    next();
  });
  router.use(auditRouter(manifest.id));
  router.use(implementation.router);
  const failed: ErrorRequestHandler = async (error, req, res, next) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      try {
        await recordOperation(
          manifest.id,
          res.locals.user.id,
          "失败请求：" + req.method,
          res.locals.operations_target || manifest.name,
          typeof req.body?.reason === "string"
            ? req.body.reason.slice(0, 500)
            : "",
          {},
          undefined,
          "failed",
        );
      } catch {
        console.error("运维失败请求未能写入审计");
      }
    }
    next(error);
  };
  router.use(failed);
  operationsRouter.use("/" + manifest.id, router);
}
export async function startOperations() {
  for (const manifest of operationsModules) {
    const implementation = await import(`./${manifest.id}.ts`);
    implementation.start?.();
  }
}
