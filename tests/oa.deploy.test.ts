import { parse } from "dotenv";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { moduleRelease, releaseModules } from "../scripts/oa-release-lib.ts";
function run(
  script: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  cwd = process.cwd(),
) {
  return spawnSync(
    process.execPath,
    ["--import", import.meta.resolve("tsx"), script, ...args],
    {
      encoding: "utf8",
      cwd,
      env: { ...process.env, DOTENV_CONFIG_PATH: "/dev/null", ...env },
    },
  );
}
for (const target of ["platform", "team"])
  test(`${target} 独立前端发布保留旧哈希资源，不改变其他应用，失败不切换入口`, async () => {
    const root = await mkdtemp(path.join(tmpdir(), "oa-release-test-"));
    try {
      const source = path.join(root, "build"),
        release = path.join(root, "web"),
        env = { OA_WEB_BUILD_ROOT: source, OA_WEB_RELEASE_ROOT: release };
      const other = target === "platform" ? "team" : "platform";
      for (const name of [other, target]) {
        await mkdir(path.join(source, name, "assets"), { recursive: true });
        await writeFile(path.join(source, name, "index.html"), name + " v1");
        await writeFile(
          path.join(source, name, "release.json"),
          JSON.stringify({ module: name, version: "1.0.0" }),
        );
        await writeFile(
          path.join(source, name, "assets", "old-123.js"),
          name + " asset v1",
        );
        const result = run("scripts/oa-publish-web.ts", [name, "1.0.0"], env);
        assert.equal(result.status, 0, result.stderr);
      }
      const project = await readlink(path.join(release, other));
      await rm(path.join(source, target, "assets", "old-123.js"));
      await writeFile(path.join(source, target, "index.html"), target + " v2");
      await writeFile(
        path.join(source, target, "release.json"),
        JSON.stringify({ module: target, version: "1.1.0" }),
      );
      await writeFile(
        path.join(source, target, "assets", "new-456.js"),
        target + " asset v2",
      );
      const published = run(
        "scripts/oa-publish-web.ts",
        [target, "1.1.0"],
        env,
      );
      assert.equal(published.status, 0, published.stderr);
      assert.equal(
        await readFile(path.join(release, target, "index.html"), "utf8"),
        target + " v2",
      );
      assert.equal(
        await readFile(
          path.join(release, target, "assets", "old-123.js"),
          "utf8",
        ),
        target + " asset v1",
      );
      assert.equal(
        await readFile(
          path.join(release, target, "assets", "new-456.js"),
          "utf8",
        ),
        target + " asset v2",
      );
      assert.equal(await readlink(path.join(release, other)), project);
      assert.equal(
        await readFile(path.join(release, other, "index.html"), "utf8"),
        other + " v1",
      );
      const duplicate = run(
        "scripts/oa-publish-web.ts",
        [target, "1.1.0"],
        env,
      );
      assert.notEqual(duplicate.status, 0);
      assert.equal(
        await readFile(path.join(release, target, "index.html"), "utf8"),
        target + " v2",
      );
      assert.equal(
        await readFile(
          path.join(release, ".releases", target + "-1.0.0", "index.html"),
          "utf8",
        ),
        target + " v1",
      );
      const mismatched = run("scripts/oa-publish-web.ts", [other], {
        ...env,
        OA_WEB_BUILD_ROOT: source,
      });
      assert.notEqual(mismatched.status, 0);
      await rm(path.join(source, target, "index.html"));
      assert.notEqual(
        run("scripts/oa-publish-web.ts", [target, "1.2.0"], env).status,
        0,
      );
      assert.equal(
        await readFile(path.join(release, target, "index.html"), "utf8"),
        target + " v2",
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
test("核心服务凭据各自隔离，应用域名与平台分离，弱执行器密钥不能生成配置", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "oa-env-test-"));
  try {
    const env = {
      OA_DEPLOY_ENV_ROOT: root,
      APP_ORIGIN: "https://office.example.com",
      OA_APPS_DOMAIN: "apps.example.net",
      OA_APPS_SCHEME: "https",
      COOKIE_SECURE: "true",
      OA_MONITOR_KEY: "monitor-".repeat(8),
      OA_APP_WORKER_KEY: "worker-".repeat(8),
      OA_PLATFORM_DB_NAME: "oa_platform",
      OA_PLATFORM_DB_USER: "platform",
      OA_PLATFORM_DB_PASSWORD: "test-$literal",
      SMTP_HOST: "smtp.example.test",
      SMTP_FROM: "test@example.test",
      SMTP_PASSWORD: "test-$mail",
      OA_APP_DB_ADMIN_USER: "app_controller",
      OA_APP_DB_ADMIN_PASSWORD: "test-$admin",
      OA_APP_NODE_IMAGE: "node@sha256:" + "a".repeat(64),
      OA_APP_PREVIEW_IMAGE: "preview@sha256:" + "b".repeat(64),
    };
    const result = run("scripts/oa-deploy-env.ts", [], env);
    assert.equal(result.status, 0, result.stderr);
    for (const name of ["platform", "gateway", "app-worker"]) {
      const file = path.join(root, name + ".env"),
        data = parse(await readFile(file, "utf8"));
      assert.equal((await stat(file)).mode & 0o777, 0o600);
      assert.equal(
        data.SMTP_PASSWORD,
        name === "platform" ? env.SMTP_PASSWORD : undefined,
      );
      assert.equal(
        data.OA_APP_DB_ADMIN_PASSWORD,
        name === "app-worker" ? env.OA_APP_DB_ADMIN_PASSWORD : undefined,
      );
      assert.equal(
        data.OA_PLATFORM_DB_PASSWORD,
        name !== "gateway" ? env.OA_PLATFORM_DB_PASSWORD : undefined,
      );
      assert.equal(data.OA_LIBRARY_DB_PASSWORD, undefined);
    }
    for (const override of [
      { OA_APP_WORKER_KEY: "weak" },
      { OA_APPS_DOMAIN: "apps.example.com" },
      { COOKIE_SECURE: "false" },
    ])
      assert.notEqual(
        run("scripts/oa-deploy-env.ts", [], { ...env, ...override }).status,
        0,
      );
    assert.notEqual(
      run("scripts/oa-deploy-env.ts", ["finance"], env).status,
      0,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("各应用版本由自身声明，健康接口和独立镜像使用自身版本", async () => {
  for (const name of releaseModules) {
    const release = await moduleRelease(name);
    assert.match(release.version, /^\d+\.\d+\.\d+/);
    if (name === "app-worker") continue;
    if (name === "team") {
      assert.match(
        await readFile("apps/team/web/App.tsx", "utf8"),
        /TeamSettings/,
      );
      continue;
    }
    const server = await readFile(
      name === "gateway"
        ? "apps/gateway/index.ts"
        : `apps/${name}/server/index.ts`,
      "utf8",
    );
    assert.match(server, /import release from ["']\.\.?\/package.json/);
    assert.match(server, /version: release.version/);
  }
  const docker = await readFile("Dockerfile", "utf8");
  assert.match(docker, /npm run release:core -- "\$OA_MODULE"/);
  assert.doesNotMatch(docker, /then npm run build/);
  assert.match(
    docker,
    /COPY --from=build \/app\/dist\/releases\/\$\{OA_MODULE\}\/ \.\//,
  );
  const compose = await readFile("compose.yaml", "utf8");
  assert.doesNotMatch(compose, /depends_on|VERSION:-/);
});

test("单应用版本更新不读取其他应用版本，也不覆盖它们的发布标签", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "oa-version-test-"));
  try {
    await mkdir(path.join(root, "apps/finance"), { recursive: true });
    await mkdir(path.join(root, "deploy"));
    await writeFile(
      path.join(root, "apps/finance/package.json"),
      JSON.stringify({ name: "@oa/finance", version: "2.3.4" }),
    );
    await writeFile(
      path.join(root, "deploy/versions.env"),
      "PROJECT_VERSION=7.8.9\nFINANCE_VERSION=1.0.0\n",
    );
    const result = run(
      path.resolve("scripts/oa-versions.ts"),
      ["finance"],
      {},
      root,
    );
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(
      parse(await readFile(path.join(root, "deploy/versions.env"), "utf8")),
      { PROJECT_VERSION: "7.8.9", FINANCE_VERSION: "2.3.4" },
    );
    assert.notEqual(
      run(path.resolve("scripts/oa-versions.ts"), ["unknown"], {}, root).status,
      0,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("网关只转发平台接口，业务接口不能绕过安装入口", async () => {
  const upstream = createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ path: req.url }));
  });
  await new Promise<void>((resolve) =>
    upstream.listen(0, "127.0.0.1", resolve),
  );
  const previous = process.env.OA_PLATFORM_URL;
  process.env.OA_PLATFORM_URL = `http://127.0.0.1:${(upstream.address() as any).port}`;
  const { app } = await import("../apps/gateway/index.ts");
  const gateway = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => gateway.once("listening", resolve));
  const base = `http://127.0.0.1:${(gateway.address() as any).port}`;
  try {
    for (const version of ["v1", "v2"]) {
      const route = `/api/platform/${version}/probe?query=1`;
      const response = await fetch(base + route);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { path: route });
    }
    assert.equal((await fetch(base + "/api/finance/v1/probe")).status, 404);
    assert.equal((await fetch(base + "/api/unknown/v1/probe")).status, 404);
  } finally {
    if (previous === undefined) delete process.env.OA_PLATFORM_URL;
    else process.env.OA_PLATFORM_URL = previous;
    gateway.closeAllConnections();
    upstream.closeAllConnections();
    await Promise.all([
      new Promise<void>((resolve) => gateway.close(() => resolve())),
      new Promise<void>((resolve) => upstream.close(() => resolve())),
    ]);
  }
});
