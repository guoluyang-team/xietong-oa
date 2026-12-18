import type { RequestHandler } from "express";
import { AsyncLocalStorage } from "node:async_hooks";
import type { ModuleId, Person } from "../contracts/modules.ts";
import { HttpError, assert } from "./core.ts";
import { inTeam, validTeamId } from "./team-context.ts";
import { brokerRequest } from "./app-broker-client.ts";
export type Identity = {
  user: Person;
  users: Person[];
  team_id?: string;
  module_revision?: number;
  team?: { id: string; code: string; name: string };
  product_access?: string;
  applications: { id: string; name: string }[];
};
const scope = new AsyncLocalStorage<Identity>();
export const directory = () => {
  const current = scope.getStore();
  assert(current, "身份上下文不可用", 503);
  return current.users;
};
export const identity = () => {
  const current = scope.getStore();
  assert(current, "身份上下文不可用", 503);
  return current.user;
};
export function checkPeople(ids: string[]) {
  const known = new Set(
    directory()
      .filter((u) => u.active)
      .map((u) => u.id),
  );
  assert(
    ids.every((uid) => known.has(uid)),
    "只能选择已启用且有本应用权限的成员",
  );
}
export const identityTeam = () => scope.getStore()?.team;
export const productAccess = () => scope.getStore()?.product_access;
export const identityApplications = () => scope.getStore()!.applications;
export function authenticate(
  module: ModuleId,
  productEntry?: string,
): RequestHandler {
  return async (req, res, next) => {
    const teamId = req.params.teamId;
    if (!productEntry) {
      assert(validTeamId(teamId), "必须指定有效团队", 400);
      assert(
        !req.body?.team_id || req.body.team_id === teamId,
        "正文团队与地址不一致",
        400,
      );
      assert(
        !req.body?.teamId || req.body.teamId === teamId,
        "正文团队与地址不一致",
        400,
      );
    }
    if (process.env.OA_APP_INSTALLATION_ID) {
      assert(
        !teamId || teamId === process.env.OA_APP_TEAM_ID,
        "不能访问其他团队的安装",
        403,
      );
      const response = await brokerRequest(
        "POST",
        "/identity",
        Buffer.from(
          JSON.stringify({ token: req.headers["x-oa-app-token"] || "" }),
        ),
        { "Content-Type": "application/json" },
      );
      const result = JSON.parse(response.body.toString());
      assert(
        response.status === 200,
        result.error || "应用身份无效",
        response.status,
      );
      assert(
        result.manifest.runtime.api_key === module &&
          result.product_access === (productEntry || undefined),
        "应用身份范围不一致",
        403,
      );
      res.locals.user = result.user;
      res.locals.users = result.users;
      res.locals.moduleRevision = result.module_revision;
      if (productEntry) scope.run(result, () => next());
      else
        inTeam(
          {
            teamId: result.team_id,
            actorId: result.user.id,
            module,
            moduleRevision: result.module_revision,
          },
          () => scope.run(result, () => next()),
        );
      return;
    }
    throw new HttpError(503, "应用必须通过已安装的隔离运行环境启动");
  };
}
