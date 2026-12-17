/** Public metadata contract. Module identity and roles are data, never a platform enum. */
export type ModuleId = string;
export type ProductEntry = {
  id: string;
  name: string;
  description: string;
  role: string;
  role_label: string;
};
export type ProductCapability = {
  id: string;
  name: string;
  description: string;
  path: string;
  scope?: "system";
  runtime?: "platform" | "extension";
  module?: string;
  role_label?: string;
  icon?: string;
  color?: string;
};
export type OperationsManifest = {
  contract_version: 1;
  scope: "system";
  id: string;
  name: string;
  description: string;
  capability: string;
  role_label: string;
  icon: string;
  color: string;
  order: number;
};
export const productEntryPath = (module: string, entry: string) =>
  `/extensions/${module}/${entry}/`;
export const productCapabilityId = (module: string, entry: string) =>
  `${module}:${entry}`;
export type ModuleManifest = {
  contract_version: 3;
  id: string;
  name: string;
  description: string;
  path: string;
  color: string;
  icon: string;
  order: number;
  service_port: number;
  web_port: number;
  default_role: string;
  roles: Record<string, string>;
  role_help: Record<string, string>;
  product_entries: ProductEntry[];
  capabilities: ("directory" | "files" | "app-directory")[];
  departure: { path: string; label: string; note: string }[];
};
export const teamModule = {
  id: "team",
  name: "团队管理",
  description: "团队资料、成员邀请与岗位授权",
  path: "/team/",
  color: "#475569",
  icon: "Users",
  roles: { owner: "团队所有者", admin: "团队管理员", member: "团队成员" },
};
export const marketplaceModule = {
  id: "marketplace",
  name: "应用市场",
  description: "发现、安装和管理团队需要的应用",
  path: "/marketplace/",
  color: "#2563eb",
  icon: "Store",
  roles: { owner: "团队所有者", admin: "团队管理员", member: "团队成员" },
};
export type Person = {
  id: string;
  name: string;
  email: string;
  title: string;
  color: string;
  active: number;
  role: string;
};

export const envName = (name: string) =>
  name.toUpperCase().replaceAll("-", "_");
