import { exposeTelemetry } from "../../../packages/server/telemetry.ts";
import { fileURLToPath } from "node:url";
import { createHttpApp, finishHttp } from "../../../packages/server/http.ts";
import { authenticate } from "../../../packages/server/identity.ts";
import { initStorage } from "../../../packages/server/storage.ts";
import release from "../package.json";
import { chatRouter } from "./chat.ts";
import { collaborationRouter } from "./collaboration.ts";
import { one } from "./db.ts";
import { fileRouter } from "./files.ts";
import { projectRouter } from "./projects.ts";
import { taskRouter } from "./tasks.ts";
import { templateRouter } from "./templates.ts";
import { workspaceRouter } from "./workspace.ts";
export const app = createHttpApp();
exposeTelemetry(app, "project", release.version, () => one("SELECT 1"), true);
app.get("/health", async (_req, res) => {
  await one("SELECT 1");
  res.json({
    ok: true,
    module: "project",
    version: release.version,
    api_version: 1,
  });
});
app.use("/api/project/v1/teams/:teamId", authenticate("project"));
app.use(
  "/api/project/v1/teams/:teamId",
  workspaceRouter,
  templateRouter,
  projectRouter,
  taskRouter,
  fileRouter,
  collaborationRouter,
  chatRouter,
);
finishHttp(app);
if (process.argv[1] === fileURLToPath(import.meta.url))
  void (async () => {
    await initStorage();
    app.listen(
      Number(process.env.PORT || 3003),
      process.env.HOST || "127.0.0.1",
      () => console.log("项目管理服务已启动"),
    );
  })();
