import test from "node:test";
import assert from "node:assert/strict";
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
