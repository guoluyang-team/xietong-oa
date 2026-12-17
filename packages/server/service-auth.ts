import { timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import { envName } from "../contracts/modules.ts";
import { assert } from "./core.ts";

export function serviceAuthentication(module: string): RequestHandler {
  return (req, _res, next) => {
    const expected =
      process.env["OA_" + envName(module) + "_SERVICE_KEY"] || "";
    const supplied = String(req.headers["x-oa-service-key"] || "");
    assert(
      expected.length >= 32 &&
        Buffer.byteLength(supplied) === Buffer.byteLength(expected) &&
        timingSafeEqual(Buffer.from(expected), Buffer.from(supplied)),
      "服务身份无效",
      403,
    );
    next();
  };
}
