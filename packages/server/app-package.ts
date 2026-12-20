import { createHash, createPublicKey, sign, verify } from "node:crypto";
import { z } from "zod";
import { assert } from "./core.ts";
import type { AppPackage } from "../contracts/apps.ts";

const key = z.string().regex(/^[a-z][a-z0-9-]{0,29}$/);
const version = z.string().regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
const relativePath = z
  .string()
  .max(180)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/)
  .refine(
    (p) =>
      p.split("/").every((v) => v && v !== "." && v !== "..") &&
      !p.split("/").some((v) => v.startsWith(".")),
  );
export const appManifestSchema = z
  .object({
    contract: z.literal(1),
    id: z.string().regex(/^[a-z][a-z0-9-]{1,29}\.[a-z][a-z0-9-]{0,29}$/),
    version,
    name: z.string().trim().min(1).max(40),
    description: z.string().trim().min(1).max(240),
    category: z.string().trim().min(1).max(30),
    icon: z.string().max(40),
    color: z.string().regex(/^#[0-9a-f]{6}$/i),
    roles: z
      .record(
        key,
        z
          .object({
            name: z.string().min(1).max(40),
            description: z.string().min(1).max(240),
            permissions: z.array(key).min(1).max(40),
          })
          .strict(),
      )
      .refine((v) => Object.keys(v).length > 0 && Object.keys(v).length <= 12),
    default_role: key,
    runtime: z
      .object({
        api_key: key,
        entry: z.literal("server.cjs"),
        node: z.literal(24),
      })
      .strict(),
    web: z.object({ entry: z.literal("web/index.html") }).strict(),
    database: z
      .object({
        schema: z.literal("schema.sql"),
        migrations: z
          .array(z.object({ from: version, file: relativePath }).strict())
          .max(30),
      })
      .strict(),
    capabilities: z
      .array(z.enum(["directory", "files", "app-directory"]))
      .max(3),
    extensions: z
      .array(
        z
          .object({
            id: key,
            name: z.string().min(1).max(40),
            description: z.string().min(1).max(200),
            role: key,
            role_label: z.string().min(1).max(40),
          })
          .strict(),
      )
      .max(3),
    departure: z
      .array(
        z
          .object({
            path: z
              .string()
              .regex(/^(?!\/|.*(?:\.\.|:\/\/)).*$/)
              .max(200),
            label: z.string().max(60),
            note: z.string().max(200),
          })
          .strict(),
      )
      .max(10),
    release_notes: z.string().trim().min(1).max(6000),
    support_until: z.iso.date(),
  })
  .strict()
  .superRefine((m, ctx) => {
    if (!Object.hasOwn(m.roles, m.default_role))
      ctx.addIssue({ code: "custom", message: "默认岗位不存在" });
    if (
      new Set(m.extensions.map((e) => e.id)).size !== m.extensions.length ||
      m.extensions.some((e) => Object.hasOwn(m.roles, e.role))
    )
      ctx.addIssue({ code: "custom", message: "产品扩展与业务岗位必须分开" });
    if (
      ["platform", "team", "gateway", "operations", "marketplace"].includes(
        m.runtime.api_key,
      )
    )
      ctx.addIssue({ code: "custom", message: "应用不能使用平台保留地址" });
    if (
      new Set(m.database.migrations.map((e) => e.from)).size !==
      m.database.migrations.length
    )
      ctx.addIssue({ code: "custom", message: "迁移起始版本重复" });
  });
const packageSchema = z
  .object({
    format: z.literal("oa-app/1"),
    manifest: appManifestSchema,
    files: z.record(
      relativePath,
      z
        .string()
        .max(45 * 1024 * 1024)
        .refine(
          (v) =>
            v.length % 4 === 0 &&
            !/[^A-Za-z0-9+/=]/.test(v) &&
            Buffer.from(v, "base64").toString("base64") === v,
        ),
    ),
    key_id: z.uuid(),
    signature: z.string().max(200),
  })
  .strict();
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object")
    return (
      "{" +
      Object.keys(value)
        .sort()
        .map(
          (k) =>
            JSON.stringify(k) +
            ":" +
            canonical((value as Record<string, unknown>)[k]),
        )
        .join(",") +
      "}"
    );
  return JSON.stringify(value);
}
export const sha256 = (bytes: Buffer | string) =>
  createHash("sha256").update(bytes).digest("hex");
export function packagePayload(p: Omit<AppPackage, "signature">) {
  return canonical({
    format: p.format,
    manifest: p.manifest,
    key_id: p.key_id,
    files: Object.fromEntries(
      Object.entries(p.files).map(([name, value]) => [
        name,
        sha256(Buffer.from(value, "base64")),
      ]),
    ),
  });
}
export function signPackage(
  p: Omit<AppPackage, "signature">,
  privateKey: string,
): AppPackage {
  return {
    ...p,
    signature: sign(null, Buffer.from(packagePayload(p)), privateKey).toString(
      "base64",
    ),
  };
}
export function verifyPackage(value: unknown, publicKey: string) {
  const p = packageSchema.parse(value);
  const files = Object.entries(p.files);
  assert(files.length > 2 && files.length <= 4000, "发布包文件数量超出限制");
  let total = 0;
  for (const [name, encoded] of files) {
    assert(
      name !== "runner.cjs" && !name.startsWith("sdk/"),
      "发布包不能覆盖运行框架文件",
    );
    assert(
      !/(?:^|\/)(?:node_modules|\.env|id_rsa|id_ed25519)(?:\/|$)|\.(?:pem|key|p12|pfx)$/i.test(
        name,
      ),
      "发布包不能包含依赖目录或密钥",
    );
    const size = Buffer.byteLength(encoded, "base64");
    assert(size <= 32 * 1024 * 1024, "单个发布文件超过 32 MB");
    total += size;
  }
  assert(total <= 128 * 1024 * 1024, "发布包展开后超过 128 MB");
  // A file name must not also be used as a directory ("x" and "x/y"), or the
  // package cannot be unpacked. Compare case-insensitively because macOS
  // development disks are case-insensitive.
  const fileNames = new Set(files.map(([name]) => name.toLowerCase()));
  assert(fileNames.size === files.length, "发布包含有仅大小写不同的重复文件");
  for (const [name] of files) {
    const parts = name.toLowerCase().split("/");
    for (let i = 1; i < parts.length; i++)
      assert(
        !fileNames.has(parts.slice(0, i).join("/")),
        "发布包中的文件不能与目录同名：" + parts.slice(0, i).join("/"),
      );
  }
  for (const name of [
    p.manifest.runtime.entry,
    p.manifest.web.entry,
    p.manifest.database.schema,
    ...p.manifest.database.migrations.map((m) => m.file),
  ])
    assert(Object.hasOwn(p.files, name), "发布包缺少文件：" + name);
  const publicObject = createPublicKey(publicKey);
  assert(
    publicObject.asymmetricKeyType === "ed25519",
    "签名密钥必须为 Ed25519",
  );
  assert(
    verify(
      null,
      Buffer.from(packagePayload(p)),
      publicObject,
      Buffer.from(p.signature, "base64"),
    ),
    "发布包签名校验失败",
    400,
  );
  return { package: p, digest: sha256(packagePayload(p)), bytes: total };
}
