import "dotenv/config";
import { AppWorker } from "../packages/app-worker/worker.ts";
import { createAppEdge } from "../packages/app-worker/edge.ts";
const worker = new AppWorker();
await worker.acquire();
await worker.reconcile();
const edge = createAppEdge();
await new Promise<void>((resolve) =>
  edge.server.listen(
    Number(process.env.OA_APP_EDGE_PORT || 3010),
    "127.0.0.1",
    resolve,
  ),
);
console.log("应用执行器与隔离入口已启动");
let stop = false;
process.on("SIGTERM", () => {
  stop = true;
});
process.on("SIGINT", () => {
  stop = true;
});
try {
  while (!stop) {
    const active = await worker.tick();
    if (!active) await new Promise((resolve) => setTimeout(resolve, 1000));
  }
} finally {
  await edge.close();
  await worker.close();
}
