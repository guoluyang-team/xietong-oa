import { build } from "esbuild";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
const root = path.resolve("dist/sdk"),
  directory = path.join(root, "package");
await rm(directory, { recursive: true, force: true });
await mkdir(directory, { recursive: true });
await build({
  entryPoints: ["packages/app-sdk/cli.ts"],
  outfile: path.join(directory, "cli.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  packages: "external",
});
await chmod(path.join(directory, "cli.mjs"), 0o755);
await writeFile(
  path.join(directory, "package.json"),
  JSON.stringify(
    {
      name: "@oa/app-sdk",
      version: "1.0.0",
      type: "module",
      bin: { "oa-app": "./cli.mjs" },
      engines: { node: ">=24" },
      dependencies: {
        esbuild: JSON.parse(
          await readFile("node_modules/esbuild/package.json", "utf8"),
        ).version,
        zod: JSON.parse(await readFile("node_modules/zod/package.json", "utf8"))
          .version,
      },
    },
    null,
    2,
  ),
);
await writeFile(
  path.join(directory, "README.md"),
  await readFile("docs/app-development-standard.md", "utf8"),
);
await new Promise<void>((resolve, reject) => {
  const p = spawn(
    "tar",
    ["-czf", path.join(root, "oa-app-sdk.tgz"), "-C", root, "package"],
    { stdio: "inherit" },
  );
  p.once("error", reject);
  p.once("exit", (code) =>
    code === 0 ? resolve() : reject(Error("SDK 打包失败")),
  );
});
console.log("SDK: " + path.join(root, "oa-app-sdk.tgz"));
