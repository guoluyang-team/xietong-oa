import { spawn } from "node:child_process";
import path from "node:path";
import { envName } from "../packages/contracts/modules.ts";
import { resourceRead } from "../packages/app-worker/resources.ts";
export async function seedInstallation(resourceId: string) {
  if (process.env.NODE_ENV === "production")
    throw Error("生产环境禁止写入示例");
  const r = await resourceRead(resourceId),
    prefix = "OA_" + envName(r.manifest.runtime.api_key) + "_DB_";
  const env = {
    ...process.env,
    DOTENV_CONFIG_PATH: "/dev/null",
    STORAGE_DRIVER: "broker",
    OA_APP_INSTALLATION_ID: r.installation_id,
    OA_APP_TEAM_ID: r.team_id,
    OA_TEAM_ID: r.team_id,
    OA_SEED_TEAM_ID: r.team_id,
    OA_APP_BROKER_SOCKET: path.join(r.sockets, "broker.sock"),
    OA_APP_RUNTIME_KEY: r.runtime_key,
    [prefix + "NAME"]: r.database,
    [prefix + "USER"]: r.user,
    [prefix + "PASSWORD"]: r.password,
  };
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "scripts/oa-seed.ts", r.manifest.runtime.api_key],
      { env, stdio: ["ignore", "pipe", "pipe"] },
    );
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    child.once("error", reject);
    child.once("exit", (code) =>
      code === 0 ? resolve() : reject(Error(output.slice(-4000))),
    );
  });
}
