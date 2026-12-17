import path from "node:path";
import { assert } from "./core.ts";
export const marketRoot = () =>
  path.resolve(process.env.OA_MARKET_ROOT || ".runtime/marketplace");
export const workerRoot = () =>
  path.resolve(process.env.OA_APP_WORKER_ROOT || ".runtime/app-worker");
export function artifactPath(digest: string) {
  assert(/^[a-f0-9]{64}$/.test(digest), "发布摘要无效");
  return path.join(marketRoot(), "artifacts", digest + ".oa-app");
}
