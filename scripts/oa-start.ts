import "dotenv/config";
import { initStorage } from "../packages/server/storage.ts";
const names = [
  "gateway",
  "platform",
  "project",
  "library",
  "notices",
  "finance",
  "task-center",
];
const name = process.argv[2] || process.env.OA_MODULE;
if (!name || !names.includes(name)) throw new Error("请指定模块名称");
if (!["gateway", "platform"].includes(name)) await initStorage();
const { app } = await import(
  name === "gateway"
    ? "../apps/gateway/index.ts"
    : `../apps/${name}/server/index.ts`
);
app.listen(
  Number(process.env.PORT || 3001 + names.indexOf(name)),
  process.env.HOST || "127.0.0.1",
  () => console.log(name + " service ready"),
);
