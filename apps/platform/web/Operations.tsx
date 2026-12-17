import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import type { ProductCapability } from "../../../packages/contracts/modules";
import { api } from "../../../packages/web/api";
import { moduleIcon } from "../../../packages/web/ModuleIcon";
import { Button, Empty } from "../../../packages/web/ui";
import { Pagination } from "../../../packages/web/Pagination";
import "./operations/styles.css";

const pages = import.meta.glob<{
  default: React.ComponentType<{ entry: ProductCapability }>;
}>("./operations/*.tsx");
const components = Object.fromEntries(
  Object.entries(pages).map(([path, load]) => [
    path.split("/").pop()!.replace(".tsx", ""),
    lazy(load),
  ]),
);
export function OperationsPage({ entry }: { entry: ProductCapability }) {
  const Page = components[entry.module!];
  return Page ? (
    <Suspense fallback={<div className="oa-loading">正在加载应用…</div>}>
      <Page entry={entry} />
    </Suspense>
  ) : (
    <Empty>此运维应用尚未部署</Empty>
  );
}
export const opsApi = (module: string, path: string) =>
  api("platform", `/operations/${module}${path}`);
export function useOpsResource(path: string) {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  const sequence = useRef(0);
  async function refresh() {
    const n = ++sequence.current;
    try {
      const value = await api("platform", "/operations/" + path);
      if (n === sequence.current) {
        setData(value);
        setError("");
      }
    } catch (e) {
      if (n === sequence.current) {
        setError((e as Error).message);
        setData(null);
      }
    } finally {
      if (n === sequence.current) setLoading(false);
    }
  }
  useEffect(() => {
    setData(null);
    setLoading(true);
    void refresh();
    return () => {
      ++sequence.current;
    };
  }, [path]);
  return { data, error, loading, refresh };
}
export function ResourceState({
  state,
}: {
  state: ReturnType<typeof useOpsResource>;
}) {
  if (state.loading) return <div className="oa-loading">正在加载…</div>;
  return state.error ? (
    <div className="oa-error" role="alert">
      {state.error}{" "}
      <Button secondary onClick={state.refresh}>
        重试
      </Button>
    </div>
  ) : null;
}
export function useOpsFilters(defaults: Record<string, string>) {
  const read = () =>
    Object.fromEntries(
      Object.entries(defaults).map(([k, v]) => [
        k,
        new URLSearchParams(location.search).get(k) || v,
      ]),
    );
  const [filters, setFilters] = useState(read);
  useEffect(() => {
    const changed = () => setFilters(read());
    window.addEventListener("popstate", changed);
    return () => window.removeEventListener("popstate", changed);
  }, []);
  const update = (next: Record<string, string>) => {
    const result = { ...filters, page: "1", ...next };
    setFilters(result);
    const url = new URL(location.href);
    url.search = new URLSearchParams(result).toString();
    history.pushState(null, "", url);
  };
  return { filters, update, query: new URLSearchParams(filters).toString() };
}
export function ResultPages({
  data,
  onChange,
}: {
  data: any;
  onChange: (page: number) => void;
}) {
  return data ? (
    <Pagination
      page={data.page}
      pages={data.pages}
      total={data.total}
      onChange={onChange}
    />
  ) : null;
}
export const opsDate = (value?: string) =>
  value ? value.replace("T", " ").slice(0, 19) : "—";
export const monitorDate = (value?: string) =>
  value
    ? new Date(value.replace(" ", "T") + "Z").toLocaleString("zh-CN", {
        hour12: false,
      })
    : "—";
export function OperationsHome({ entries }: { entries: ProductCapability[] }) {
  const [summaries, setSummaries] = useState<Record<string, any>>({});
  const key = entries.map((e) => e.id).join(",");
  useEffect(() => {
    let alive = true;
    const refresh = () =>
      Promise.all(
        entries
          .filter((e) => e.runtime === "platform")
          .map(async (e) => {
            try {
              return [e.id, await opsApi(e.module!, "/summary")];
            } catch {
              return [e.id, { status: "unknown", text: "暂时无法获取摘要" }];
            }
          }),
      ).then((values) => {
        if (alive) setSummaries(Object.fromEntries(values));
      });
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 30000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [key]);
  const issues = entries.filter((e) =>
    ["attention", "unknown"].includes(summaries[e.id]?.status),
  );
  return (
    <>
      <div className="oa-page-heading">
        <div>
          <h1>运维工作台</h1>
          <p className="oa-page-description">系统运行与服务管理</p>
        </div>
        <span className="oa-muted">
          {new Date().toLocaleDateString("zh-CN", {
            month: "long",
            day: "numeric",
            weekday: "long",
          })}
        </span>
      </div>
      {!!issues.length && (
        <section className="oa-panel ops-attention">
          <h2>需要关注</h2>
          {issues.map((e) => (
            <a key={e.id} href={e.path}>
              <strong>{e.name}</strong>
              <span>{summaries[e.id].text}</span>
              <ArrowUpRight size={16} />
            </a>
          ))}
        </section>
      )}
      <div className="oa-cards ops-cards">
        {entries.map((entry) => {
          const Icon = moduleIcon(entry.icon || "");
          return (
            <a className="oa-module-card" key={entry.id} href={entry.path}>
              <div
                className="oa-module-icon"
                style={{
                  color: entry.color,
                  background: (entry.color || "#2563eb") + "0f",
                }}
              >
                <Icon size={25} />
              </div>
              <h2>{entry.name}</h2>
              <p>{entry.description}</p>
              {summaries[entry.id] && (
                <span className="ops-card-summary">
                  {summaries[entry.id].text}
                </span>
              )}
              <footer>
                <span>{entry.role_label || "进入应用"}</span>
                <ArrowUpRight size={17} />
              </footer>
            </a>
          );
        })}
      </div>
      {!entries.length && <Empty>尚未分配运维应用，请联系运维管理员</Empty>}
    </>
  );
}
export function AuditPanel({ module }: { module: string }) {
  const [page, setPage] = useState(1),
    [search, setSearch] = useState("");
  const state = useOpsResource(
      `${module}/audit?page=${page}&q=${encodeURIComponent(search)}`,
    ),
    data = state.data;
  return (
    <>
      <div className="ops-filter">
        <input
          aria-label="搜索操作记录"
          placeholder="搜索对象、操作或原因"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
      </div>
      <ResourceState state={state} />
      {data && (
        <>
          <div className="oa-panel ops-table">
            <table className="oa-table">
              <thead>
                <tr>
                  <th>操作时间</th>
                  <th>操作人</th>
                  <th>操作</th>
                  <th>对象</th>
                  <th>原因与变更</th>
                  <th>结果</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((a: any) => (
                  <tr key={a.id}>
                    <td>{opsDate(a.created_at)}</td>
                    <td>{a.actor_name || "—"}</td>
                    <td>{a.action}</td>
                    <td>{a.target || "—"}</td>
                    <td className="ops-audit-detail">
                      {a.reason || "—"}
                      {a.detail?.before && (
                        <small>
                          {a.detail.before.status !== a.detail.after.status && (
                            <>
                              状态：{a.detail.before.status} →{" "}
                              {a.detail.after.status}
                              <br />
                            </>
                          )}
                          {a.detail.before.applications.join(",") !==
                            a.detail.after.applications.join(",") && (
                            <>
                              应用：
                              {a.detail.before.applications.join("、") ||
                                "无"}{" "}
                              → {a.detail.after.applications.join("、") || "无"}
                            </>
                          )}
                        </small>
                      )}
                      {a.detail?.sessions !== undefined && (
                        <small>撤销 {a.detail.sessions} 个会话</small>
                      )}
                    </td>
                    <td>{a.result === "success" ? "成功" : "失败"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!data.items.length && <Empty>暂无操作记录</Empty>}
          </div>
          <ResultPages data={data} onChange={setPage} />
        </>
      )}
    </>
  );
}
