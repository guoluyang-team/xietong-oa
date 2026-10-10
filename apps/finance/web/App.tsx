import { SectionNav } from "../../../packages/web/AppShell";
import { financeViews, expenseActions } from "../shared/policy";
import React, { useState, useEffect } from "react";
import {
  Plus,
  Search,
  FileText,
  Wallet,
  Upload,
  Trash2,
  ArrowUpRight,
  Settings2,
  Download as DownloadIcon,
} from "lucide-react";
import {
  useModule,
  ModuleFrame,
  Button,
  Field,
  Form,
  Modal,
  Badge,
  Empty,
  People,
  Download,
  FilePreview,
} from "../../../packages/web/ui";
import {
  api,
  mutate,
  today,
  amount,
  dateLabel,
  bytes,
} from "../../../packages/web/api";
import "../../../packages/web/styles.css";
const status: Record<string, [string, string]> = {
  draft: ["草稿", "neutral"],
  submitted: ["待审核", "blue"],
  rejected: ["已退回", "red"],
  approved: ["待记账", "amber"],
  posted: ["已记账", "green"],
  reversed: ["已冲销", "neutral"],
  cancelled: ["已作废", "neutral"],
};
export default function App() {
  const state = useModule("finance"),
    { data, act } = state;
  const [tab, setTab] = useState(""),
    [query, setQuery] = useState(""),
    [filter, setFilter] = useState(""),
    [edit, setEdit] = useState<any>(undefined),
    [detail, setDetail] = useState<any>(null),
    [action, setAction] = useState(""),
    [preview, setPreview] = useState<any>(null),
    [categories, setCategories] = useState(false),
    [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const views = financeViews(data?.user.role || "member");
  const activeTab = views.some((v) => v.id === tab) ? tab : views[0].id;
  useEffect(() => {
    setPage(1);
  }, [activeTab, query, filter]);
  useEffect(() => {
    setDetail(null);
    setEdit(undefined);
    setAction("");
    setPreview(null);
    setCategories(false);
  }, [data?.user.id, data?.user.role]);
  const uid = data?.user.id;
  const expenses = data?.expenses || [],
    mine = expenses.filter((e: any) => e.applicant_id === uid),
    pendingReview = expenses.filter(
      (e: any) => e.reviewer_id === uid && e.status === "submitted",
    ),
    pendingPost = expenses.filter(
      (e: any) => e.status === "approved" && e.applicant_id !== uid,
    );
  const visible = (
    activeTab === "mine"
      ? mine
      : activeTab === "review"
        ? pendingReview
        : activeTab === "posting"
          ? pendingPost
          : activeTab === "reviewed"
            ? expenses.filter(
                (e: any) =>
                  e.reviewer_id === uid &&
                  !["draft", "submitted", "cancelled"].includes(e.status),
              )
            : expenses.filter(
                (e: any) => !["draft", "cancelled"].includes(e.status),
              )
  ).filter(
    (e: any) =>
      (!filter ||
        (filter === "transfer"
          ? e.needs_reassignment
          : filter === "editable"
            ? ["draft", "rejected"].includes(e.status)
            : e.status === filter)) &&
      (
        e.title +
        e.code +
        e.project_name +
        (data.users.find((u: any) => u.id === e.applicant_id)?.name || "")
      )
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  async function open(eid: string) {
    try {
      setError("");
      setDetail(await api("finance", "/expenses/" + eid));
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const allowed = detail && data ? expenseActions(data.user, detail) : null;
  const ownEditable = allowed?.edit;
  const role = data?.user.role;
  const processed = expenses.filter(
    (e: any) =>
      e.reviewer_id === uid &&
      !["draft", "submitted", "cancelled"].includes(e.status),
  );
  const stats =
    role === "admin"
      ? [
          [
            "待审核",
            expenses.filter((e: any) => e.status === "submitted").length,
            "all",
            "submitted",
          ],
          ["待记账", pendingPost.length, "posting", ""],
          [
            "已记账金额",
            "¥ " + totalOf(expenses.filter((e: any) => e.status === "posted")),
            "ledger",
            "",
          ],
          [
            "审核待移交",
            expenses.filter((e: any) => e.needs_reassignment).length,
            "all",
            "transfer",
          ],
        ]
      : role === "reviewer"
        ? [
            ["待我审核", pendingReview.length, "review", ""],
            ["已处理", processed.length, "reviewed", ""],
            [
              "已退回",
              processed.filter((e: any) => e.status === "rejected").length,
              "reviewed",
              "rejected",
            ],
            ["我的报销", mine.length, "mine", ""],
          ]
        : role === "accountant"
          ? [
              [
                "待记账",
                pendingPost.filter((e: any) => e.applicant_id !== uid).length,
                "posting",
                "",
              ],
              [
                "已记账金额",
                "¥ " +
                  totalOf(expenses.filter((e: any) => e.status === "posted")),
                "ledger",
                "",
              ],
              [
                "已冲销",
                expenses.filter((e: any) => e.status === "reversed").length,
                "all",
                "reversed",
              ],
              ["我的报销", mine.length, "mine", ""],
            ]
          : [
              [
                "待完善",
                mine.filter((e: any) =>
                  ["draft", "rejected"].includes(e.status),
                ).length,
                "mine",
                "editable",
              ],
              [
                "待审核",
                mine.filter((e: any) => e.status === "submitted").length,
                "mine",
                "submitted",
              ],
              [
                "待记账",
                mine.filter((e: any) => e.status === "approved").length,
                "mine",
                "approved",
              ],
              [
                "已记账金额",
                "¥ " + totalOf(mine.filter((e: any) => e.status === "posted")),
                "mine",
                "posted",
              ],
            ];
  const pageCount = Math.max(1, Math.ceil(visible.length / 20));
  const currentPage = Math.min(page, pageCount);
  const pageItems = visible.slice((currentPage - 1) * 20, currentPage * 20);
  const actOnDetail = (path: string, body: any = {}, method = "POST") =>
    act(path, body, method, "已保存", { "If-Match": String(detail.revision) });
  return (
    <ModuleFrame
      module="finance"
      state={state}
      actions={
        <>
          {data?.user.role === "admin" && (
            <Button secondary onClick={() => setCategories(true)}>
              <Settings2 size={15} />
              费用类别
            </Button>
          )}
          <Button onClick={() => setEdit(null)}>
            <Plus size={16} />
            新建报销
          </Button>
        </>
      }
    >
      {data && (
        <>
          <div className="oa-stat-grid">
            {stats.map(([label, value, target, statusFilter]) => (
              <button
                key={label}
                className="oa-stat"
                onClick={() => {
                  setTab(String(target));
                  setFilter(String(statusFilter));
                  setQuery("");
                }}
              >
                <span>{label}</span>
                <strong
                  style={{
                    fontSize: typeof value === "string" ? 23 : undefined,
                  }}
                >
                  {value}
                  {typeof value === "number" && <small>笔</small>}
                </strong>
              </button>
            ))}
          </div>
          <SectionNav
            label="财务工作导航"
            items={views.map((v) => ({
              ...v,
              ...(v.id === "review"
                ? { count: pendingReview.length }
                : v.id === "posting"
                  ? { count: pendingPost.length }
                  : {}),
            }))}
            value={activeTab}
            onChange={(v) => {
              setTab(v);
              setFilter("");
              setQuery("");
            }}
          />
          {error && (
            <div role="alert" className="oa-error">
              {error}
            </div>
          )}
          {activeTab === "ledger" ? (
            <Ledger data={data} open={open} />
          ) : (
            <>
              <div className="oa-toolbar">
                <div className="oa-search">
                  <Search size={16} />
                  <input
                    aria-label="搜索报销"
                    placeholder="搜索主题、单号、申请人、项目"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </div>
                {["mine", "all", "reviewed"].includes(activeTab) && (
                  <select
                    aria-label="报销状态"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  >
                    <option value="">全部状态</option>
                    {activeTab === "mine" && (
                      <option value="editable">草稿与退回</option>
                    )}
                    {role === "admin" && activeTab === "all" && (
                      <option value="transfer">审核待移交</option>
                    )}
                    {Object.entries(status)
                      .filter(
                        ([v]) =>
                          activeTab === "mine" ||
                          !["draft", "cancelled"].includes(v),
                      )
                      .map(([v, [label]]) => (
                        <option value={v} key={v}>
                          {label}
                        </option>
                      ))}
                  </select>
                )}
              </div>
              <div className="oa-panel">
                {visible.length ? (
                  <div className="oa-table-wrap oa-finance-table">
                    <table className="oa-table">
                      <thead>
                        <tr>
                          <th>报销主题</th>
                          <th>申请人</th>
                          <th>关联项目</th>
                          <th style={{ textAlign: "right" }}>金额（元）</th>
                          <th>状态</th>
                          <th>更新日期</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {pageItems.map((e: any) => (
                          <tr key={e.id}>
                            <td>
                              <button
                                className="oa-text-link"
                                style={{ color: "#24364e" }}
                                onClick={() => void open(e.id)}
                              >
                                <strong>{e.title}</strong>
                              </button>
                              <span className="oa-sub">{e.code}</span>
                            </td>
                            <td>
                              {
                                data.users.find(
                                  (u: any) => u.id === e.applicant_id,
                                )?.name
                              }
                            </td>
                            <td className="oa-muted">
                              {e.project_name || "—"}
                            </td>
                            <td className="oa-money">{amount(e.total)}</td>
                            <td>
                              <Badge tone={status[e.status][1]}>
                                {status[e.status][0]}
                              </Badge>
                            </td>
                            <td className="oa-muted">
                              {dateLabel(e.updated_at).slice(0, 10)}
                            </td>
                            <td>
                              <button
                                className="oa-text-link"
                                onClick={() => void open(e.id)}
                              >
                                {activeTab === "review"
                                  ? "审核"
                                  : activeTab === "posting"
                                    ? "记账"
                                    : "查看"}
                                <ArrowUpRight size={13} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <Empty>暂无报销记录</Empty>
                )}
                <div className="oa-finance-cards">
                  {pageItems.map((e: any) => (
                    <button
                      className="oa-finance-card"
                      key={e.id}
                      onClick={() => void open(e.id)}
                    >
                      <div>
                        <strong>{e.title}</strong>
                        <Badge tone={status[e.status][1]}>
                          {status[e.status][0]}
                        </Badge>
                      </div>
                      <small>{e.code}</small>
                      <div>
                        <small>
                          {
                            data.users.find((u: any) => u.id === e.applicant_id)
                              ?.name
                          }{" "}
                          · {dateLabel(e.updated_at).slice(0, 10)}
                        </small>
                        <span className="oa-money">¥ {amount(e.total)}</span>
                      </div>
                    </button>
                  ))}
                </div>
                {visible.length > 0 && (
                  <div className="oa-pagination">
                    <span>
                      共 {visible.length} 笔 · {currentPage} / {pageCount} 页
                    </span>
                    <Button
                      secondary
                      disabled={currentPage === 1}
                      onClick={() => setPage(currentPage - 1)}
                    >
                      上一页
                    </Button>
                    <Button
                      secondary
                      disabled={currentPage === pageCount}
                      onClick={() => setPage(currentPage + 1)}
                    >
                      下一页
                    </Button>
                  </div>
                )}
              </div>
            </>
          )}
        </>
      )}
      {edit !== undefined && (
        <ExpenseEditor
          state={state}
          expense={edit}
          close={() => setEdit(undefined)}
          saved={async (eid) => {
            setEdit(undefined);
            await open(eid);
          }}
        />
      )}
      {detail && (
        <Modal title="报销详情" wide onClose={() => setDetail(null)}>
          <div className="oa-inline" style={{ marginBottom: 14 }}>
            <Badge tone={status[detail.status][1]}>
              {status[detail.status][0]}
            </Badge>
            <small>{detail.code}</small>
          </div>
          <h2 style={{ fontSize: 22 }}>{detail.title}</h2>
          <div className="oa-detail-meta">
            <div>
              <small>申请人</small>
              {data.users.find((u: any) => u.id === detail.applicant_id)?.name}
            </div>
            <div>
              <small>审核人</small>
              {data.users.find((u: any) => u.id === detail.reviewer_id)?.name}
            </div>
            <div>
              <small>关联项目</small>
              {detail.project_name || "—"}
            </div>
          </div>
          <div className="oa-workflow" aria-label="报销处理进度">
            {[
              "申请",
              "审核",
              "记账",
              detail.status === "reversed"
                ? "已冲销"
                : detail.status === "cancelled"
                  ? "已作废"
                  : "完成",
            ].map((label, index) => {
              const step = ["draft", "rejected"].includes(detail.status)
                ? 0
                : detail.status === "submitted"
                  ? 1
                  : detail.status === "approved"
                    ? 2
                    : 3;
              return (
                <div
                  key={label}
                  className={
                    index < step ? "done" : index === step ? "current" : ""
                  }
                >
                  {label}
                </div>
              );
            })}
          </div>
          {["rejected", "reversed"].includes(detail.status) && (
            <p className="oa-context-note">
              {[...detail.history].reverse().find((h: any) => h.note)?.note ||
                status[detail.status][0]}
            </p>
          )}
          {detail.status === "submitted" &&
            !data.users.some(
              (u: any) =>
                u.id === detail.reviewer_id &&
                u.active &&
                ["admin", "reviewer"].includes(u.role),
            ) && (
              <p className="oa-context-note">
                当前审核人已无法处理此单，请联系财务管理员移交审核，或撤回后重新选择审核人。
              </p>
            )}
          {detail.description && (
            <p className="oa-prose">{detail.description}</p>
          )}
          <h3 className="oa-section-title">费用明细</h3>
          <div className="oa-panel oa-table-wrap">
            <table className="oa-table">
              <thead>
                <tr>
                  <th>费用类别</th>
                  <th>发生日期</th>
                  <th>费用说明</th>
                  <th style={{ textAlign: "right" }}>金额（元）</th>
                </tr>
              </thead>
              <tbody>
                {detail.items.map((i: any) => (
                  <tr key={i.id}>
                    <td>{i.category_name}</td>
                    <td>{i.expense_date}</td>
                    <td style={{ whiteSpace: "normal", minWidth: 150 }}>
                      {i.description}
                    </td>
                    <td className="oa-money">{amount(i.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="oa-total">
            <span>合计</span>¥ {amount(detail.total)}
          </div>
          <h3 className="oa-section-title">
            报销凭证 <Badge>{detail.receipts.length}</Badge>
          </h3>
          {detail.receipts.map((r: any) => (
            <div className="oa-file-line" key={r.id}>
              <FileText size={19} />
              <div>
                <button className="oa-text-link" onClick={() => setPreview(r)}>
                  {r.name}
                </button>
                <small style={{ display: "block" }}>{bytes(r.size)}</small>
              </div>
              <Download
                module="finance"
                path={"/receipts/" + r.id + "/content?download=1"}
                name={r.name}
              >
                <DownloadIcon size={15} />
                下载
              </Download>
              {ownEditable && (
                <button
                  className="oa-icon"
                  aria-label={"移除" + r.name}
                  onClick={() => {
                    setPreview(null);
                    setAction("receipt:" + r.id);
                  }}
                >
                  <Trash2 size={16} />
                </button>
              )}
            </div>
          ))}
          {!detail.receipts.length && !ownEditable && (
            <p className="oa-muted">无凭证</p>
          )}
          {ownEditable && (
            <Form
              submit="上传凭证"
              onSubmit={async (f) => {
                const files = f.getAll("receipts") as File[];
                let revision = detail.revision;
                for (const file of files)
                  if (file.size) {
                    const body = new FormData();
                    body.set("file", file);
                    const result = await act(
                      "/expenses/" + detail.id + "/receipts",
                      body,
                      "POST",
                      "凭证已上传",
                      { "If-Match": String(revision) },
                    );
                    revision = result.revision;
                  }
                await open(detail.id);
              }}
            >
              <div className="oa-upload">
                <input
                  type="file"
                  name="receipts"
                  multiple
                  required
                  aria-label="选择报销凭证"
                />
              </div>
            </Form>
          )}
          <h3 className="oa-section-title">处理记录</h3>
          <ul className="oa-history">
            {detail.history.map((h: any) => (
              <li key={h.id}>
                <p>
                  {h.action}
                  {h.note ? " · " + h.note : ""}
                </p>
                <small>
                  {data.users.find((u: any) => u.id === h.actor_id)?.name} ·{" "}
                  {dateLabel(h.created_at)}
                </small>
              </li>
            ))}
          </ul>
          <footer className="oa-form-actions" style={{ flexWrap: "wrap" }}>
            {ownEditable && (
              <>
                <Button secondary danger onClick={() => setAction("cancel")}>
                  作废
                </Button>
                <Button
                  secondary
                  onClick={() => {
                    setEdit(detail);
                    setDetail(null);
                  }}
                >
                  编辑报销
                </Button>
                <Button onClick={() => setAction("submit")}>提交审核</Button>
              </>
            )}
            {allowed?.withdraw && (
              <Button secondary onClick={() => setAction("withdraw")}>
                撤回申请
              </Button>
            )}
            {allowed?.review && (
              <>
                <Button secondary danger onClick={() => setAction("reject")}>
                  退回修改
                </Button>
                <Button onClick={() => setAction("approve")}>审核通过</Button>
              </>
            )}
            {allowed?.reassign && (
              <Button secondary onClick={() => setAction("reassign")}>
                移交审核
              </Button>
            )}
            {allowed?.return && (
              <Button secondary danger onClick={() => setAction("return")}>
                退回修改
              </Button>
            )}
            {allowed?.post && (
              <Button onClick={() => setAction("post")}>财务记账</Button>
            )}
            {allowed?.reverse && (
              <Button secondary danger onClick={() => setAction("reverse")}>
                冲销记账
              </Button>
            )}
          </footer>
        </Modal>
      )}
      {action && detail && (
        <Modal
          title={
            action.startsWith("receipt:")
              ? "移除凭证"
              : (
                  {
                    submit: "提交审核",
                    withdraw: "撤回申请",
                    cancel: "作废报销单",
                    approve: "审核通过",
                    reject: "退回修改",
                    post: "财务记账",
                    reverse: "冲销记账",
                    return: "财务退回修改",
                    reassign: "移交审核",
                  } as any
                )[action]
          }
          onClose={() => setAction("")}
        >
          <Form
            onCancel={() => setAction("")}
            submit="确认"
            onSubmit={async (f) => {
              if (action.startsWith("receipt:"))
                await actOnDetail("/receipts/" + action.slice(8), {}, "DELETE");
              else if (["approve", "reject"].includes(action))
                await actOnDetail("/expenses/" + detail.id + "/review", {
                  approve: action === "approve",
                  note: String(f.get("note") || ""),
                });
              else if (["post", "reverse"].includes(action))
                await actOnDetail("/expenses/" + detail.id + "/" + action, {
                  posting_date: f.get("date"),
                  [action === "reverse" ? "reason" : "note"]: String(
                    f.get("note") || "",
                  ),
                });
              else if (action === "return")
                await actOnDetail("/expenses/" + detail.id + "/return", {
                  reason: f.get("note"),
                });
              else if (action === "reassign")
                await actOnDetail("/expenses/" + detail.id + "/reassign", {
                  reviewer_id: f.get("reviewer"),
                  reason: f.get("note"),
                });
              else await actOnDetail("/expenses/" + detail.id + "/" + action);
              setAction("");
              await open(detail.id);
            }}
          >
            <p>
              {detail.title} · ¥ {amount(detail.total)}
            </p>
            {action === "submit" && !detail.receipts.length && (
              <div className="oa-error">请先上传报销凭证。</div>
            )}
            {["post", "reverse"].includes(action) && (
              <Field label={action === "post" ? "记账日期" : "冲销日期"}>
                <input
                  type="date"
                  name="date"
                  required
                  defaultValue={today()}
                  max={today()}
                />
              </Field>
            )}
            {action === "reassign" && (
              <Field label="新审核人">
                <select name="reviewer" required defaultValue="">
                  <option value="">请选择审核人</option>
                  {data.users
                    .filter(
                      (u: any) =>
                        u.active &&
                        ["admin", "reviewer"].includes(u.role) &&
                        u.id !== detail.applicant_id &&
                        u.id !== detail.reviewer_id,
                    )
                    .map((u: any) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                </select>
              </Field>
            )}
            {[
              "approve",
              "reject",
              "post",
              "reverse",
              "return",
              "reassign",
            ].includes(action) && (
              <Field
                label={
                  ["reject", "return"].includes(action)
                    ? "退回原因"
                    : action === "reassign"
                      ? "移交原因"
                      : action === "reverse"
                        ? "冲销原因"
                        : "处理意见"
                }
              >
                <textarea
                  name="note"
                  required={[
                    "reject",
                    "reverse",
                    "return",
                    "reassign",
                  ].includes(action)}
                  maxLength={1000}
                />
              </Field>
            )}
          </Form>
        </Modal>
      )}
      {preview && (
        <Modal title={preview.name} wide onClose={() => setPreview(null)}>
          <FilePreview
            module="finance"
            path={"/receipts/" + preview.id + "/content"}
            name={preview.name}
            mime={preview.mime_type}
          />
        </Modal>
      )}
      {categories && (
        <Categories state={state} close={() => setCategories(false)} />
      )}
    </ModuleFrame>
  );
}
function cents(v: string) {
  if (!/^\d+(\.\d{0,2})?$/.test(v)) return 0n;
  const [a, b = ""] = v.split(".");
  return BigInt(a) * 100n + BigInt(b.padEnd(2, "0"));
}
function totalOf(items: any[], field = "total") {
  const sum = items.reduce((s, i) => s + cents(String(i[field])), 0n);
  return amount(String(sum / 100n) + "." + String(sum % 100n).padStart(2, "0"));
}
function ExpenseEditor({
  state,
  expense,
  close,
  saved,
}: {
  state: any;
  expense: any;
  close: () => void;
  saved: (id: string) => Promise<void>;
}) {
  const { data, act } = state;
  const active = data.categories.filter((c: any) => c.active),
    [items, setItems] = useState<any[]>(
      () =>
        expense?.items.map((i: any) => ({ ...i })) || [
          {
            category_id: active[0]?.id || "",
            expense_date: today(),
            description: "",
            amount: "",
          },
        ],
    );
  const [reviewer, setReviewer] = useState(expense?.reviewer_id || ""),
    [project, setProject] = useState(expense?.project_id || ""),
    [projects, setProjects] = useState<any[]>([]),
    [projectError, setProjectError] = useState(""),
    [draftId, setDraftId] = useState(expense?.id || ""),
    [draftRevision, setDraftRevision] = useState(expense?.revision);
  const [uploadedFiles] = useState(() => new Set<string>());
  useEffect(() => {
    void api("project", "/references")
      .then(setProjects)
      .catch((e) => {
        if (e.status !== 403)
          setProjectError("项目列表暂时不可用，可以先保存不关联项目的报销。");
      });
  }, []);
  const update = (index: number, key: string, value: string) =>
    setItems((old) =>
      old.map((i, n) => (n === index ? { ...i, [key]: value } : i)),
    );
  return (
    <Modal title={expense ? "编辑报销单" : "新建报销单"} wide onClose={close}>
      <Form
        submit="保存草稿"
        onCancel={close}
        onSubmit={async (f) => {
          const payload = {
            title: f.get("title"),
            description: f.get("description"),
            reviewer_id: reviewer,
            project_id: project || null,
            items: items.map(
              ({ category_id, expense_date, description, amount }) => ({
                category_id,
                expense_date,
                description,
                amount,
              }),
            ),
          };
          const result = await act(
            draftId ? "/expenses/" + draftId : "/expenses",
            payload,
            draftId ? "PATCH" : "POST",
            "草稿已保存",
            draftId ? { "If-Match": String(draftRevision) } : {},
          );
          const eid = draftId || result.id;
          setDraftId(eid);
          let revision = result.revision;
          setDraftRevision(revision);
          for (const file of f.getAll("receipts") as File[])
            if (
              file.size &&
              !uploadedFiles.has(
                `${file.name}:${file.size}:${file.lastModified}`,
              )
            ) {
              const body = new FormData();
              body.set("file", file);
              const uploaded = await act(
                "/expenses/" + eid + "/receipts",
                body,
                "POST",
                "凭证已上传",
                { "If-Match": String(revision) },
              );
              revision = uploaded.revision;
              setDraftRevision(revision);
              uploadedFiles.add(
                `${file.name}:${file.size}:${file.lastModified}`,
              );
            }
          await saved(eid);
        }}
      >
        <Field label="报销主题">
          <input
            name="title"
            defaultValue={expense?.title}
            maxLength={160}
            required
            placeholder="例如：传感器试验材料采购"
          />
        </Field>
        <div className="oa-grid">
          <Field label="审核人">
            <People
              users={data.users.filter(
                (u: any) =>
                  ["admin", "reviewer"].includes(u.role) &&
                  u.id !== data.user.id,
              )}
              value={reviewer}
              onChange={setReviewer}
              required
              label="报销审核人"
            />
          </Field>
          <Field label="关联项目">
            <select
              value={project}
              onChange={(e) => setProject(e.target.value)}
            >
              <option value="">不关联项目</option>
              {expense?.project_id &&
                !projects.some((p) => p.id === expense.project_id) && (
                  <option value={expense.project_id}>
                    {expense.project_name}
                  </option>
                )}
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {projectError && <p className="oa-muted">{projectError}</p>}
        <h3 className="oa-section-title">费用明细</h3>
        <div className="oa-expense-items">
          {items.map((item, index) => (
            <div key={index} className="oa-expense-item">
              <Field label="费用类别">
                <select
                  aria-label={"第" + (index + 1) + "项费用类别"}
                  required
                  value={item.category_id}
                  onChange={(e) => update(index, "category_id", e.target.value)}
                >
                  <option value="">请选择</option>
                  {active.map((c: any) => (
                    <option value={c.id} key={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="发生日期">
                <input
                  type="date"
                  required
                  max={today()}
                  value={item.expense_date}
                  onChange={(e) =>
                    update(index, "expense_date", e.target.value)
                  }
                />
              </Field>
              <Field label="金额（元）">
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  pattern="[0-9]+(\.[0-9]{1,2})?"
                  placeholder="0.00"
                  value={item.amount}
                  onChange={(e) => update(index, "amount", e.target.value)}
                />
              </Field>
              <button
                type="button"
                className="oa-icon"
                disabled={items.length === 1}
                aria-label={"删除第" + (index + 1) + "项费用"}
                onClick={() =>
                  setItems((old) => old.filter((_, i) => i !== index))
                }
              >
                <Trash2 size={16} />
              </button>
              <label className="oa-field item-description">
                <span>费用说明</span>
                <input
                  required
                  maxLength={300}
                  value={item.description}
                  placeholder="填写用途、数量等信息"
                  onChange={(e) => update(index, "description", e.target.value)}
                />
              </label>
            </div>
          ))}
        </div>
        <div className="oa-toolbar" style={{ marginTop: 15 }}>
          <Button
            type="button"
            secondary
            disabled={items.length >= 100}
            onClick={() =>
              setItems((old) => [
                ...old,
                {
                  category_id: active[0]?.id || "",
                  expense_date: today(),
                  description: "",
                  amount: "",
                },
              ])
            }
          >
            <Plus size={15} />
            添加明细
          </Button>
          <div
            className="oa-total"
            style={{ marginLeft: "auto", marginTop: 0 }}
          >
            <span>合计</span>¥ {totalOf(items, "amount")}
          </div>
        </div>
        <Field label="补充说明">
          <textarea
            name="description"
            defaultValue={expense?.description}
            maxLength={4000}
            rows={3}
          />
        </Field>
        <Field label="添加报销凭证">
          <input name="receipts" type="file" multiple />
        </Field>
      </Form>
    </Modal>
  );
}
function Ledger({
  data,
  open,
}: {
  data: any;
  open: (id: string) => Promise<void>;
}) {
  const [from, setFrom] = useState(""),
    [to, setTo] = useState(""),
    [category, setCategory] = useState(""),
    [applicant, setApplicant] = useState(""),
    [ledger, setLedger] = useState<any>(null),
    [error, setError] = useState("");
  const query = new URLSearchParams({
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(category ? { category_id: category } : {}),
    ...(applicant ? { applicant_id: applicant } : {}),
  }).toString();
  useEffect(() => {
    let valid = true;
    setError("");
    setLedger(null);
    void api("finance", "/ledger?" + query)
      .then((d) => {
        if (valid) setLedger(d);
      })
      .catch((e) => {
        if (valid) setError(e.message);
      });
    return () => {
      valid = false;
    };
  }, [query, data.expenses]);
  return (
    <>
      <div className="oa-toolbar">
        <input
          aria-label="台账开始日期"
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          style={{ width: 155 }}
        />
        <span className="oa-muted">至</span>
        <input
          aria-label="台账结束日期"
          type="date"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          style={{ width: 155 }}
        />
        <select
          aria-label="台账费用类别"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          <option value="">全部费用类别</option>
          {data.categories.map((c: any) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          aria-label="台账申请人"
          value={applicant}
          onChange={(e) => setApplicant(e.target.value)}
        >
          <option value="">全部申请人</option>
          {data.users.map((u: any) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </select>
        <div style={{ marginLeft: "auto" }}>
          <Download
            module="finance"
            path={"/ledger?" + query + "&format=csv"}
            name="费用台账.csv"
          >
            <DownloadIcon size={15} />
            导出台账
          </Download>
        </div>
      </div>
      {error && <div className="oa-error">{error}</div>}
      <div className="oa-panel">
        <div className="oa-panel-heading">
          <h3>费用台账</h3>
          <span>
            净额{" "}
            <strong style={{ color: "#059669", marginLeft: 10 }}>
              ¥ {amount(ledger?.total || "0.00")}
            </strong>
          </span>
        </div>
        {ledger?.entries.length ? (
          <div className="oa-table-wrap">
            <table className="oa-table">
              <thead>
                <tr>
                  <th>记账日期</th>
                  <th>报销单号</th>
                  <th>申请人</th>
                  <th>费用类别</th>
                  <th>明细</th>
                  <th style={{ textAlign: "right" }}>金额（元）</th>
                  <th>类型</th>
                </tr>
              </thead>
              <tbody>
                {ledger.entries.map((e: any, i: number) => (
                  <tr key={e.id + ":" + i}>
                    <td>{e.posting_date}</td>
                    <td>
                      <button
                        className="oa-text-link"
                        onClick={() => void open(e.expense_id)}
                      >
                        {e.code}
                      </button>
                    </td>
                    <td>
                      {
                        data.users.find((u: any) => u.id === e.applicant_id)
                          ?.name
                      }
                    </td>
                    <td>{e.category_name}</td>
                    <td>
                      {e.description}
                      <span className="oa-sub">{e.project_name}</span>
                    </td>
                    <td
                      className="oa-money"
                      style={{
                        color: e.kind === "reversal" ? "#c44b53" : undefined,
                      }}
                    >
                      {amount(e.amount)}
                    </td>
                    <td>
                      <Badge tone={e.kind === "posting" ? "green" : "red"}>
                        {e.kind === "posting" ? "记账" : "冲销"}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>此范围内暂无记账记录</Empty>
        )}
      </div>
    </>
  );
}
function Categories({ state, close }: { state: any; close: () => void }) {
  const [edit, setEdit] = useState<any>(undefined);
  return (
    <>
      <Modal title="费用类别" onClose={close}>
        <div
          className="oa-actions"
          style={{ justifyContent: "flex-end", marginBottom: 14 }}
        >
          <Button secondary onClick={() => setEdit(null)}>
            <Plus size={15} />
            添加类别
          </Button>
        </div>
        {state.data.categories.map((c: any) => (
          <div className="oa-file-line" key={c.id}>
            <div>{c.name}</div>
            <Badge tone={c.active ? "green" : "neutral"}>
              {c.active ? "启用" : "停用"}
            </Badge>
            <button className="oa-text-link" onClick={() => setEdit(c)}>
              编辑
            </button>
          </div>
        ))}
      </Modal>
      {edit !== undefined && (
        <Modal
          title={edit ? "编辑费用类别" : "添加费用类别"}
          onClose={() => setEdit(undefined)}
        >
          <Form
            onCancel={() => setEdit(undefined)}
            onSubmit={async (f) => {
              await state.act(
                edit ? "/categories/" + edit.id : "/categories",
                {
                  name: f.get("name"),
                  ...(edit ? { active: !!f.get("active") } : {}),
                },
                edit ? "PATCH" : "POST",
              );
              setEdit(undefined);
            }}
          >
            <Field label="类别名称">
              <input
                name="name"
                required
                maxLength={60}
                defaultValue={edit?.name}
              />
            </Field>
            {edit && (
              <label className="oa-check">
                <input
                  type="checkbox"
                  name="active"
                  defaultChecked={!!edit.active}
                />
                启用类别
              </label>
            )}
          </Form>
        </Modal>
      )}
    </>
  );
}
