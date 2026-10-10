import { envName } from "../packages/contracts/modules.ts";
import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  readlink,
  stat,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { parse } from "dotenv";
const names = [
  "platform",
  "project",
  "library",
  "notices",
  "finance",
  "task-center",
];
function run(script: string, args: string[], env: NodeJS.ProcessEnv) {
  return spawnSync(process.execPath, ["--import", "tsx", script, ...args], {
    encoding: "utf8",
    env: { ...process.env, DOTENV_CONFIG_PATH: "/dev/null", ...env },
  });
}
for (const target of ["finance", "task-center"])
  test(`${target} 独立前端发布保留旧哈希资源，不改变其他模块，失败不切换入口`, async () => {
    const root = await mkdtemp(path.join(tmpdir(), "oa-release-test-"));
    try {
      const source = path.join(root, "build"),
        release = path.join(root, "web"),
        env = { OA_WEB_BUILD_ROOT: source, OA_WEB_RELEASE_ROOT: release };
      for (const name of ["project", target]) {
        await mkdir(path.join(source, name, "assets"), { recursive: true });
        await writeFile(path.join(source, name, "index.html"), name + " v1");
        await writeFile(
          path.join(source, name, "assets", "old-123.js"),
          name + " asset v1",
        );
        const result = run("scripts/oa-publish-web.ts", [name, "1.0.0"], env);
        assert.equal(result.status, 0, result.stderr);
      }
      const project = await readlink(path.join(release, "project"));
      await rm(path.join(source, target, "assets", "old-123.js"));
      await writeFile(path.join(source, target, "index.html"), target + " v2");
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
      assert.equal(await readlink(path.join(release, "project")), project);
      assert.equal(
        await readFile(path.join(release, "project", "index.html"), "utf8"),
        "project v1",
      );
      const duplicate = run(
        "scripts/oa-publish-web.ts",
        [target, "1.0.0"],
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
test("部署配置按模块隔离凭据，美元符号保持字面值，弱身份密钥禁止生成", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "oa-env-test-"));
  try {
    const output = path.join(root, "env"),
      env: NodeJS.ProcessEnv = {
        OA_DEPLOY_ENV_ROOT: output,
        APP_ORIGIN: "https://office.example.test",
        STORAGE_DRIVER: "oss",
        COOKIE_SECURE: "true",
        OSS_REGION: "oss-cn-hangzhou",
        OSS_BUCKET: "test-only-bucket",
        OSS_ACCESS_KEY_ID: "test-only-id",
        OSS_ACCESS_KEY_SECRET: "test-only-secret",
      };
    for (const n of names) {
      const p = "OA_" + envName(n);
      env[p + "_DB_NAME"] = "oa_" + n.replaceAll("-", "_");
      env[p + "_DB_USER"] = "user_" + n.replaceAll("-", "_");
      env[p + "_DB_PASSWORD"] = "test-only-$PASSWORD-" + n;
      if (n !== "platform")
        env[p + "_SERVICE_KEY"] = "test-only-key-" + n + "-".repeat(32);
    }
    let result = run("scripts/oa-deploy-env.ts", [], env);
    assert.equal(result.status, 0, result.stderr);
    for (const n of ["gateway", ...names]) {
      const file = path.join(output, n + ".env"),
        text = await readFile(file, "utf8"),
        data = parse(text);
      assert.equal((await stat(file)).mode & 0o777, 0o600);
      if (n !== "gateway")
        assert.equal(
          data["OA_" + envName(n) + "_DB_PASSWORD"],
          env["OA_" + envName(n) + "_DB_PASSWORD"],
        );
      for (const other of names.filter((x) => x !== n))
        assert.equal(data["OA_" + envName(other) + "_DB_PASSWORD"], undefined);
      if (n !== "platform")
        for (const other of names.filter((x) => x !== n))
          assert.equal(
            data["OA_" + envName(other) + "_SERVICE_KEY"],
            undefined,
          );
      assert.equal(data.MYSQL_ROOT_PASSWORD, undefined);
      if (n === "gateway") assert.equal(data.OSS_ACCESS_KEY_SECRET, undefined);
      else assert.equal(data.MYSQL_HOST, "mysql");
      assert.ok(!text.includes('="'));
    }
    result = run("scripts/oa-deploy-env.ts", [], {
      ...env,
      OA_DEPLOY_ENV_ROOT: path.join(root, "invalid"),
      OA_FINANCE_SERVICE_KEY: "weak",
    });
    assert.notEqual(result.status, 0);
    await assert.rejects(stat(path.join(root, "invalid")));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
