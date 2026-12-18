import { Readable } from "node:stream";
import { brokerRequest } from "./app-broker-client.ts";
import { assert } from "./core.ts";
import { withActiveModule } from "./module-gate.ts";
import { assertTeamObjectKey } from "./team-context.ts";

/** Application files are accessible only through the installation's capability broker. */
export async function initStorage() {
  assert(
    process.env.OA_APP_BROKER_SOCKET && process.env.OA_APP_RUNTIME_KEY,
    "应用文件服务未绑定安装实例",
    503,
  );
}
export async function checkStorageConnection() {
  const result = await brokerRequest("GET", "/health");
  assert(result.status === 200, "文件服务不可用", 503);
}
export async function putObject(key: string, body: Buffer, type: string) {
  assertTeamObjectKey(key);
  return withActiveModule(key.split("/")[0], async () => {
    const result = await brokerRequest(
      "PUT",
      "/objects?key=" + encodeURIComponent(key),
      body,
      { "Content-Type": type },
    );
    assert(
      result.status === 200,
      JSON.parse(result.body.toString()).error || "文件保存失败",
      result.status,
    );
  });
}
export async function getObject(key: string): Promise<Readable> {
  assertTeamObjectKey(key);
  const result = await brokerRequest(
    "GET",
    "/objects?key=" + encodeURIComponent(key),
  );
  assert(result.status === 200, "文件不存在或不可访问", result.status);
  return Readable.from(result.body);
}
export async function deleteObject(key: string) {
  assertTeamObjectKey(key);
  const result = await brokerRequest(
    "DELETE",
    "/objects?key=" + encodeURIComponent(key),
  );
  assert(result.status === 200, "文件删除失败", result.status);
}
