import { spawnSync } from "node:child_process";
import { mkdir, cp, rm } from "node:fs/promises";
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
if (!target) {
  await rm("dist/mobile", { recursive: true, force: true });
  await mkdir("dist/mobile", { recursive: true });
  await cp("dist/web/platform", "dist/mobile", { recursive: true });
  for (const name of all.slice(1))
    await cp("dist/web/" + name, "dist/mobile/" + name, { recursive: true });
}
