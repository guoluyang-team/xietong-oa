import { envName } from "../contracts/modules.ts";
import { AsyncLocalStorage } from "node:async_hooks";
import type { RequestHandler } from "express";
import type { ModuleId, Person } from "../contracts/modules.ts";
import { HttpError, assert } from "./core.ts";
export type Identity = { user: Person; users: Person[] };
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
    "只能选择已启用且有本模块权限的成员",
  );
}
export function authenticate(module: ModuleId): RequestHandler {
  return async (req, res, next) => {
    const key = process.env["OA_" + envName(module) + "_SERVICE_KEY"];
    assert(key, "服务认证未配置", 503);
    let response: Response;
    try {
      response = await fetch(
        (process.env.OA_PLATFORM_URL || "http://127.0.0.1:3002") +
          "/internal/identity",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-OA-Service": module,
            "X-OA-Service-Key": key,
            Cookie: req.headers.cookie || "",
          },
          body: "{}",
          signal: AbortSignal.timeout(4000),
        },
      );
    } catch {
      throw new HttpError(503, "账号服务暂时不可用，请稍后重试");
    }
    const result = (await response.json()) as Identity & { error?: string };
    if (!response.ok)
      throw new HttpError(response.status, result.error || "身份验证失败");
    res.locals.user = result.user;
    res.locals.users = result.users;
    scope.run(result, () => next());
  };
}
