/** Versioned marketplace contract. The official badge is publisher metadata only. */
export type AppRole = {
  name: string;
  description: string;
  permissions: string[];
};
export type AppManifest = {
  contract: 1;
  id: string;
  version: string;
  name: string;
  description: string;
  category: string;
  icon: string;
  color: string;
  roles: Record<string, AppRole>;
  default_role: string;
  runtime: { api_key: string; entry: "server.cjs"; node: 24 };
  web: { entry: "web/index.html" };
  database: {
    schema: "schema.sql";
    migrations: { from: string; file: string }[];
  };
  capabilities: ("directory" | "files" | "app-directory")[];
  extensions: {
    id: string;
    name: string;
    description: string;
    role: string;
    role_label: string;
  }[];
  departure: { path: string; label: string; note: string }[];
  release_notes: string;
  support_until: string;
};
export type AppPackage = {
  format: "oa-app/1";
  manifest: AppManifest;
  files: Record<string, string>;
  key_id: string;
  signature: string;
};
export type InstallationState =
  | "installing"
  | "ready"
  | "updating"
  | "clearing"
  | "cleared"
  | "uninstalling"
  | "failed"
  | "quarantined"
  | "removed";
export type AppOperation =
  "install" | "update" | "inspect" | "clear" | "uninstall" | "initialize";
export const operationLabels: Record<AppOperation, string> = {
  install: "安装",
  update: "更新",
  inspect: "检查数据",
  clear: "清空数据",
  uninstall: "卸载",
  initialize: "重新初始化",
};
export const installationLabels: Record<InstallationState, string> = {
  installing: "正在安装",
  ready: "已安装",
  updating: "正在更新",
  clearing: "正在清空",
  cleared: "已清空",
  uninstalling: "正在卸载",
  failed: "操作失败",
  quarantined: "已隔离",
  removed: "已卸载",
};
