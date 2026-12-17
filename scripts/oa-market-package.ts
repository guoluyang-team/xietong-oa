import { randomUUID } from "node:crypto";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { modules } from "../packages/server/module-registry.ts";
import { bundleBackend, packageApplication } from "../packages/app-sdk/cli.ts";
import type { AppManifest } from "../packages/contracts/apps.ts";

/** Repository adapter only. The resulting package follows the public SDK contract without privileged flags. */
export async function packageRepositoryApp(
  name: string,
  namespace: string,
  keyId: string,
  privateKey: string,
) {
  const source = modules[name];
  if (!source) throw Error("应用源码不存在");
  const version = JSON.parse(
    await readFile(`apps/${name}/package.json`, "utf8"),
  ).version;
  const webRelease = JSON.parse(
    await readFile(`dist/web/${name}/release.json`, "utf8"),
  );
  if (webRelease.version !== version || webRelease.module !== name)
    throw Error("前端版本与源码不一致，请先独立构建此应用");
  const stage = path.resolve(".runtime/app-package-build", randomUUID());
  await rm(stage, { recursive: true, force: true });
  await mkdir(path.join(stage, "release"), { recursive: true });
  try {
    const manifest: AppManifest = {
      contract: 1,
      id: `${namespace}.${name}`,
      version,
      name: source.name,
      description: source.description,
      category: "办公协作",
      icon: source.icon,
      color: source.color,
      roles: Object.fromEntries(
        Object.entries(source.roles).map(([key, label]) => [
          key,
          {
            name: label,
            description: source.role_help[key],
            permissions: [key],
          },
        ]),
      ),
      default_role: source.default_role,
      runtime: { api_key: name, entry: "server.cjs", node: 24 },
      web: { entry: "web/index.html" },
      database: { schema: "schema.sql", migrations: [] },
      capabilities: source.capabilities,
      extensions: source.product_entries,
      departure: source.departure,
      release_notes: "应用市场发布版：团队独立安装、独立版本和独立资源。",
      support_until: "2028-12-31",
    };
    await writeFile(
      path.join(stage, "app.json"),
      JSON.stringify(manifest, null, 2) + "\n",
    );
    await cp(
      `apps/${name}/server/schema.sql`,
      path.join(stage, "release/schema.sql"),
    );
    await cp(`dist/web/${name}`, path.join(stage, "release/web"), {
      recursive: true,
    });
    await bundleBackend(
      `apps/${name}/server/index.ts`,
      path.join(stage, "release/server.cjs"),
    );
    const output = path.resolve(
      "dist/marketplace",
      keyId,
      `${manifest.id}-${manifest.version}.oa-app`,
    );
    await packageApplication(stage, privateKey, keyId, output);
    return output;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [name, namespace, keyId, keyFile] = process.argv.slice(2);
  if (!name || !namespace || !keyId || !keyFile)
    throw Error(
      "用法：tsx scripts/oa-market-package.ts <源码应用> <发布命名空间> <公钥编号> <私钥文件>",
    );
  console.log(
    await packageRepositoryApp(
      name,
      namespace,
      keyId,
      await readFile(keyFile, "utf8"),
    ),
  );
}
