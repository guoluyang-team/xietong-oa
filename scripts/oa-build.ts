import { spawnSync } from "node:child_process";
const all = [
  "platform",
  "project",
  "library",
  "notices",
  "finance",
  "task-center",
];
const target = process.argv[2];
if (target && !all.includes(target)) throw new Error("未知模块");
for (const name of target ? [target] : all) {
  const result = spawnSync(
    process.execPath,
    ["node_modules/vite/bin/vite.js", "build", "--config", "vite.config.ts"],
    { stdio: "inherit", env: { ...process.env, OA_MODULE: name } },
  );
  if (result.status) process.exit(result.status);
}
