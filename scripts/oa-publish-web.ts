import {
  mkdir,
  cp,
  symlink,
  rename,
  readlink,
  access,
  rm,
} from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
const modules = [
  "platform",
  "project",
  "library",
  "notices",
  "finance",
  "task-center",
];
const module = process.argv[2],
  version = process.argv[3] || new Date().toISOString().replace(/[:.]/g, "-");
if (!module || !modules.includes(module) || !/^[a-zA-Z0-9._-]+$/.test(version))
  throw new Error("用法：npm run web:publish -- finance 1.0.0");
const root = path.resolve(process.env.OA_WEB_RELEASE_ROOT || "deploy/web"),
  source = path.resolve(process.env.OA_WEB_BUILD_ROOT || "dist/web", module),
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
