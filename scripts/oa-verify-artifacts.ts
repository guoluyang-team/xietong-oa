import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { moduleIds } from "../packages/contracts/modules.ts";

async function hashDirectory(root: string): Promise<string> {
  const entries = await readdir(root, { withFileTypes: true });
  const hash = createHash("sha256");
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    hash.update(entry.name);
    hash.update(
      entry.isDirectory()
        ? await hashDirectory(`${root}/${entry.name}`)
        : await readFile(`${root}/${entry.name}`),
    );
  }
  return hash.digest("hex");
}

const names = ["platform", ...moduleIds];
for (const target of ["finance", "task-center"]) {
  const others = names.filter((name) => name !== target);
  const before = await Promise.all(
    others.map((name) => hashDirectory(`dist/web/${name}`)),
  );
  const build = spawnSync(
    process.execPath,
    ["--import", "tsx", "scripts/oa-build.ts", target],
    { encoding: "utf8" },
  );
  assert.equal(build.status, 0, build.stderr || build.stdout);
  const after = await Promise.all(
    others.map((name) => hashDirectory(`dist/web/${name}`)),
  );
  assert.deepEqual(after, before, `${target} build changed another module`);
  console.log(`Independent build OK: ${target}; other five modules unchanged`);
}

process.env.SERVE_WEB = "true";
const { app } = await import("../apps/gateway/index.ts");
const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.on("listening", resolve));
const address = server.address();
assert.ok(address && typeof address !== "string");
const base = `http://127.0.0.1:${address.port}`;
try {
  for (const route of [
    "/",
    ...moduleIds.map((name) => `/${name}/`),
    "/task-center/?id=example",
    "/project/templates",
    "/project/projects/example?tab=tasks",
  ]) {
    const response = await fetch(base + route);
    assert.equal(response.status, 200, route);
    assert.match(response.headers.get("content-type") || "", /text\/html/);
    const html = await response.text();
    const module = moduleIds.find((name) => route.startsWith(`/${name}/`));
    assert.equal(
      html,
      await readFile(`dist/web/${module || "platform"}/index.html`, "utf8"),
      `${route} served another module's entry`,
    );
    assert.ok(!html.includes("/@vite/client"), route);
    let assets = 0;
    for (const match of html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)) {
      assets++;
      const asset = await fetch(new URL(match[1], base + route));
      assert.equal(asset.status, 200, match[1]);
      assert.ok(!asset.headers.get("content-type")?.includes("text/html"));
      await asset.arrayBuffer();
    }
    assert.ok(assets > 0, `${route} has no production assets`);
    console.log(`Production route and assets OK: ${route}`);
  }
  for (const route of [
    "/finance/assets/nonexistent.js",
    "/api/missing/v1",
    "/internal/identity",
  ]) {
    const response = await fetch(base + route);
    assert.equal(response.status, 404, route);
    await response.text();
  }
  console.log("Missing assets, unknown API and internal identity return 404");
} finally {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}
