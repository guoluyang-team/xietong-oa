import { randomUUID } from "node:crypto";
import {
  access,
  cp,
  mkdir,
  readFile,
  readlink,
  rename,
  rm,
  symlink,
} from "node:fs/promises";
import path from "node:path";
const modules = ["platform", "team"];
const module = process.argv[2];
if (!module || !modules.includes(module))
  throw new Error(
    "用法：npm run web:publish -- platform 或 team；业务应用通过市场发布",
  );
const source = path.resolve(
  process.env.OA_WEB_BUILD_ROOT || "dist/web",
  module,
);
const metadata = JSON.parse(
  await readFile(path.join(source, "release.json"), "utf8"),
);
const version = metadata.version;
if (
  metadata.module !== module ||
  !/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version) ||
  (process.argv[3] && process.argv[3] !== version)
)
  throw new Error("发布应用或版本与构建产物不一致");
const root = path.resolve(process.env.OA_WEB_RELEASE_ROOT || "deploy/web"),
  release = path.join(root, ".releases", module + "-" + version),
  current = path.join(root, module),
  next = path.join(root, "." + module + "-" + randomUUID()),
  lock = path.join(root, ".publish-" + module + ".lock");
await access(path.join(source, "index.html"));
await mkdir(path.dirname(release), { recursive: true });
await mkdir(lock);
let created = false,
  published = false;
try {
  const previous = await readlink(current).catch(() => null);
  await mkdir(release);
  created = true;
  await cp(source, release, { recursive: true });
  if (previous) {
    // 保留旧版本的哈希资源，使已打开页面的延迟加载继续可用。
    await cp(
      path.resolve(root, previous, "assets"),
      path.join(release, "assets"),
      {
        recursive: true,
        force: false,
      },
    ).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
    });
  }
  await symlink(path.relative(root, release), next);
  await rename(next, current);
  published = true;
  console.log(
    module +
      " frontend published: " +
      version +
      (previous ? " (previous " + previous + ")" : ""),
  );
} finally {
  await rm(next, { force: true });
  if (created && !published)
    await rm(release, { recursive: true, force: true });
  await rm(lock, { recursive: true, force: true });
}
