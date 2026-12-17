import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

import { moduleIds } from "../packages/server/module-registry.ts";
export const releaseModules = [
  "gateway",
  "platform",
  "team",
  "app-worker",
  ...moduleIds,
];
export function assertModule(name: string): void {
  if (!(releaseModules as readonly string[]).includes(name))
    throw new Error("未知应用：" + name);
}
export async function moduleRelease(name: string, root = process.cwd()) {
  assertModule(name);
  const manifest = JSON.parse(
    await readFile(
      path.join(
        root,
        name === "app-worker" ? "packages" : "apps",
        name,
        "package.json",
      ),
      "utf8",
    ),
  );
  if (
    manifest.name !== "@oa/" + name ||
    !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[\da-zA-Z]+(?:[.-][\da-zA-Z]+)*)?$/.test(
      manifest.version,
    )
  )
    throw new Error(name + " 的应用名称或版本号无效");
  return { module: name, version: manifest.version as string, api_version: 1 };
}
export async function fileHashes(
  root: string,
  relative = "",
): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const entry of (
    await readdir(path.join(root, relative), { withFileTypes: true })
  ).sort((a, b) => a.name.localeCompare(b.name))) {
    const name = path.posix.join(relative, entry.name);
    if (entry.isDirectory()) Object.assign(files, await fileHashes(root, name));
    else if (entry.isFile())
      files[name] = createHash("sha256")
        .update(await readFile(path.join(root, name)))
        .digest("hex");
    else throw new Error("发布包不能含符号链接：" + name);
  }
  return files;
}
