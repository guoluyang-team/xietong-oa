import { fileURLToPath } from "node:url";
import { createHttpApp, finishHttp } from "../../../packages/server/http.ts";
import { authenticate } from "../../../packages/server/identity.ts";
import { initStorage } from "../../../packages/server/storage.ts";
import { workspaceRouter } from "./workspace.ts";
import { templateRouter } from "./templates.ts";
import { projectRouter } from "./projects.ts";
import { taskRouter } from "./tasks.ts";
import { fileRouter } from "./files.ts";
import { collaborationRouter } from "./collaboration.ts";
import { chatRouter } from "./chat.ts";
import { one, rows } from "./db.ts";
import { privileged, projectQuery } from "./core.ts";
export const app = createHttpApp();
app.get("/health", async (_req, res) => {
  await one("SELECT 1");
  res.json({ ok: true, module: "project", api_version: 1 });
});
app.use("/api/project/v1", authenticate("project"));
app.get("/api/project/v1/references", async (_req, res) =>
  res.json(
    await rows(
      privileged(res.locals.user)
        ? projectQuery
        : projectQuery +
            " JOIN project_members m ON m.project_id=p.id WHERE m.user_id=?",
      privileged(res.locals.user) ? [] : [res.locals.user.id],
    ).then((ps) => ps.map((p) => ({ id: p.id, code: p.code, name: p.name }))),
  ),
);
app.use(
  "/api/project/v1",
  workspaceRouter,
  templateRouter,
  projectRouter,
  taskRouter,
  fileRouter,
  collaborationRouter,
  chatRouter,
);
finishHttp(app);
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await initStorage();
  app.listen(
    Number(process.env.PORT || 3003),
    process.env.HOST || "127.0.0.1",
    () => console.log("项目管理服务已启动"),
  );
}
