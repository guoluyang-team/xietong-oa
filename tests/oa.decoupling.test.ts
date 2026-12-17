import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
const business = [
  "project",
  "library",
  "notices",
  "finance",
  "task-center",
  "seals",
  "feedback",
];
async function sourceFiles(path: string): Promise<string[]> {
  const entries = await readdir(path, { withFileTypes: true });
  return (
    await Promise.all(
      entries.map((e) =>
        e.isDirectory()
          ? sourceFiles(path + "/" + e.name)
          : /\.(ts|tsx)$/.test(e.name)
            ? [path + "/" + e.name]
            : [],
      ),
    )
  ).flat();
}
test("业务应用不导入或请求其他业务应用，跨服务身份仅依赖平台", async () => {
  for (const module of business)
    for (const file of await sourceFiles("apps/" + module)) {
      const source = await readFile(file, "utf8");
      for (const other of business.filter((n) => n !== module)) {
        assert.ok(
          !new RegExp(
            `(?:from|import)[^\\n]*["'][^"']*(?:apps/|\\.\\./)${other}/`,
          ).test(source),
          file + " imports " + other,
        );
        assert.ok(
          !new RegExp(`(?:api|useModule)\\(["']${other}["']`).test(source),
          file + " requests " + other,
        );
        assert.ok(
          !source.includes(
            "OA_" + other.replaceAll("-", "_").toUpperCase() + "_URL",
          ),
          file + " discovers " + other,
        );
      }
      assert.ok(!source.includes("internalCall("), file);
    }
});
test("公共运行库不引用任何业务应用实现", async () => {
  for (const file of await sourceFiles("packages")) {
    const source = await readFile(file, "utf8");
    assert.doesNotMatch(
      source,
      /(?:from|import)\s*[^\n]*["'][^"']*apps\//,
      file,
    );
  }
});
test("平台首页只使用平台数据；业务应用不提供首页摘要接口", async () => {
  const source = await readFile("apps/platform/web/App.tsx", "utf8");
  for (const module of business) {
    assert.ok(
      !new RegExp(`(?:api|mutate|useModule)\\([\"']${module}[\"']`).test(
        source,
      ),
      module,
    );
  }
  assert.doesNotMatch(
    source,
    /setInterval\(refresh|financeCounts|sealCounts|taskCounts|setNotices/,
  );
  for (const module of ["finance", "seals", "task-center"]) {
    const server = await readFile(`apps/${module}/server/index.ts`, "utf8");
    assert.ok(!server.includes('base + "/summary"'), module);
  }
});

test("财务、印鉴及资料结构仅存本应用业务，不保留跨应用影子表和字段", async () => {
  const finance = await readFile("apps/finance/server/schema.sql", "utf8");
  const seals = await readFile("apps/seals/server/schema.sql", "utf8");
  const library = await readFile("apps/library/server/schema.sql", "utf8");
  assert.doesNotMatch(
    finance,
    /payment_contracts|contract_id|contract_number|project_id/,
  );
  assert.doesNotMatch(seals, /approved_revision|project_id/);
  assert.doesNotMatch(
    library,
    /system_type|CREATE TABLE IF NOT EXISTS documents|document_files/,
  );
  assert.match(finance, /ENUM\('contract','invoice','support','bank'\)/);
});

// Runtime isolation depends on the scoped database wrapper. Keep raw SQL confined to the reviewed support queue.
test("业务处理器不能绕过强制团队查询入口", async () => {
  for (const module of business) {
    for (const file of await sourceFiles("apps/" + module + "/server")) {
      if (file === "apps/feedback/server/support.ts") continue;
      const source = await readFile(file, "utf8");
      assert.doesNotMatch(source, /\.(query|execute|getConnection)\s*\(/, file);
      assert.doesNotMatch(
        source,
        /from\s+["'](?:mysql2|mysql|node-sql-parser)/,
        file,
      );
    }
  }
});
