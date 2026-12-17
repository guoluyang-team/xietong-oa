import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
test("核心源代码不能出现任何内置业务标识、标签或业务权限特例", async () => {
  const manifests = await Promise.all(
    (await readdir("packages/contracts/manifests")).map(async (file) =>
      JSON.parse(
        await readFile("packages/contracts/manifests/" + file, "utf8"),
      ),
    ),
  );
  async function files(dir: string): Promise<string[]> {
    return (
      await Promise.all(
        (await readdir(dir, { withFileTypes: true })).map((e) =>
          e.isDirectory()
            ? files(dir + "/" + e.name)
            : /\.(tsx?|css|sql)$/.test(e.name)
              ? [dir + "/" + e.name]
              : [],
        ),
      )
    ).flat();
  }
  for (const file of [
    ...(await files("apps/platform")),
    ...(await files("apps/team")),
    ...(await files("packages/server")),
    ...(await files("packages/app-worker")),
    ...(await files("packages/web")),
    "apps/gateway/index.ts",
    "vite.config.ts",
    "packages/contracts/modules.ts",
  ]) {
    const source = await readFile(file, "utf8");
    for (const m of manifests) {
      assert.ok(!source.includes(m.name), file + " includes label " + m.name);
      assert.doesNotMatch(
        source,
        new RegExp(`["']${m.id}["']`),
        file + " includes module " + m.id,
      );
    }
    assert.doesNotMatch(
      source,
      /feedback_support|can_apply|supportMode|supportTeamId/,
      file,
    );
  }
});
