import { useEffect, useState } from "react";
import type { ProductCapability } from "../../../../packages/contracts/modules";
import { PageHeading, SectionNav } from "../../../../packages/web/AppShell";
import { Button, Empty, Modal } from "../../../../packages/web/ui";
import { mutate } from "../../../../packages/web/api";
import {
  AuditPanel,
  monitorDate,
  ResourceState,
  ResultPages,
  useOpsFilters,
  useOpsResource,
} from "../Operations";
const labels: Record<string, string> = {
  healthy: "正常",
  unhealthy: "异常",
  unknown: "待检查",
};
function Status({ value }: { value: string }) {
  return (
    <span className={"ops-status ops-status-" + value}>{labels[value]}</span>
  );
}
export default function Monitor({ entry }: { entry: ProductCapability }) {
  const state = useOpsResource(`${entry.module}/overview`),
    data = state.data;
  const { filters, update } = useOpsFilters({
    section: "services",
    status: "all",
  });
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [selected, setSelected] = useState<any>(null);
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void state.refresh();
    }, 30000);
    return () => clearInterval(timer);
  }, []);
  const checks = (data?.checks || []).filter(
    (c: any) =>
      (filters.section === "services"
        ? c.kind === "service"
        : c.kind === "dependency") &&
      (filters.status === "all" || c.status === filters.status),
  );
  return (
    <>
      <PageHeading
        title={entry.name}
        description={entry.description}
        actions={
          <Button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await mutate("platform", `/operations/${entry.module}/check`);
                await state.refresh();
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "正在检查…" : "立即检查"}
          </Button>
        }
      />
      {error && (
        <div className="oa-error" role="alert">
          {error}
        </div>
      )}
      <SectionNav
        items={[
          { id: "services", label: "服务状态" },
          { id: "dependencies", label: "基础依赖" },
          { id: "alerts", label: "告警记录" },
          { id: "audit", label: "检查记录" },
        ]}
        value={filters.section}
        onChange={(section) => update({ section, status: "all" })}
      />
      {filters.section === "audit" ? (
        <AuditPanel module={entry.module!} />
      ) : filters.section === "alerts" ? (
        <Alerts module={entry.module!} />
      ) : (
        <>
          <div className="ops-filter">
            <select
              aria-label="检查状态"
              value={filters.status}
              onChange={(e) => update({ status: e.target.value })}
            >
              <option value="all">全部状态</option>
              {Object.entries(labels).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <span className="oa-muted">
              {data
                ? `每 ${Math.round(data.interval_ms / 1000)} 秒检查 · 超过 ${Math.round(data.stale_after_ms / 60000)} 分钟未更新标为待检查`
                : "正在获取采集配置"}
            </span>
          </div>
          <ResourceState state={state} />
          {data && (
            <>
              <div className="oa-panel ops-table">
                <table className="oa-table">
                  <thead>
                    <tr>
                      <th>
                        {filters.section === "services" ? "服务" : "检查项"}
                      </th>
                      <th>状态</th>
                      {filters.section === "services" && (
                        <>
                          <th>版本</th>
                          <th>探针耗时</th>
                          <th>请求 / 服务错误</th>
                        </>
                      )}
                      <th>检查结果</th>
                      <th>最后检查</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {checks.map((c: any) => (
                      <tr key={c.id}>
                        <td>{c.name}</td>
                        <td>
                          <Status value={c.status} />
                        </td>
                        {filters.section === "services" && (
                          <>
                            <td>{c.metrics?.version || "—"}</td>
                            <td>
                              {c.metrics?.probe_ms === undefined
                                ? "—"
                                : c.metrics.probe_ms + " ms"}
                            </td>
                            <td>
                              {c.metrics?.requests === undefined
                                ? "—"
                                : `${c.metrics.requests} / ${c.metrics.server_errors}`}
                            </td>
                          </>
                        )}
                        <td>{c.detail}</td>
                        <td>{monitorDate(c.checked_at)}</td>
                        <td>
                          <button
                            className="oa-text-link"
                            onClick={() => setSelected(c)}
                          >
                            历史
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!checks.length && <Empty>没有符合条件的检查项</Empty>}
              </div>
              {filters.section === "services" && (
                <p className="oa-muted">
                  请求统计覆盖最近五分钟；网关和各服务分别统计，不叠加计算。服务错误指
                  5xx 响应。
                </p>
              )}
            </>
          )}
        </>
      )}
      {selected && (
        <History
          module={entry.module!}
          check={selected}
          onClose={() => setSelected(null)}
        />
      )}
    </>
  );
}
function Alerts({ module }: { module: string }) {
  const [page, setPage] = useState(1),
    [filter, setFilter] = useState("all"),
    state = useOpsResource(`${module}/alerts?page=${page}&state=${filter}`),
    data = state.data;
  return (
    <>
      <div className="ops-filter">
        <select
          aria-label="告警状态"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="all">全部告警</option>
          <option value="open">尚未恢复</option>
          <option value="resolved">已恢复</option>
        </select>
        <Button secondary onClick={state.refresh}>
          刷新
        </Button>
      </div>
      <ResourceState state={state} />
      {data && (
        <>
          <div className="oa-panel ops-table">
            <table className="oa-table">
              <thead>
                <tr>
                  <th>检查项</th>
                  <th>异常说明</th>
                  <th>开始时间</th>
                  <th>恢复时间</th>
                  <th>状态</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((a: any) => (
                  <tr key={a.id}>
                    <td>{a.name}</td>
                    <td>{a.detail}</td>
                    <td>{monitorDate(a.opened_at)}</td>
                    <td>{monitorDate(a.resolved_at)}</td>
                    <td>{a.resolved_at ? "已恢复" : "尚未恢复"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!data.items.length && <Empty>暂无符合条件的告警</Empty>}
          </div>
          <ResultPages data={data} onChange={setPage} />
        </>
      )}
    </>
  );
}
function History({
  module,
  check,
  onClose,
}: {
  module: string;
  check: any;
  onClose: () => void;
}) {
  const [hours, setHours] = useState("24"),
    state = useOpsResource(
      `${module}/history?check=${encodeURIComponent(check.id)}&hours=${hours}`,
    ),
    items = state.data?.items || [];
  const measured = items.filter(
    (s: any) => typeof s.metrics.probe_ms === "number",
  );
  const maximum = Math.max(1, ...measured.map((s: any) => s.metrics.probe_ms));
  const first = measured[0]
      ? Date.parse(measured[0].checked_at.replace(" ", "T") + "Z")
      : 0,
    last = measured.length
      ? Date.parse(measured.at(-1).checked_at.replace(" ", "T") + "Z")
      : 1;
  const points = measured.map((s: any) => [
    60 +
      ((Date.parse(s.checked_at.replace(" ", "T") + "Z") - first) /
        Math.max(1, last - first)) *
        800,
    140 - (s.metrics.probe_ms / maximum) * 110,
  ]);
  return (
    <Modal title={check.name + " · 检查历史"} wide onClose={onClose}>
      <div className="ops-filter">
        <select
          aria-label="历史范围"
          value={hours}
          onChange={(e) => setHours(e.target.value)}
        >
          <option value="1">最近一小时</option>
          <option value="24">最近 24 小时</option>
          <option value="168">最近七天</option>
        </select>
        <span className="oa-muted">
          {hours === "168" ? "每小时最后一次检查" : "每分钟最后一次检查"} · 共{" "}
          {items.length} 个采样
        </span>
      </div>
      <ResourceState state={state} />
      {measured.length > 0 && (
        <>
          <svg
            className="ops-chart"
            viewBox="0 0 940 180"
            role="img"
            aria-label="探针耗时趋势，单位毫秒"
          >
            <title>探针耗时趋势，单位毫秒</title>
            <path d="M60 20 V140 H880" fill="none" stroke="#cbd5e1" />
            <text x="8" y="30" fontSize="12">
              {maximum} ms
            </text>
            <text x="26" y="145" fontSize="12">
              0
            </text>
            <polyline
              points={points.map((p: number[]) => p.join(",")).join(" ")}
              fill="none"
              stroke="#2563eb"
              strokeWidth="2"
            />
            {points.length === 1 && (
              <circle
                cx={points[0][0]}
                cy={points[0][1]}
                r="4"
                fill="#2563eb"
              />
            )}
            <text x="60" y="167" fontSize="12">
              {monitorDate(measured[0].checked_at)}
            </text>
            <text x="880" y="167" textAnchor="end" fontSize="12">
              {monitorDate(measured.at(-1).checked_at)}
            </text>
          </svg>
          <p className="oa-muted">
            探针耗时包含服务检查及依赖连接检查，不代表业务请求耗时。
          </p>
        </>
      )}
      {!!items.length && (
        <div className="ops-history-table">
          <table className="oa-table">
            <thead>
              <tr>
                <th>检查时间</th>
                <th>状态</th>
                <th>结果</th>
                {check.kind === "service" && (
                  <>
                    <th>请求平均耗时</th>
                    <th>5xx 错误率</th>
                    <th>进程内存</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {[...items].reverse().map((s: any, i: number) => (
                <tr key={i}>
                  <td>{monitorDate(s.checked_at)}</td>
                  <td>
                    <Status value={s.status} />
                  </td>
                  <td>{s.detail}</td>
                  {check.kind === "service" && (
                    <>
                      <td>
                        {s.metrics.mean_ms == null
                          ? "—"
                          : s.metrics.mean_ms + " ms"}
                      </td>
                      <td>
                        {s.metrics.error_rate == null
                          ? "—"
                          : (s.metrics.error_rate * 100).toFixed(1) + "%"}
                      </td>
                      <td>
                        {s.metrics.memory_mb == null
                          ? "—"
                          : s.metrics.memory_mb + " MB"}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!state.loading && !state.error && !items.length && (
        <Empty>此时间范围尚无检查记录</Empty>
      )}
    </Modal>
  );
}
