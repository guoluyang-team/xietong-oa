import { randomUUID } from "node:crypto";
import { cp, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildModule } from "./oa-build.ts";
import { fileHashes } from "./oa-release-lib.ts";

const name = process.argv[2] || process.env.OA_MODULE;
if (!name || !["platform", "gateway", "team", "app-worker"].includes(name))
  throw new Error(
    "用法：npm run release:core -- <platform|gateway|team|app-worker>；业务应用使用 app:package 签名发布",
  );
const release = await buildModule(name);
const output = path.resolve("dist/releases", name);
const stage = output + "." + randomUUID();
await mkdir(stage, { recursive: true });
try {
  await cp(
    `${name === "app-worker" ? "packages" : "apps"}/${name}`,
    path.join(stage, name === "app-worker" ? "packages" : "apps", name),
    {
      recursive: true,
      filter: (source) => !source.split(path.sep).includes("web"),
    },
  );
  if (name !== "team") {
    for (const dir of [
      "packages/server",
      "packages/contracts",
      "packages/web",
      "shared",
    ])
      await cp(dir, path.join(stage, dir), {
        recursive: true,
        filter: (source) =>
          path.resolve(source) !==
            path.resolve("packages/server/module-registry.ts") &&
          !path
            .resolve(source)
            .startsWith(path.resolve("packages/contracts/manifests")),
      });
    await mkdir(path.join(stage, "scripts"));
    for (const script of [
      "oa-start.ts",
      "oa-database.ts",
      ...(name === "platform" ? ["oa-operator.ts"] : []),
      ...(name === "app-worker" ? ["oa-app-worker.ts"] : []),
    ])
      await cp("scripts/" + script, path.join(stage, "scripts", script));
  }
  if (!["gateway", "app-worker"].includes(name))
    await cp(`dist/web/${name}`, path.join(stage, "dist/web", name), {
      recursive: true,
    });
  if (name === "platform")
    await cp("dist/sdk", path.join(stage, "dist/sdk"), { recursive: true });
  const pkg = JSON.parse(await readFile("package.json", "utf8"));
  pkg.name = "@oa/" + name + (name === "team" ? "-web" : "-service");
  pkg.version = release.version;
  pkg.scripts =
    name === "team"
      ? {}
      : {
          start: `node --import tsx scripts/oa-start.ts ${name}`,
          ...JSON.parse(
            await readFile(
              `${name === "app-worker" ? "packages" : "apps"}/${name}/package.json`,
              "utf8",
            ),
          ).scripts,
          ...(name === "platform"
            ? {
                "db:migrate": `node --import tsx scripts/oa-database.ts ${name}`,
              }
            : {}),
          ...(name === "platform"
            ? {
                "ops:create-operator":
                  "node --import tsx scripts/oa-operator.ts",
                bootstrap:
                  "node --import tsx apps/platform/server/bootstrap.ts",
              }
            : {}),
        };
  const lock = JSON.parse(await readFile("package-lock.json", "utf8"));
  if (name === "team") {
    delete pkg.dependencies;
    delete pkg.devDependencies;
    lock.packages = { "": {} };
  }
  lock.name = pkg.name;
  lock.version = pkg.version;
  lock.packages[""].name = pkg.name;
  lock.packages[""].version = pkg.version;
  await writeFile(
    path.join(stage, "package.json"),
    JSON.stringify(pkg, null, 2) + "\n",
  );
  await writeFile(
    path.join(stage, "package-lock.json"),
    JSON.stringify(lock, null, 2) + "\n",
  );
  if (name !== "team")
    await cp("tsconfig.json", path.join(stage, "tsconfig.json"));
  await writeFile(
    path.join(stage, "release.json"),
    JSON.stringify({ ...release, files: await fileHashes(stage) }, null, 2) +
      "\n",
  );
  await mkdir(path.dirname(output), { recursive: true });
  await rm(output, { recursive: true, force: true });
  await rename(stage, output);
  console.log(`Standalone release: ${output} (${name}@${release.version})`);
} finally {
  await rm(stage, { recursive: true, force: true });
}
