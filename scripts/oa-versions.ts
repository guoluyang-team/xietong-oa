import { mkdir, readFile, writeFile } from "node:fs/promises";
import { envName } from "../packages/contracts/modules.ts";
import { moduleRelease, releaseModules } from "./oa-release-lib.ts";

const target = process.argv[2];
const file = "deploy/versions.env";
const previous = await readFile(file, "utf8").catch(
  (e: NodeJS.ErrnoException) => {
    if (e.code !== "ENOENT") throw e;
    return "";
  },
);
const entries = new Map(
  previous
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [key, value] = line.split("=");
      return [key, value];
    }),
);
for (const name of target ? [target] : releaseModules) {
  const release = await moduleRelease(name);
  entries.set(envName(name) + "_VERSION", release.version);
  console.log(name + "@" + release.version);
}
await mkdir("deploy", { recursive: true });
await writeFile(
  file,
  [...entries].map(([key, value]) => key + "=" + value).join("\n") + "\n",
);
