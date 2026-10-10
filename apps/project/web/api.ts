import { api as moduleApi, API_BASE } from "../../../packages/web/api";
export { API_BASE, configureServer } from "../../../packages/web/api";
export const api = <T = any>(path: string, options: RequestInit = {}) =>
  moduleApi<T>(
    path.startsWith("/auth/") ? "platform" : "project",
    path,
    options,
  );
export const post = (path: string, data: any = {}) =>
  api(path, { method: "POST", body: JSON.stringify(data) });
export const fileURL = (
  id: string,
  version?: string,
  download = false,
  preview = false,
) =>
  `${API_BASE}/api/project/v1/files/${id}/content?${new URLSearchParams({ ...(version ? { version } : {}), ...(download ? { download: "1" } : {}), ...(preview ? { preview: "1" } : {}) })}`;
export const today = () =>
  new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
export const dateLabel = (value: string | null | undefined) =>
  value
    ? new Date(value.slice(0, 10) + "T12:00:00").toLocaleDateString("zh-CN", {
        month: "numeric",
        day: "numeric",
      })
    : "未设置";
export const relativeTime = (value: string) => {
  const ms =
    Date.now() - new Date(value.replace(" ", "T") + "+08:00").getTime();
  return ms < 60000
    ? "刚刚"
    : ms < 3600000
      ? `${Math.floor(ms / 60000)} 分钟前`
      : ms < 86400000
        ? `${Math.floor(ms / 3600000)} 小时前`
        : dateLabel(value);
};
export const isOpen = (t: { status: string }) =>
  !["done", "cancelled"].includes(t.status);
export const overdue = (t: { status: string; due_date: string | null }) =>
  isOpen(t) && !!t.due_date && t.due_date < today();
export const bytes = (size: number) =>
  size < 1024
    ? size + " B"
    : size < 1048576
      ? (size / 1024).toFixed(1) + " KB"
      : (size / 1048576).toFixed(1) + " MB";
