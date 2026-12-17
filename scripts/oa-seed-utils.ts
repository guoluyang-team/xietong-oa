import { createHash } from "node:crypto";
import { teamContext } from "../packages/server/team-context.ts";
export const stableId = (key: string) => {
  const h = createHash("sha256")
    .update("oa-seal-payment/" + teamContext().teamId + "/" + key)
    .digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
