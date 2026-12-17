import { AsyncLocalStorage } from "node:async_hooks";
import { assert } from "./core.ts";

export type TeamContext = {
  teamId: string;
  actorId: string;
  module?: string;
  moduleRevision?: number;
};
const scope = new AsyncLocalStorage<TeamContext>();
export const validTeamId = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export function teamContext(): TeamContext {
  const context = scope.getStore();
  assert(context && validTeamId(context.teamId), "团队上下文不可用", 403);
  return context;
}
// Request callers enter only after identity validation; CLI callers must explicitly choose a team.
export function inTeam<T>(context: TeamContext, fn: () => T): T {
  assert(validTeamId(context.teamId), "团队编号无效", 400);
  return scope.run(Object.freeze({ ...context }), fn);
}
export function teamObjectKey(module: string, suffix: string) {
  return `${module}/teams/${teamContext().teamId}/${suffix}`;
}
export function assertTeamObjectKey(key: string) {
  const parts = key.split("/");
  assert(
    parts[1] === "teams" &&
      parts[2] === teamContext().teamId &&
      !parts.includes(".."),
    "文件不属于当前团队",
    404,
  );
}
