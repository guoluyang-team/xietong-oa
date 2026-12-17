import "dotenv/config";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { operationsModules } from "./operations-registry.ts";
import {
  envName,
  productEntryPath,
  productCapabilityId,
  type ModuleManifest,
  type ProductCapability,
} from "../contracts/modules.ts";

const key = z.string().regex(/^[a-z][a-z0-9_-]{0,29}$/);
const manifestSchema = z
  .object({
    contract_version: z.literal(3),
    id: key,
    name: z.string().min(1).max(40),
    description: z.string().max(160),
    path: z.string(),
    color: z.string().regex(/^#[0-9a-f]{6}$/i),
    icon: z.string().max(40),
    order: z.number().int(),
    service_port: z.number().int().min(1024).max(65535),
    web_port: z.number().int().min(1024).max(65535),
    default_role: key,
    capabilities: z.array(z.enum(["directory", "files", "app-directory"])),
    roles: z.record(key, z.string().min(1).max(40)),
    role_help: z.record(key, z.string().max(200)),
    product_entries: z.array(
      z
        .object({
          id: key,
          name: z.string().min(1).max(40),
          description: z.string().min(1).max(200),
          role: key,
          role_label: z.string().min(1).max(40),
        })
        .strict(),
    ),
    departure: z.array(
      z
        .object({
          path: z.string().regex(/^(?!\/|.*(?:\.\.|:\/\/)).*$/),
          label: z.string().max(60),
          note: z.string().max(200),
        })
        .strict(),
    ),
  })
  .strict()
  .superRefine((m, ctx) => {
    if (
      [
        "team",
        "platform",
        "gateway",
        "extensions",
        "operations",
        "api",
      ].includes(m.id) ||
      m.path !== `/${m.id}/`
    )
      ctx.addIssue({ code: "custom", message: "应用地址或标识无效" });
    if (
      new Set(m.product_entries.map((e) => e.id)).size !==
        m.product_entries.length ||
      m.product_entries.some((e) => Object.hasOwn(m.roles, e.role))
    )
      ctx.addIssue({
        code: "custom",
        message: "产品入口重复或与团队应用角色冲突",
      });
    if (
      !Object.hasOwn(m.roles, m.default_role) ||
      Object.keys(m.roles).some(
        (r) => !Object.hasOwn(m.role_help, r) || !m.role_help[r],
      )
    )
      ctx.addIssue({ code: "custom", message: "角色声明不完整" });
  });

/** Installed public manifests contain no business implementation or database details. */
export function loadModuleCatalog(
  directory: string,
): Record<string, ModuleManifest> {
  const entries = readdirSync(directory)
    .filter((f) => f.endsWith(".json"))
    .map((file) => {
      const m = manifestSchema.parse(
        JSON.parse(readFileSync(path.join(directory, file), "utf8")),
      );
      if (file !== m.id + ".json") throw Error("应用声明文件名与标识不一致");
      return m;
    })
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  if (new Set(entries.map((m) => m.id)).size !== entries.length)
    throw Error("应用声明重复：id");
  const ports = entries.flatMap((m) => [m.service_port, m.web_port]);
  if (new Set(ports).size !== ports.length) throw Error("应用声明端口重复");
  if (ports.some((port) => [3001, 3002, 5173, 5181].includes(port)))
    throw Error("应用端口与平台保留端口冲突");
  return Object.assign(
    Object.create(null),
    Object.fromEntries(entries.map((m) => [m.id, m])),
  );
}
export const modules = loadModuleCatalog(
  process.env.OA_MODULE_CATALOG_DIR ||
    fileURLToPath(new URL("../contracts/manifests", import.meta.url)),
);
export const moduleIds = Object.keys(modules);
export const serviceIds = ["platform", ...moduleIds];
export function moduleUrl(module: string) {
  const manifest = modules[module];
  if (!manifest) throw Error("应用未安装");
  return (
    process.env["OA_" + envName(module) + "_URL"] ||
    `http://127.0.0.1:${manifest.service_port}`
  );
}

export const productEntries = Object.values(modules).flatMap((m) =>
  m.product_entries.map((entry) => ({
    ...entry,
    module: m.id,
    path: productEntryPath(m.id, entry.id),
    capability: productCapabilityId(m.id, entry.id),
  })),
);
export const productCapabilities: ProductCapability[] = [
  ...operationsModules.map((m) => ({
    id: m.capability,
    module: m.id,
    scope: m.scope,
    runtime: "platform" as const,
    name: m.name,
    description: m.description,
    path: `/operations/${m.id}/`,
    role_label: m.role_label,
    icon: m.icon,
    color: m.color,
  })),
  ...productEntries.map<ProductCapability>((e) => ({
    id: e.capability,
    scope: "system",
    runtime: "extension",
    module: e.module,
    name: e.name,
    description: e.description,
    path: e.path,
    role_label: e.role_label,
    icon: modules[e.module].icon,
    color: modules[e.module].color,
  })),
];
if (
  new Set(productCapabilities.map((c) => c.id)).size !==
  productCapabilities.length
)
  throw Error("运维应用授权标识重复");
