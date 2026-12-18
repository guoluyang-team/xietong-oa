import { appExtensionsRouter } from "./marketplace/extensions.ts";
import { exposeTelemetry } from "../../../packages/server/telemetry.ts";
import { fileURLToPath } from "node:url";
import { productCapabilityCatalog } from "./marketplace/catalog.ts";
import { marketplaceRouter } from "./marketplace/routes.ts";
import { appLifecycleRouter } from "./marketplace/lifecycle.ts";
import { appRuntimeRouter } from "./marketplace/internal.ts";
import { createHttpApp, finishHttp } from "../../../packages/server/http.ts";
import release from "../package.json";
import { authRouter, authenticate } from "./auth.ts";
import { one, rows } from "./db.ts";
import { teamRouter } from "./teams.ts";
import { operationsRouter, startOperations } from "./operations/index.ts";
export const app = createHttpApp();
exposeTelemetry(app, "platform", release.version, () => one("SELECT 1"));
const prefix = "/api/platform/v1";
app.get("/health", async (_req, res) => {
  await one("SELECT 1");
  res.json({
    ok: true,
    module: "platform",
    version: release.version,
    api_version: 1,
  });
});
app.use("/internal/app-runtime", appRuntimeRouter);
app.use(prefix + "/auth", authRouter);
app.use(prefix, authenticate, (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
app.get(prefix + "/bootstrap", async (_req, res) => {
  const productCapabilities = await productCapabilityCatalog();
  const operator = res.locals.user.account_type === "operator";
  const capabilities = operator
    ? (
        await rows("SELECT capability FROM platform_grants WHERE user_id=?", [
          res.locals.user.id,
        ])
      )
        .map((g) => g.capability)
        .filter((id) => productCapabilities.some((c) => c.id === id))
    : [];
  res.json({
    user: res.locals.user,
    capabilities,
    pending_invitations:
      !operator && res.locals.user.email_verified_at
        ? Number(
            (
              await one(
                "SELECT COUNT(*) AS n FROM team_invitations WHERE email=? AND status='pending' AND expires_at>NOW()",
                [res.locals.user.email],
              )
            ).n,
          )
        : 0,
    product_entries: productCapabilities.filter((c) =>
      capabilities.includes(c.id),
    ),
    modules: [],
    teams:
      !operator && res.locals.user.email_verified_at
        ? await rows(
            "SELECT t.id,t.code,t.name,IF(t.owner_user_id=m.user_id,'owner',m.role) AS role FROM teams t JOIN team_memberships m ON m.team_id=t.id WHERE m.user_id=? AND m.status='active' ORDER BY t.created_at,t.id",
            [res.locals.user.id],
          )
        : [],
  });
});
app.use(prefix, teamRouter);
app.use(prefix, marketplaceRouter);
app.use(prefix + "/app-extensions", appExtensionsRouter);
app.use(prefix, appLifecycleRouter);
app.use(prefix + "/operations", operationsRouter);
finishHttp(app);
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await startOperations();
  app.listen(
    Number(process.env.PORT || 3002),
    process.env.HOST || "127.0.0.1",
    () => console.log("平台账号与团队服务已启动"),
  );
}
