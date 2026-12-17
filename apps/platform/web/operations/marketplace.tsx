import { useEffect, useState } from "react";
import { PageHeading, SectionNav } from "../../../../packages/web/AppShell";
import { Badge, Empty, Field, Form, Modal } from "../../../../packages/web/ui";
import { dateLabel, mutate } from "../../../../packages/web/api";
import {
  operationLabels,
  type AppOperation,
} from "../../../../packages/contracts/apps";
import { ResourceState, useOpsResource } from "../Operations";
export default function MarketplaceOperations() {
  const state = useOpsResource("marketplace/"),
    [tab, setTab] = useState("reviews"),
    [selected, setSelected] = useState<any>(null),
    [notice, setNotice] = useState("");
  useEffect(() => {
    const timer = setInterval(() => void state.refresh(), 5000);
    return () => clearInterval(timer);
  }, []);
  async function action(route: string, data: any, method = "POST") {
    await mutate("platform", "/operations/marketplace" + route, data, method);
    setSelected(null);
    setNotice("操作已完成并记录审计");
    await state.refresh();
  }
  return (
    <>
      <PageHeading
        title="应用市场管理"
        description="统一审核所有发布者的应用。官方标识不授予额外安装、数据或运维权限。"
      />
      <ResourceState state={state} />
      {notice && (
        <div className="oa-notice" role="status">
          {notice}
        </div>
      )}
      <SectionNav
        value={tab}
        onChange={setTab}
        items={[
          { id: "reviews", label: "版本审核" },
          { id: "publishers", label: "发布身份" },
          { id: "tasks", label: "安装任务" },
        ]}
      />
      {state.data && tab === "reviews" && (
        <div className="oa-panel">
          <table className="oa-table">
            <thead>
              <tr>
                <th>应用 / 发布者</th>
                <th>版本</th>
                <th>自动检查</th>
                <th>公开状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {state.data.releases.map((r: any) => (
                <tr key={r.id}>
                  <td>
                    <strong>{r.manifest.name}</strong>
                    <div className="oa-muted">
                      {r.publisher} {r.official ? "· 官方" : ""}
                    </div>
                  </td>
                  <td>{r.version}</td>
                  <td>
                    {
                      (
                        {
                          pending: "等待检查",
                          running: "检查中",
                          passed: "已通过",
                          failed: "未通过",
                        } as any
                      )[r.validation]
                    }
                  </td>
                  <td>
                    <Badge>
                      {r.quarantined
                        ? "已隔离"
                        : (
                            {
                              private: "团队私有",
                              pending: "待审核",
                              approved: "已公开",
                              rejected: "已拒绝",
                              withdrawn: "已撤回",
                            } as any
                          )[r.review]}
                    </Badge>
                  </td>
                  <td>
                    <button
                      className="oa-text-link"
                      onClick={() => setSelected({ kind: "release", ...r })}
                    >
                      查看与处理
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!state.data.releases.length && <Empty>尚无应用版本</Empty>}
        </div>
      )}
      {state.data && tab === "publishers" && (
        <div className="oa-panel">
          <table className="oa-table">
            <thead>
              <tr>
                <th>发布者</th>
                <th>团队</th>
                <th>命名空间</th>
                <th>标识</th>
                <th>发布状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {state.data.publishers.map((p: any) => (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td>
                    {p.team_name} · {p.team_code}
                  </td>
                  <td>{p.namespace}</td>
                  <td>{p.official ? "官方" : "—"}</td>
                  <td>{p.suspended ? "已暂停发布" : "正常"}</td>
                  <td>
                    <button
                      className="oa-text-link"
                      onClick={() => setSelected({ kind: "publisher", ...p })}
                    >
                      调整身份
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {state.data && tab === "tasks" && (
        <>
          <div className="oa-panel oa-panel-body">
            <h3>应用执行器</h3>
            {state.data.workers.length ? (
              state.data.workers.map((w: any) => (
                <p key={w.id}>
                  最近心跳：{dateLabel(w.updated_at)} ·{" "}
                  {w.healthy ? "已连接" : "异常"}
                </p>
              ))
            ) : (
              <p>尚未连接执行器</p>
            )}
          </div>
          <div className="oa-panel">
            <table className="oa-table">
              <thead>
                <tr>
                  <th>团队</th>
                  <th>应用</th>
                  <th>操作</th>
                  <th>状态</th>
                  <th>结果</th>
                  <th>时间</th>
                </tr>
              </thead>
              <tbody>
                {state.data.operations.map((o: any) => (
                  <tr key={o.id}>
                    <td>{o.team_name}</td>
                    <td>{o.app_id}</td>
                    <td>{operationLabels[o.action as AppOperation]}</td>
                    <td>
                      {
                        (
                          {
                            queued: "待执行",
                            running: "执行中",
                            succeeded: "已完成",
                            failed: "未完成",
                          } as any
                        )[o.status]
                      }
                    </td>
                    <td>{o.error || "—"}</td>
                    <td>{dateLabel(o.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {selected?.kind === "release" && (
        <Modal
          wide
          title={selected.manifest.name + " " + selected.version}
          onClose={() => setSelected(null)}
        >
          <p>{selected.manifest.description}</p>
          <p>
            发布者：{selected.publisher} {selected.official ? "（官方）" : ""}
          </p>
          <p>
            应用能力：
            {selected.manifest.capabilities
              .map(
                (c: string) =>
                  (
                    ({
                      directory: "读取应用授权人员",
                      files: "存储应用文件",
                      "app-directory": "读取团队已安装应用名称",
                    }) as any
                  )[c],
              )
              .join("、") || "无"}
          </p>
          <h3>自动检查结果</h3>
          {selected.validation_report?.checks?.map((c: string) => (
            <p key={c}>✓ {c}</p>
          ))}
          {selected.validation_report?.error && (
            <div className="oa-error">{selected.validation_report.error}</div>
          )}
          <p>
            <a
              className="oa-text-link"
              href={`/api/platform/v1/operations/marketplace/releases/${selected.id}/download`}
            >
              下载签名发布包进行代码与行为审核
            </a>
          </p>
          <h3>岗位声明</h3>
          {Object.entries<any>(selected.manifest.roles).map(([key, role]) => (
            <p key={key}>
              <strong>{role.name}</strong>：{role.description}
            </p>
          ))}
          {selected.review === "pending" && (
            <Form
              submit="保存审核结果"
              onCancel={() => setSelected(null)}
              onSubmit={(f) =>
                action(`/releases/${selected.id}/review`, {
                  decision: f.get("decision"),
                  reason: f.get("reason"),
                  approve_extensions: f.get("approve_extensions") === "on",
                })
              }
            >
              <Field label="审核决定" required>
                <select name="decision">
                  <option value="reject">拒绝发布</option>
                  <option value="approve">批准公开</option>
                </select>
              </Field>
              <Field label="审核说明" required>
                <textarea name="reason" required maxLength={2000} />
              </Field>
              {!!selected.manifest.extensions.length && (
                <>
                  <h3>产品扩展</h3>
                  {selected.manifest.extensions.map((e: any) => (
                    <p key={e.id}>
                      {e.name}：{e.description}
                    </p>
                  ))}
                  <label>
                    <input type="checkbox" name="approve_extensions" />
                    已单独审核上述跨团队产品扩展，仅允许明确授权的运维访问对应应用。
                  </label>
                </>
              )}
            </Form>
          )}
          <h3>版本安全状态</h3>
          <Form
            inlineActions
            submit={selected.quarantined ? "解除隔离" : "隔离此版本"}
            submitDanger={!selected.quarantined}
            onSubmit={(f) =>
              action(`/releases/${selected.id}/quarantine`, {
                quarantined: !selected.quarantined,
                reason: f.get("reason"),
              })
            }
          >
            <p>
              隔离立即停止此版本的业务访问，不删除客户数据，不影响其他版本。运维不能代团队清空应用数据。
            </p>
            <Field label="操作原因" required>
              <textarea name="reason" required maxLength={500} />
            </Field>
          </Form>
        </Modal>
      )}
      {selected?.kind === "publisher" && (
        <Modal title={"调整" + selected.name} onClose={() => setSelected(null)}>
          <Form
            submit="保存调整"
            onCancel={() => setSelected(null)}
            onSubmit={(f) =>
              action(
                `/publishers/${selected.id}`,
                {
                  official: f.get("official") === "on",
                  suspended: f.get("suspended") === "on",
                  reason: f.get("reason"),
                },
                "PATCH",
              )
            }
          >
            <label>
              <input
                type="checkbox"
                name="official"
                defaultChecked={!!selected.official}
              />
              官方发布者标识
            </label>
            <p className="oa-muted">
              官方标识仅表示身份，不豁免签名、检查、审核和团队安装。
            </p>
            <label>
              <input
                type="checkbox"
                name="suspended"
                defaultChecked={!!selected.suspended}
              />
              暂停上传新版本及新增安装
            </label>
            <Field label="操作原因" required>
              <textarea name="reason" required maxLength={500} />
            </Field>
          </Form>
        </Modal>
      )}
    </>
  );
}
