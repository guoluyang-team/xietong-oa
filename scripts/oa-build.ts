import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { moduleRelease, releaseModules } from "./oa-release-lib.ts";

export async function buildModule(name: string) {
  const release = await moduleRelease(name);
  if (
    process.env.OA_EXPECTED_VERSION &&
    process.env.OA_EXPECTED_VERSION !== release.version
  )
    throw new Error(
      `镜像版本 ${process.env.OA_EXPECTED_VERSION} 与 ${name} 的版本 ${release.version} 不一致`,
    );
  const config = ts.readConfigFile("tsconfig.json", ts.sys.readFile);
  if (config.error)
    throw new Error(
      ts.flattenDiagnosticMessageText(config.error.messageText, "\n"),
    );
  const parsed = ts.parseJsonConfigFileContent(
    {
      ...config.config,
      include: [
        name === "app-worker"
          ? "packages/app-worker/**/*"
          : `apps/${name}/**/*`,
      ],
      exclude: [],
    },
    ts.sys,
    process.cwd(),
  );
  const program = ts.createProgram(parsed.fileNames, parsed.options);
  const diagnostics = [...parsed.errors, ...ts.getPreEmitDiagnostics(program)];
  if (diagnostics.length)
    throw new Error(
      ts.formatDiagnosticsWithColorAndContext(diagnostics, {
        getCanonicalFileName: (f) => f,
        getCurrentDirectory: ts.sys.getCurrentDirectory,
        getNewLine: () => "\n",
      }),
    );
  if (!["gateway", "app-worker"].includes(name)) {
    const result = spawnSync(
      process.execPath,
      ["node_modules/vite/bin/vite.js", "build", "--config", "vite.config.ts"],
      {
        stdio: "inherit",
        env: { ...process.env, OA_MODULE: name },
      },
    );
    if (result.status !== 0) throw new Error(name + " 前端构建失败");
  }
  console.log(`${name}@${release.version}: typecheck and build OK`);
  return release;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const target = process.argv[2];
  for (const name of target ? [target] : releaseModules)
    await buildModule(name);
}
