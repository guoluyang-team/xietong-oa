import { appRuntime } from "../../../packages/web/app-runtime";
import manifest from "../../../packages/contracts/manifests/feedback.json";
import { configureApiScope } from "../../../packages/web/api";
export const supportEntry = manifest.product_entries.find(
  (e) => e.id === "support",
)!;
export const supportPath = `/extensions/${appRuntime()?.app_id || manifest.id}/${supportEntry.id}/`;
export const supportMode = appRuntime()?.extension_id === supportEntry.id;
export const supportTeamId = supportMode ? appRuntime()!.team_id : "";
if (supportMode)
  configureApiScope(
    manifest.id,
    (path) =>
      "/support" +
      (path === "/bootstrap" || path.startsWith("/feedback?")
        ? ""
        : `/teams/${supportTeamId || "missing"}`),
  );

if (supportMode) document.title = supportEntry.name + " · 协同办公系统";
