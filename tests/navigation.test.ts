import test from "node:test";
import assert from "node:assert/strict";
import { hostAppLocation } from "../packages/web/app-location.ts";
import { updateModalStack, type ModalSpec } from "../shared/workflow.ts";
test("task editing, file editing and upload return to their caller", () => {
  for (const action of ["editTask", "upload", "blockTask", "taskStatus"]) {
    let stack: ModalSpec[] = [{ kind: "task", id: "task-1" }];
    for (let round = 0; round < 5; round++) {
      stack = updateModalStack(stack, { kind: action, id: "task-1" }, true);
      stack = updateModalStack(stack, null);
      assert.deepEqual(stack, [{ kind: "task", id: "task-1" }]);
    }
  }
  let stack: ModalSpec[] = [{ kind: "task", id: "task-1" }];
  stack = updateModalStack(stack, { kind: "file", id: "file-1" }, true);
  stack = updateModalStack(stack, { kind: "upload", fileId: "file-1" }, true);
  stack = updateModalStack(stack, null);
  assert.equal(stack.at(-1)?.kind, "file");
  stack = updateModalStack(stack, null);
  assert.equal(stack.at(-1)?.kind, "task");
  assert.deepEqual(updateModalStack(stack, null), []);
});

test("应用深链接保持查询且不能越过当前团队、应用或产品扩展边界", () => {
  const config = { appId: "sample.work", teamId: "team-a", apiKey: "work" };
  assert.equal(
    hostAppLocation(
      config,
      "/t/team-a/work/projects/123?access_token=secret&view=files#latest",
    ),
    "/t/team-a/apps/sample.work/projects/123?view=files#latest",
  );
  for (const path of [
    "//evil.test/t/team-a/work",
    "/t/team-b/work/",
    "/t/team-a/work-evil/",
    "/t/team-a/work/../../admin",
    "/operations/",
    null,
  ])
    assert.equal(hostAppLocation(config, path), null);
  const extension = {
    ...config,
    extensionId: "support",
    installationId: "installed-a",
  };
  assert.equal(
    hostAppLocation(
      extension,
      "/extensions/sample.work/support/t/team-a/?id=case-1&installation=forged&access_token=secret",
    ),
    "/extensions/sample.work/support/?id=case-1&installation=installed-a",
  );
  assert.equal(
    hostAppLocation(
      extension,
      "/extensions/sample.work/support/t/team-b/?id=case-1",
    ),
    null,
  );
});
