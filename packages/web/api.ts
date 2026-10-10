import { Capacitor } from "@capacitor/core";
export const native = Capacitor.isNativePlatform();
export let API_BASE = (
  import.meta.env.VITE_API_BASE ||
  (native ? localStorage.getItem("oa_server") : "") ||
  ""
).replace(/\/$/, "");
export function configureServer(value: string) {
  const u = new URL(value);
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.pathname !== "/" ||
    u.search ||
    u.hash
  )
    throw new Error("请输入公司的 HTTPS 系统地址");
  API_BASE = u.origin;
  localStorage.setItem("oa_server", u.origin);
}
export const href = (module = "platform", tail = "") =>
  native
    ? (module === "platform"
        ? "/index.html#/"
        : "/" + module + "/index.html#/") + tail
    : (module === "platform" ? "/" : "/" + module + "/") + tail;
export const url = (module: string, path: string) =>
  API_BASE + "/api/" + module + "/v1" + path;
export async function api<T = any>(
  module: string,
  path: string,
  options: RequestInit = {},
): Promise<T> {
  if (native && !API_BASE)
    throw Object.assign(new Error("请设置系统服务器地址"), { status: 401 });
  const response = await fetch(url(module, path), {
    ...options,
    credentials: "include",
    headers: {
      ...(native ? { "X-OA-Client": "native" } : {}),
      ...(options.body instanceof FormData
        ? {}
        : { "Content-Type": "application/json" }),
      ...options.headers,
    },
  });
  if (!response.ok) {
    const data = await response
      .json()
      .catch(() => ({ error: "服务暂时不可用" }));
    throw Object.assign(new Error(data.error || "操作失败"), {
      status: response.status,
    });
  }
  return response.json();
}
export const mutate = (
  module: string,
  path: string,
  data: any = {},
  method = "POST",
  headers: Record<string, string> = {},
) =>
  api(module, path, {
    method,
    headers,
    body: data instanceof FormData ? data : JSON.stringify(data),
  });
export const today = () =>
  new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
export const dateLabel = (v?: string) =>
  v ? v.slice(0, 16).replace("T", " ") : "—";
export const bytes = (v: number) =>
  v < 1024
    ? v + " B"
    : v < 1048576
      ? (v / 1024).toFixed(1) + " KB"
      : (v / 1048576).toFixed(1) + " MB";
export const amount = (v: string | number) =>
  Number(v).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
