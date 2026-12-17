import { currentTeamId } from "./team-navigation";
import { uploadRequest } from "./upload";
export { currentTeamId, teamHome } from "./team-navigation";
export const API_BASE = (import.meta.env.VITE_API_BASE || "").replace(
  /\/$/,
  "",
);
export const href = (module = "platform", tail = "") =>
  (currentTeamId ? `/t/${currentTeamId}/` : "/") +
  (module === "platform" ? "" : module + "/") +
  tail;
const apiScopes = new Map<string, (path: string) => string>();
/** A module may bind its own product entry requests before rendering. */
export function configureApiScope(
  module: string,
  resolve: (path: string) => string,
) {
  apiScopes.set(module, resolve);
}
export const url = (module: string, path: string) =>
  API_BASE +
  "/api/" +
  module +
  "/v1" +
  (apiScopes.get(module)?.(path) ??
    (module === "platform" ? "" : `/teams/${currentTeamId || "missing"}`)) +
  path;
const sessionChangeKey = "oa-session-change";
export function onSessionChange(refresh: () => void) {
  const changed = (event: StorageEvent) => {
    if (event.key === sessionChangeKey) refresh();
  };
  window.addEventListener("storage", changed);
  return () => window.removeEventListener("storage", changed);
}
export async function api<T = any>(
  module: string,
  path: string,
  options: RequestInit = {},
): Promise<T> {
  if (options.body instanceof FormData)
    return uploadRequest<T>(url(module, path), options);
  const response = await fetch(url(module, path), {
    ...options,
    credentials: "include",
    headers: {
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
  const data = await response.json();
  if (module === "platform" && ["/auth/login", "/auth/logout"].includes(path)) {
    // Other open applications must discard the previous account's page state.
    try {
      localStorage.setItem(sessionChangeKey, crypto.randomUUID());
    } catch {
      // Focus and periodic refresh remain available when storage is disabled.
    }
  }
  return data;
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

export async function platformBootstrap() {
  const global = await api("platform", "/bootstrap");
  if (!currentTeamId) return global;
  const scoped = await api("platform", `/teams/${currentTeamId}/bootstrap`);
  return { ...global, ...scoped };
}
