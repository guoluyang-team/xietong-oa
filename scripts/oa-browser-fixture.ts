import { browserEnvironment } from "../tests/browser-environment.ts";
import { writeFile } from "node:fs/promises";
const env = await browserEnvironment();
await env.seedTeam("10000000-0000-4000-8000-000000000002");
const ops = await env.dbs.platform.one(
  "SELECT id FROM users WHERE email='ops@projectflow.local'",
);
await env.dbs.platform.run(
  "INSERT IGNORE INTO platform_grants(user_id,capability) VALUES(?,'sample.feedback:support')",
  [ops.id],
);
const info = {
  web: env.web,
  base: env.base,
  team: "10000000-0000-4000-8000-000000000001",
  other_team: "10000000-0000-4000-8000-000000000002",
  directory: env.env.output,
};
await writeFile(".runtime/browser-fixture.json", JSON.stringify(info));
console.log(JSON.stringify(info));
let stop = false;
process.on("SIGTERM", () => {
  stop = true;
});
process.on("SIGINT", () => {
  stop = true;
});
try {
  while (!stop) {
    await env.env.drain();
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
} finally {
  await env.stop();
}
