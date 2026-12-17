import { useState } from "react";
import type { ProductCapability } from "../../../../packages/contracts/modules";
import { PageHeading, SectionNav } from "../../../../packages/web/AppShell";
import { Button, Empty, Field, Form, Modal } from "../../../../packages/web/ui";
import { mutate } from "../../../../packages/web/api";
import {
  AuditPanel,
  opsDate,
  ResourceState,
  ResultPages,
  useOpsFilters,
  useOpsResource,
} from "../Operations";
export default function Accounts({ entry }: { entry: ProductCapability }) {
  const { filters, update, query } = useOpsFilters({
    section: "list",
    q: "",
    type: "",
    status: "",
    page: "1",
  });
  const [selected, setSelected] = useState<string | null>(null),
    [notice, setNotice] = useState("");
  const state = useOpsResource(`${entry.module}/users?${query}`),
    data = state.data;
  return (
    <>
      <PageHeading title={entry.name} description={entry.description} />
      <SectionNav
        items={[
          { id: "list", label: "账号目录" },
          { id: "logins", label: "登录记录" },
          { id: "audit", label: "操作记录" },
        ]}
        value={filters.section}
        onChange={(section) => update({ section })}
      />
      {notice && (
        <div className="oa-workflow-notice" role="status">
          {notice}
        </div>
      )}
      {filters.section === "audit" ? (
        <AuditPanel module={entry.module!} />
      ) : filters.section === "logins" ? (
        <GlobalLogins module={entry.module!} onOpen={setSelected} />
      ) : (
        <>
          <div className="ops-filter">
            <input
              aria-label="搜索账号"
              placeholder="搜索姓名或邮箱"
              value={filters.q}
              onChange={(e) => update({ q: e.target.value })}
            />
            <select
              aria-label="账号类型"
              value={filters.type}
              onChange={(e) => update({ type: e.target.value })}
            >
              <option value="">全部类型</option>
              <option value="user">普通用户</option>
              <option value="operator">系统运维</option>
            </select>
            <select
              aria-label="账号状态"
              value={filters.status}
              onChange={(e) => update({ status: e.target.value })}
            >
              <option value="">全部状态</option>
              <option value="active">启用</option>
              <option value="disabled">停用</option>
              <option value="unverified">邮箱未验证</option>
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
                      <th>姓名 / 邮箱</th>
                      <th>账号类型</th>
                      <th>状态</th>
                      <th>邮箱验证</th>
                      <th>最近登录</th>
                      <th>有效会话</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((u: any) => (
                      <tr key={u.id}>
                        <td>
                          {u.name}
                          <small>{u.email}</small>
                        </td>
                        <td>
                          {u.account_type === "operator"
                            ? "系统运维"
                            : "普通用户"}
                        </td>
                        <td>{u.active ? "启用" : "停用"}</td>
                        <td>{u.email_verified_at ? "已验证" : "未验证"}</td>
                        <td>{opsDate(u.last_login)}</td>
                        <td>{u.sessions}</td>
                        <td>
                          <button
                            className="oa-text-link"
                            onClick={() => setSelected(u.id)}
                          >
                            查看
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!data.items.length && <Empty>没有符合条件的账号</Empty>}
              </div>
              <ResultPages
                data={data}
                onChange={(page) => update({ page: String(page) })}
              />
            </>
          )}
        </>
      )}
      {selected && (
        <AccountDetails
          module={entry.module!}
          id={selected}
          onClose={() => setSelected(null)}
          onChanged={async (message) => {
            setNotice(message);
            await state.refresh();
            window.dispatchEvent(new Event("focus"));
          }}
        />
      )}
    </>
  );
}
function AccountDetails({
  module,
  id,
  onClose,
  onChanged,
}: {
  module: string;
  id: string;
  onClose: () => void;
  onChanged: (message: string) => Promise<void>;
}) {
  const state = useOpsResource(`${module}/users/${id}`),
    data = state.data;
  const [action, setAction] = useState<"status" | "grants" | "sessions" | null>(
      null,
    ),
    [showLog, setShowLog] = useState(false);
  const user = data?.user;
  return (
    <Modal title="账号详情" wide onClose={onClose}>
      <ResourceState state={state} />
      {user && (
        <>
          <dl className="ops-readonly">
            {[
              ["姓名", user.name],
              ["邮箱", user.email],
              [
                "账号类型",
                user.account_type === "operator" ? "系统运维" : "普通用户",
              ],
              ["状态", user.active ? "启用" : "停用"],
              ["邮箱验证", user.email_verified_at ? "已验证" : "未验证"],
              ["注册时间", opsDate(user.created_at)],
              ["有效会话", user.sessions],
              ...(user.account_type === "operator"
                ? [
                    [
                      "运维应用",
                      data.capability_catalog
                        .filter((c: any) => data.capabilities.includes(c.id))
                        .map((c: any) => c.name)
                        .join("、") || "—",
                    ],
                  ]
                : []),
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <div className="oa-actions">
            <Button secondary onClick={() => setShowLog(!showLog)}>
              {showLog ? "收起登录记录" : "登录记录"}
            </Button>
            {!data.is_self && (
              <Button secondary onClick={() => setAction("status")}>
                {user.active ? "停用账号" : "恢复账号"}
              </Button>
            )}
            {user.account_type === "operator" && (
              <Button secondary onClick={() => setAction("grants")}>
                应用授权
              </Button>
            )}
            {!!user.sessions && (
              <Button secondary onClick={() => setAction("sessions")}>
                撤销登录
              </Button>
            )}
          </div>
          {showLog && <LoginHistory module={module} id={id} />}
          {action && (
            <Modal
              title={
                action === "grants"
                  ? "应用授权"
                  : action === "sessions"
                    ? "撤销登录会话"
                    : user.active
                      ? "停用账号"
                      : "恢复账号"
              }
              onClose={() => {
                setAction(null);
                void state.refresh();
              }}
            >
              <Form
                submitDanger={
                  action === "sessions" ||
                  (action === "status" && !!user.active)
                }
                submit={
                  action === "status" && user.active ? "确认停用" : "确认提交"
                }
                onCancel={() => {
                  setAction(null);
                  void state.refresh();
                }}
                onSubmit={async (f) => {
                  const endpoint = `/operations/${module}/users/${id}`;
                  await mutate(
                    "platform",
                    endpoint +
                      (action === "sessions" ? "/revoke-sessions" : ""),
                    action === "sessions"
                      ? { reason: f.get("reason") }
                      : {
                          active:
                            action === "status" ? !user.active : !!user.active,
                          capabilities:
                            action === "grants"
                              ? f.getAll("capability").filter(Boolean)
                              : data.capabilities,
                          reason: f.get("reason"),
                        },
                    action === "sessions" ? "POST" : "PATCH",
                    { "If-Match": String(user.revision) },
                  );
                  if (action === "sessions" && data.is_self)
                    return "signed-out";
                  setAction(null);
                  await state.refresh();
                  await onChanged("操作已完成并记录");
                }}
                onSuccess={(result) => {
                  if (result === "signed-out") location.href = "/";
                }}
              >
                <Field label="账号">
                  <span>
                    {user.name} · {user.email}
                  </span>
                </Field>
                {action === "grants" ? (
                  data.capability_catalog.map((c: any) => (
                    <label className="ops-role-row" key={c.id}>
                      <span>{c.name}</span>
                      <select
                        name="capability"
                        aria-label={c.name + "角色"}
                        defaultValue={
                          data.capabilities.includes(c.id) ? c.id : ""
                        }
                      >
                        <option value="">无访问权限</option>
                        <option value={c.id}>{c.role_label}</option>
                      </select>
                    </label>
                  ))
                ) : (
                  <p className="oa-workflow-notice">
                    {action === "sessions"
                      ? "将立即结束此账号的全部登录会话。账号仍可使用密码重新登录。"
                      : user.active
                        ? "停用将立即结束此账号的全部登录，并阻止其访问所有团队。已有数据及团队成员身份保留。"
                        : "恢复后可重新登录，原有团队身份与应用授权继续有效。"}
                  </p>
                )}
                <Field label="操作原因" required>
                  <textarea
                    name="reason"
                    required
                    minLength={3}
                    maxLength={500}
                    rows={3}
                  />
                </Field>
              </Form>
            </Modal>
          )}
        </>
      )}
    </Modal>
  );
}

function LoginHistory({ module, id }: { module: string; id: string }) {
  const [page, setPage] = useState(1),
    state = useOpsResource(`${module}/users/${id}/logins?page=${page}`),
    data = state.data;
  return (
    <section className="ops-section">
      <h2>登录记录 · 最近 90 天</h2>
      <ResourceState state={state} />
      {data && (
        <>
          <div className="ops-history-table">
            <table className="oa-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>结果</th>
                  <th>来源地址</th>
                  <th>客户端</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((l: any, i: number) => (
                  <tr key={i}>
                    <td>{opsDate(l.created_at)}</td>
                    <td>
                      {
                        {
                          success: "成功",
                          failed: "失败",
                          limited: "尝试受限",
                        }[l.result as string]
                      }
                    </td>
                    <td>{l.address || "—"}</td>
                    <td title={l.agent}>{l.agent.slice(0, 70) || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!data.items.length && <Empty>暂无登录记录</Empty>}
          </div>
          <ResultPages data={data} onChange={setPage} />
        </>
      )}
    </section>
  );
}

function GlobalLogins({
  module,
  onOpen,
}: {
  module: string;
  onOpen: (id: string) => void;
}) {
  const [page, setPage] = useState(1),
    [search, setSearch] = useState(""),
    [result, setResult] = useState("");
  const state = useOpsResource(
      `${module}/logins?page=${page}&q=${encodeURIComponent(search)}&result=${result}`,
    ),
    data = state.data;
  return (
    <>
      <div className="ops-filter">
        <input
          aria-label="搜索登录记录"
          placeholder="搜索姓名、邮箱或来源地址"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
        <select
          aria-label="登录结果"
          value={result}
          onChange={(e) => {
            setResult(e.target.value);
            setPage(1);
          }}
        >
          <option value="">全部结果</option>
          <option value="success">成功</option>
          <option value="failed">失败</option>
          <option value="limited">尝试受限</option>
        </select>
        <span className="oa-muted">最近 90 天</span>
      </div>
      <ResourceState state={state} />
      {data && (
        <>
          <div className="oa-panel ops-table">
            <table className="oa-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>账号</th>
                  <th>结果</th>
                  <th>来源地址</th>
                  <th>客户端</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((l: any) => (
                  <tr key={l.id}>
                    <td>{opsDate(l.created_at)}</td>
                    <td>
                      {l.name || "未匹配账号"}
                      <small>{l.email || "—"}</small>
                    </td>
                    <td>
                      {
                        {
                          success: "成功",
                          failed: "失败",
                          limited: "尝试受限",
                        }[l.result as string]
                      }
                    </td>
                    <td>{l.address || "—"}</td>
                    <td title={l.agent}>{l.agent.slice(0, 50) || "—"}</td>
                    <td>
                      {l.user_id ? (
                        <button
                          className="oa-text-link"
                          onClick={() => onOpen(l.user_id)}
                        >
                          查看账号
                        </button>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!data.items.length && <Empty>暂无符合条件的登录记录</Empty>}
          </div>
          <ResultPages data={data} onChange={setPage} />
        </>
      )}
    </>
  );
}
