import "dotenv/config";
import { readFile } from "node:fs/promises";
const name = process.argv[2] || process.env.OA_MODULE;
if (!name || !["gateway", "platform", "app-worker"].includes(name))
  throw Error("仅能启动基础服务；业务应用必须从应用市场安装");
const release = await readFile("release.json", "utf8")
  .then(JSON.parse)
  .catch((e: NodeJS.ErrnoException) => {
    if (e.code !== "ENOENT") throw e;
    return null;
  });
if (release && release.module !== name) throw Error("发布包与服务不匹配");
if (name === "app-worker") await import("./oa-app-worker.ts");
else {
  const { app } = await import(
    name === "gateway"
      ? "../apps/gateway/index.ts"
      : "../apps/platform/server/index.ts"
  );
  app.listen(
    Number(process.env.PORT || (name === "gateway" ? 3001 : 3002)),
    process.env.HOST || "127.0.0.1",
    () => console.log(name + " 已启动"),
  );
  if (name === "platform") {
    const { startOperations } =
      await import("../apps/platform/server/operations/index.ts");
    await startOperations();
  }
}
