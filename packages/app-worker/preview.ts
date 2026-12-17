import { execFile } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { assert } from "../server/core.ts";
const execute = promisify(execFile);
let active = 0;
/** A separate disposable converter receives bytes, never an app's database credentials or host paths. */
export async function convertOffice(extension: string, bytes: Buffer) {
  assert(
    [".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx"].includes(extension),
    "不支持此预览格式",
    400,
  );
  assert(active < 2, "预览服务正忙，请稍后重试", 503);
  active++;
  const directory = await realpath(
    await mkdtemp(
      path.join(
        process.platform === "darwin" ? "/private/tmp" : tmpdir(),
        "oa-preview-",
      ),
    ),
  );
  try {
    const input = path.join(directory, "input" + extension);
    await writeFile(input, bytes);
    if (
      process.platform === "darwin" &&
      process.env.NODE_ENV !== "production"
    ) {
      assert(process.env.LIBREOFFICE_BIN, "预览转换服务未配置", 503);
      const binary = await realpath(process.env.LIBREOFFICE_BIN),
        quote = JSON.stringify;
      const ancestors = [];
      for (
        let parent = path.dirname(directory);
        parent !== "/";
        parent = path.dirname(parent)
      )
        ancestors.push(parent);
      const profile = `(version 1)\n(deny default)\n(allow process* sysctl-read mach-lookup ipc-posix* ipc-sysv* signal system-info)\n(allow file-read*)\n(allow file-issue-extension (subpath "/Applications/LibreOffice.app"))\n(deny file-read-data (require-all (require-any (subpath "/Users") (subpath "/Volumes") (subpath "/private/var") (subpath "/private/tmp")) (require-not (subpath ${quote(directory)})) (require-not (subpath "/private/var/db/timezone")) ${ancestors.map((p) => `(require-not (literal ${quote(p)}))`).join(" ")}))\n(allow file-write* (subpath ${quote(directory)}) (literal "/dev/null"))\n(allow network* (local unix-socket (subpath ${quote(directory)})) (remote unix-socket (subpath ${quote(directory)})))`;
      const policy = path.join(directory, "converter.sb");
      await writeFile(policy, profile);
      const converted = await execute(
        "/usr/bin/sandbox-exec",
        [
          "-f",
          policy,
          binary,
          "-env:OSL_SOCKET_PATH=" + directory,
          "-env:UserInstallation=file://" + directory + "/profile",
          "--headless",
          "--convert-to",
          "pdf",
          "--outdir",
          directory,
          input,
        ],
        {
          cwd: directory,
          env: {
            HOME: directory,
            TMPDIR: directory + "/",
            PATH: "/usr/bin:/bin",
            LANG: "zh_CN.UTF-8",
            SAL_USE_VCLPLUGIN: "svp",
          },
          timeout: 60000,
          maxBuffer: 1024 * 1024,
        },
      );
      try {
        await readFile(path.join(directory, "input.pdf"));
      } catch {
        throw new Error(
          "Office 转换失败：" + converted.stdout + converted.stderr,
        );
      }
    } else {
      const image = process.env.OA_APP_CONVERTER_IMAGE;
      assert(
        image && /@sha256:[a-f0-9]{64}$/.test(image),
        "预览转换容器未配置",
        503,
      );
      await execute(
        process.env.OA_DOCKER_BIN || "docker",
        [
          "run",
          "--rm",
          "--network",
          "none",
          "--read-only",
          "--cap-drop=ALL",
          "--security-opt=no-new-privileges",
          "--runtime",
          process.env.OA_APP_SANDBOX_RUNTIME || "runsc",
          "--memory",
          "512m",
          "--cpus",
          "1",
          "--pids-limit",
          "64",
          "--tmpfs",
          "/tmp:rw,noexec,nosuid,size=128m",
          "--mount",
          `type=bind,src=${directory},dst=/convert`,
          image,
          "libreoffice",
          "-env:UserInstallation=file:///tmp/profile",
          "--headless",
          "--convert-to",
          "pdf",
          "--outdir",
          "/convert",
          "/convert/input" + extension,
        ],
        { timeout: 60000, maxBuffer: 1024 * 1024 },
      );
    }
    const result = await readFile(path.join(directory, "input.pdf"));
    assert(
      result.subarray(0, 5).toString() === "%PDF-",
      "预览转换未产生有效 PDF",
      503,
    );
    return result;
  } finally {
    active--;
    await rm(directory, { recursive: true, force: true });
  }
}
