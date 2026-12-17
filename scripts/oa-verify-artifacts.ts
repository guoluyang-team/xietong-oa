import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { moduleIds } from "../packages/server/module-registry.ts";
import { operationsModules } from "../packages/server/operations-registry.ts";
async function hashDirectory(root: string): Promise<string> {
  const hash = createHash("sha256");
  for (const entry of (await readdir(root, { withFileTypes: true })).sort(
    (a, b) => a.name.localeCompare(b.name),
  )) {
    hash.update(entry.name);
    hash.update(
      entry.isDirectory()
        ? await hashDirectory(`${root}/${entry.name}`)
        : await readFile(`${root}/${entry.name}`),
    );
  }
  return hash.digest("hex");
}
const names = ["platform", "team", ...moduleIds];
for (const target of names) {
  const others = names.filter((n) => n !== target),
    before = await Promise.all(
      others.map((n) => hashDirectory(`dist/web/${n}`)),
    );
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "scripts/oa-build.ts", target],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.deepEqual(
    await Promise.all(others.map((n) => hashDirectory(`dist/web/${n}`))),
    before,
  );
  console.log(
    `Independent application build OK: ${target}; all other artifacts unchanged`,
  );
}
process.env.SERVE_WEB = "true";
const { app } = await import("../apps/gateway/index.ts"),
  server = app.listen(0, "127.0.0.1");
await new Promise<void>((r) => server.once("listening", r));
const base = "http://127.0.0.1:" + (server.address() as any).port,
  team = "10000000-0000-4000-8000-000000000001";
try {
  for (const [route, entry] of [
    ["/", "platform"],
    [`/t/${team}/`, "platform"],
    [`/t/${team}/team/`, "team"],
    [`/t/${team}/marketplace/`, "team"],
    [`/t/${team}/apps/external.notes/`, "platform"],
    ["/extensions/external.notes/support/", "platform"],
    ...operationsModules.map((e) => [`/operations/${e.id}/`, "platform"]),
  ]) {
    const response = await fetch(base + route);
    assert.equal(response.status, 200, route);
    const html = await response.text();
    assert.equal(html, await readFile(`dist/web/${entry}/index.html`, "utf8"));
    assert(!html.includes("/@vite/client"));
    const release = await (
      await fetch(
        base + (entry === "platform" ? "" : "/team") + "/release.json",
      )
    ).json();
    assert.equal(
      release.version,
      JSON.parse(await readFile(`apps/${entry}/package.json`, "utf8")).version,
    );
    for (const match of html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)) {
      const asset = await fetch(new URL(match[1], base));
      assert.equal(asset.status, 200);
      assert(!asset.headers.get("content-type")?.includes("text/html"));
      await asset.arrayBuffer();
    }
    console.log(`Core shell and assets OK: ${route}`);
  }
  for (const route of [
    "/api/missing/v1",
    "/internal/identity",
    "/operations/uninstalled/",
    ...moduleIds.flatMap((id) => [
      `/${id}/`,
      `/t/${team}/${id}/`,
      `/api/${id}/v1/teams/${team}/bootstrap`,
    ]),
  ]) {
    const response = await fetch(base + route);
    assert.equal(response.status, 404, route);
    await response.text();
  }
  console.log(
    "Gateway exposes no built-in business routes; unknown installed app IDs use the generic host",
  );
} finally {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
}
