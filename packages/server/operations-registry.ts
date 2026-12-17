import "dotenv/config";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { OperationsManifest } from "../contracts/modules.ts";

const schema = z
  .object({
    contract_version: z.literal(1),
    scope: z.literal("system"),
    id: z.string().regex(/^[a-z][a-z0-9-]{0,29}$/),
    name: z.string().min(1).max(40),
    description: z.string().min(1).max(160),
    capability: z.string().regex(/^[a-z][a-z0-9_:-]{0,63}$/),
    role_label: z.string().min(1).max(40),
    icon: z.string().min(1).max(40),
    color: z.string().regex(/^#[0-9a-f]{6}$/i),
    order: z.number().int(),
  })
  .strict();
export function loadOperationsCatalog(directory: string): OperationsManifest[] {
  const catalog = readdirSync(directory)
    .filter((f) => f.endsWith(".json"))
    .map((file) => {
      const entry = schema.parse(
        JSON.parse(readFileSync(path.join(directory, file), "utf8")),
      );
      if (file !== entry.id + ".json")
        throw Error("运维声明文件名与标识不一致");
      return entry;
    })
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  if (new Set(catalog.map((m) => m.capability)).size !== catalog.length)
    throw Error("运维授权标识重复");
  return catalog;
}
export const operationsModules = loadOperationsCatalog(
  process.env.OA_OPERATIONS_CATALOG_DIR ||
    fileURLToPath(new URL("../contracts/operations", import.meta.url)),
);
