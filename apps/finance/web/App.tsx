import manifest from "../../../packages/contracts/manifests/finance.json";
import {
  ArrowUpRight,
  Download as DownloadIcon,
  FileText,
  Paperclip,
  Plus,
  Search,
  Settings2,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { SectionNav } from "../../../packages/web/AppShell";
import { RecordActions } from "../../../packages/web/RecordActions";
import {
  WorkflowNotice,
  WorkflowReadiness,
} from "../../../packages/web/WorkflowNotice";
import {
  amount,
  api,
  bytes,
  dateLabel,
  today,
} from "../../../packages/web/api";
import {
  usePagedList,
  useRememberedView,
} from "../../../packages/web/list-state";
import "../../../packages/web/styles.css";
import {
  Badge,
  Button,
  DialogActions,
  Download,
  Field,
  FilePreview,
  Form,
  Modal,
  ModuleFrame,
  useModule,
} from "../../../packages/web/ui";
import {
  canApply,
  expenseActions,
  expenseStates,
  financeStatusOptions,
  financeViews,
} from "../shared/policy";
import { ListTools } from "./ListTools";
import { ListResultState } from "../../../packages/web/ListResultState";
import { Payments } from "./Payments";
import { ReceiptPicker } from "./ReceiptPicker";
import { expenseStages } from "./stages";
import "./styles.css";
const status = Object.fromEntries(
  Object.entries(expenseStates).map(([k, v]) => [k, [v.label, v.tone]]),
);
const actionLabels: Record<string, string> = {
  submit: "提交审核",
  approve: "审核通过",
  reject: "退回修改",
  "return-draft": "退回重审",
  "return-supplement": "要求补充材料",
  post: "报销记账",
  confirm: "确认到账",
};
export default function App() {
  const state = useModule("finance"),
    { data, act } = state;
  const initialQuery = new URLSearchParams(location.search);
  const [tab, setTab] = useState(initialQuery.get("view") || ""),
    [query, setQueryValue] = useState(""),
    [filter, setFilterValue] = useState(initialQuery.get("status") || ""),
    [edit, setEdit] = useState<any>(undefined),
    [detail, setDetail] = useState<any>(null),
    [supplement, setSupplement] = useState<any>(null),
    [action, setAction] = useState(""),
    [preview, setPreview] = useState<any>(null),
    [categories, setCategories] = useState(false),
    [error, setError] = useState(""),
    [page, setPage] = useState(1),
    [scope, setScopeValue] = useState("all"),
    [sort, setSortValue] = useState("updated"),
    [late, setLateValue] = useState(false);
  const [paymentCreating, setPaymentCreating] = useState(false);
  const [paymentOpenId, setPaymentOpenId] = useState(
    new URLSearchParams(location.search).get("payment") || "",
  );
  const setQuery = (value: string) => {
    setPage(1);
    setQueryValue(value);
  };
  const setFilter = (value: string) => {
    setPage(1);
    setFilterValue(value);
  };
  const setScope = (value: string) => {
    setPage(1);
    setScopeValue(value);
  };
  const setSort = (value: string) => {
    setPage(1);
    setSortValue(value);
  };
  const setLate = (value: boolean) => {
    setPage(1);
    setLateValue(value);
  };
  const clearFilters = () => {
    setQuery("");
    setFilter("");
    setScope("all");
    setLate(false);
    setPage(1);
  };
  const sequence = useRef(0);
  const previousIdentity = useRef<string | null>(null);
  const views = financeViews(data?.user.role || "member"),
    activeTab = views.some((v) => v.id === tab) ? tab : views[0].id;
  const uid = data?.user.id,
    role = data?.user.role;
  const statusOptions = financeStatusOptions(role || "member");
  const activeFilter = statusOptions.some((option) => option.id === filter)
    ? filter
    : "";
  const {
    result: list,
    error: listError,
    loading: listLoading,
    retry: retryList,
  } = usePagedList(
    "finance",
    "/expenses",
    {
      q: query,
      status: activeFilter,
      page,
      scope,
      sort,
      late: late ? "1" : "0",
    },
    data,
  );
  const expenses = list?.items || [],
    visible = expenses;
  const person = (id: string) =>
    data?.users.find((u: any) => u.id === id)?.name || "成员";
  useRememberedView(
    "finance-expenses",
    uid,
    { tab, query, filter, page, scope, sort, late },
    (v) => {
      setTab(initialQuery.get("view") || v.tab || "");
      setQuery(v.query || "");
      setFilter(initialQuery.get("status") || v.filter || "");
      setScope(
        initialQuery.get("scope") ||
          (initialQuery.get("status") ? "all" : v.scope || "all"),
      );
      setSort(v.sort || "updated");
      setLate(!!v.late);
      setPage(v.page || 1);
    },
    { scope: role === "member" ? "mine" : "actionable" },
  );
  const allowed = detail && data ? expenseActions(data.user, detail) : null;
  async function open(id: string) {
    const seq = ++sequence.current;
    try {
      const value = await api("finance", "/expenses/" + id);
      if (seq === sequence.current) {
        setDetail(value);
        setError("");
      }
    } catch (e) {
      if (seq === sequence.current) {
        setDetail(null);
        setAction("");
        setPreview(null);
        setError((e as Error).message);
      }
    }
  }
  useEffect(() => {
    if (!data) return;
    const params = new URLSearchParams({ view: activeTab });
    if (activeTab === "payments") return;
    if (activeTab === "expenses" && activeFilter)
      params.set("status", activeFilter);
    window.history.replaceState(null, "", `${location.pathname}?${params}`);
  }, [data, activeTab, activeFilter]);
  useEffect(() => {
    ++sequence.current;
    setDetail(null);
    setEdit(undefined);
    setSupplement(null);
    setAction("");
    setPreview(null);
    setCategories(false);
    setPaymentCreating(false);
    setPaymentOpenId("");
    if (previousIdentity.current && previousIdentity.current !== uid) {
      setTab("");
      setFilter("");
      setQuery("");
    }
    previousIdentity.current = uid || null;
    setError("");
  }, [uid, role]);
  useEffect(() => {
    if (detail && !action && edit === undefined && !supplement)
      void open(detail.id);
  }, [data]);
  const pageCount = Math.max(1, Math.ceil((list?.total || 0) / 20)),
    currentPage = Math.min(page, pageCount),
    pageItems = visible;
  return (
    <ModuleFrame
      title={manifest.name}
      module="finance"
      state={state}
      actions={
        <>
          {role === "admin" && activeTab !== "ledger" && (
            <Button secondary onClick={() => setCategories(true)}>
              <Settings2 size={15} />
              费用类别
            </Button>
          )}
          {data && canApply(data.user) && activeTab !== "ledger" && (
            <Button
              onClick={() =>
                activeTab === "payments"
                  ? setPaymentCreating(true)
                  : setEdit(null)
              }
            >
              <Plus size={16} />
              {activeTab === "payments" ? "新建付款申请" : "新建报销申请"}
            </Button>
          )}
        </>
      }
    >
      {data && (
        <>
          {views.length > 1 && (
            <SectionNav
              label="财务导航"
              items={views}
              value={activeTab}
              onChange={setTab}
            />
          )}
          {activeTab === "expenses" && canApply(data.user) && (
            <WorkflowReadiness
              canApply={canApply}
              people={data.users}
              applicantId={uid!}
              roles={[
                { role: "admin", label: "审核人" },
                { role: "accountant", label: "财务人员" },
              ]}
            />
          )}
          {error && (
            <div className="oa-error" role="alert">
              {error}
            </div>
          )}
          {activeTab === "ledger" ? (
            <Ledger data={data} open={open} openPayment={setPaymentOpenId} />
          ) : activeTab === "payments" ? null : (
            <div className="oa-panel finance-expenses">
              <nav className="finance-status-tabs" aria-label="报销状态">
                {[{ id: "", label: "全部" }, ...statusOptions].map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    aria-current={
                      activeFilter === option.id ? "page" : undefined
                    }
                    onClick={() => setFilter(option.id)}
                  >
                    {option.label}
                    <span>
                      {!list
                        ? "—"
                        : option.id
                          ? list?.counts[option.id] || 0
                          : Object.values(list?.counts || {}).reduce(
                              (a: number, b: any) => a + Number(b),
                              0,
                            )}
                    </span>
                  </button>
                ))}
              </nav>
              <div className="oa-toolbar finance-list-toolbar">
                <div className="oa-search">
                  <Search size={16} />
                  <input
                    aria-label="搜索报销"
                    placeholder={
                      role === "member"
                        ? "搜索主题、单号、项目"
                        : "搜索主题、单号、申请人、项目"
                    }
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </div>
                <ListTools
                  {...{ scope, setScope, sort, setSort, late, setLate }}
                />
                <button className="oa-text-link" onClick={clearFilters}>
                  清除
                </button>
              </div>
              <div className="oa-table-wrap oa-data-table oa-finance-table">
                <table className="oa-table">
                  <thead>
                    <tr>
                      <th>申请事项</th>
                      <th>申请人</th>
                      <th>申请日期</th>
                      <th className="finance-amount-column">金额（元）</th>
                      <th>状态</th>
                      <th aria-label="操作" />
                    </tr>
                  </thead>
                  <tbody>
                    {pageItems.map((expense: any) => (
                      <tr key={expense.id}>
                        <td>
                          <button
                            className="oa-text-link finance-title"
                            onClick={() => void open(expense.id)}
                          >
                            {expense.title}
                          </button>
                          <span className="oa-sub">{expense.code}</span>
                        </td>
                        <td>{person(expense.applicant_id)}</td>
                        <td>{expense.created_at.slice(0, 10)}</td>
                        <td className="oa-money">{amount(expense.total)}</td>
                        <td>
                          <Badge tone={status[expense.status][1]}>
                            {status[expense.status][0]}
                          </Badge>
                        </td>
                        <td>
                          <button
                            className="oa-text-link"
                            onClick={() => void open(expense.id)}
                          >
                            查看 <ArrowUpRight size={13} />
                          </button>
                        </td>
                      </tr>
                    ))}
                    {!visible.length && (
                      <tr>
                        <td colSpan={6}>
                          <ListResultState
                            loading={listLoading}
                            error={listError}
                            retry={retryList}
                            filtered={
                              !!(
                                query ||
                                activeFilter ||
                                scope !== "all" ||
                                late
                              )
                            }
                            clear={clearFilters}
                            empty="暂无报销单"
                          />
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="oa-pagination">
                <span>
                  {list
                    ? `共 ${list.total} 笔 · ${currentPage} / ${pageCount} 页`
                    : listLoading
                      ? "正在加载…"
                      : "列表未加载"}
                </span>
                <Button
                  secondary
                  disabled={!list || currentPage === 1}
                  onClick={() => setPage(currentPage - 1)}
                >
                  上一页
                </Button>
                <Button
                  secondary
                  disabled={!list || currentPage === pageCount}
                  onClick={() => setPage(currentPage + 1)}
                >
                  下一页
                </Button>
              </div>
            </div>
          )}
        </>
      )}
      {data && (activeTab === "payments" || paymentOpenId) && (
        <Payments
          state={state}
          active={activeTab === "payments"}
          creating={paymentCreating}
          closeCreate={() => setPaymentCreating(false)}
          openId={paymentOpenId}
          closeOpen={() => setPaymentOpenId("")}
        />
      )}
      {edit !== undefined && data && canApply(data.user) && (
        <ExpenseEditor
          state={state}
          expense={edit}
          onPreview={setPreview}
          close={() => setEdit(undefined)}
          saved={async (id) => {
            setEdit(undefined);
            await open(id);
          }}
        />
      )}
      {supplement && data && canApply(data.user) && (
        <SupplementEditor
          expense={supplement}
          act={act}
          onPreview={setPreview}
          close={() => setSupplement(null)}
          saved={async (id) => {
            setSupplement(null);
            await open(id);
          }}
        />
      )}
      {detail && data && (
        <Modal
          title={detail.title}
          subtitle={detail.code}
          bodyClassName="finance-detail-body"
          wide
          onClose={() => {
            ++sequence.current;
            setDetail(null);
          }}
        >
          <RecordActions
            module="finance"
            path={"/expenses/" + detail.id}
            name={detail.code}
          />
          <div className="finance-detail-summary">
            <div>
              <span>申请金额</span>
              <strong>¥ {amount(detail.total)}</strong>
            </div>
            <Badge tone={status[detail.status][1]}>
              {status[detail.status][0]}
            </Badge>
          </div>
          <WorkflowNotice
            canApply={canApply}
            stage={expenseStages[detail.status]}
            applicantId={detail.applicant_id}
            people={data.users}
            note={detail.return_reason}
          />
          <div className="oa-detail-meta finance-detail-meta">
            <div>
              <small>申请人</small>
              {person(detail.applicant_id)}
            </div>
            <div>
              <small>申请日期</small>
              {detail.created_at.slice(0, 10)}
            </div>
          </div>
          <Field label="项目名称">
            <p className="oa-field-value">{detail.project_name || "—"}</p>
          </Field>
          <section className="finance-description" aria-label="申请说明">
            <h3 className="oa-section-title">申请说明</h3>
            <p className="finance-note-text">{detail.description || "—"}</p>
          </section>
          <h3 className="oa-section-title">费用明细</h3>
          <div className="finance-line-list">
            {detail.items.map((item: any, index: number) => {
              const receipts = detail.receipts.filter(
                (r: any) => r.expense_item_id === item.id,
              );
              return (
                <section
                  className="finance-line-card"
                  key={item.id}
                  aria-label={`第${index + 1}项费用明细`}
                >
                  <header>
                    <div>
                      <span className="finance-line-index">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <strong>{item.category_name}</strong>
                      <small>{item.expense_date}</small>
                    </div>
                    <strong className="oa-money">
                      ¥ {amount(item.amount)}
                    </strong>
                  </header>
                  <p className="finance-line-description">{item.description}</p>
                  <div className="finance-line-receipts">
                    <h4>
                      <Paperclip size={15} />
                      费用凭证 <Badge>{receipts.length}</Badge>
                    </h4>
                    <ReceiptList receipts={receipts} onPreview={setPreview} />
                  </div>
                </section>
              );
            })}
          </div>

          {["posted", "archived"].includes(detail.status) && (
            <section className="finance-payment" aria-label="付款信息">
              <h3 className="oa-section-title">付款信息</h3>
              <div className="oa-detail-meta">
                <div>
                  <small>实际报销日期</small>
                  {detail.payment_date || "—"}
                </div>
                <div>
                  <small>办理人</small>
                  {detail.paid_by ? person(detail.paid_by) : "—"}
                </div>
                {detail.status === "archived" && (
                  <div>
                    <small>确认到账时间</small>
                    {dateLabel(detail.confirmed_at)}
                  </div>
                )}
                <div className="finance-payment-reference">
                  <small>付款流水 / 备注</small>
                  {detail.payment_reference || "—"}
                </div>
              </div>
            </section>
          )}
          <section className="finance-history" aria-label="处理记录">
            <h3 className="oa-section-title">处理记录</h3>
            <ul className="oa-history">
              {detail.history.length === 0 && (
                <li className="finance-history-empty">暂无处理记录</li>
              )}
              {detail.history.map((h: any) => (
                <li key={h.id}>
                  <p>
                    {h.action}
                    {h.note ? " · " + h.note : ""}
                  </p>
                  <small>
                    {person(h.actor_id)} · {dateLabel(h.created_at)}
                  </small>
                </li>
              ))}
            </ul>
          </section>
          {allowed && Object.values(allowed).some(Boolean) && (
            <DialogActions>
              {allowed.edit && (
                <Button
                  secondary
                  onClick={() => {
                    setEdit(detail);
                    setDetail(null);
                  }}
                >
                  编辑申请
                </Button>
              )}
              {allowed.submit && (
                <Button onClick={() => setAction("submit")}>提交审核</Button>
              )}
              {allowed.supplement && (
                <Button
                  onClick={() => {
                    setSupplement(detail);
                    setDetail(null);
                  }}
                >
                  补充材料
                </Button>
              )}
              {allowed.review && (
                <>
                  <Button secondary danger onClick={() => setAction("reject")}>
                    退回修改
                  </Button>
                  <Button onClick={() => setAction("approve")}>审核通过</Button>
                </>
              )}
              {allowed.return && (
                <>
                  <Button
                    secondary
                    danger
                    onClick={() => setAction("return-draft")}
                  >
                    退回重审
                  </Button>
                  {detail.status === "approved" && (
                    <Button
                      secondary
                      onClick={() => setAction("return-supplement")}
                    >
                      要求补充材料
                    </Button>
                  )}
                </>
              )}
              {allowed.post && (
                <Button onClick={() => setAction("post")}>报销记账</Button>
              )}
              {allowed.confirm && (
                <Button onClick={() => setAction("confirm")}>确认到账</Button>
              )}
            </DialogActions>
          )}
        </Modal>
      )}
      {action && detail && (
        <Modal title={actionLabels[action]} onClose={() => setAction("")}>
          <Form
            submit={actionLabels[action]}
            submitDanger={[
              "reject",
              "return-draft",
              "return-supplement",
            ].includes(action)}
            onCancel={() => setAction("")}
            onSubmit={async (f) => {
              const eid = detail.id;
              let path = "/expenses/" + eid + "/" + action,
                body: any = {};
              if (["approve", "reject"].includes(action)) {
                path = "/expenses/" + eid + "/review";
                body = {
                  approve: action === "approve",
                  note: f.get("note") || "",
                };
              } else if (action.startsWith("return-")) {
                path = "/expenses/" + eid + "/return";
                body = { mode: action.slice(7), reason: f.get("note") };
              } else if (action === "post")
                body = {
                  posting_date: f.get("posting_date"),
                  payment_date: f.get("payment_date"),
                  payment_reference: f.get("payment_reference"),
                  note: f.get("note") || "",
                };
              await act(path, body, "POST", "操作已完成", {
                "If-Match": String(detail.revision),
              });
              setAction("");
              setDetail(null);
              setPreview(null);
            }}
          >
            <div className="finance-action-summary">
              <strong>{detail.title}</strong>
              <span>¥ {amount(detail.total)}</span>
            </div>
            {action === "confirm" && (
              <div className="oa-detail-meta">
                <div>
                  <small>实际报销日期</small>
                  {detail.payment_date}
                </div>
                <div>
                  <small>付款流水 / 备注</small>
                  {detail.payment_reference}
                </div>
              </div>
            )}
            {action === "post" && (
              <>
                <Field label="实际报销日期">
                  <input
                    name="payment_date"
                    type="date"
                    defaultValue={today()}
                    max={today()}
                    required
                  />
                </Field>
                <Field label="付款凭证 / 流水备注">
                  <input
                    name="payment_reference"
                    required
                    maxLength={240}
                    placeholder="填写可核对的付款凭证或流水备注"
                  />
                </Field>
              </>
            )}
            {action === "post" && (
              <Field label="记账日期">
                <input
                  name="posting_date"
                  type="date"
                  defaultValue={today()}
                  max={today()}
                  required
                />
              </Field>
            )}
            {[
              "approve",
              "reject",
              "return-draft",
              "return-supplement",
              "post",
            ].includes(action) && (
              <Field
                label={
                  action === "return-supplement"
                    ? "需要补充的材料及原因"
                    : ["reject", "return-draft"].includes(action)
                      ? "退回原因"
                      : "处理说明"
                }
              >
                <textarea
                  name="note"
                  maxLength={1000}
                  required={[
                    "reject",
                    "return-draft",
                    "return-supplement",
                  ].includes(action)}
                  rows={3}
                />
              </Field>
            )}
          </Form>
        </Modal>
      )}
      {preview && (
        <Modal title={preview.name} wide onClose={() => setPreview(null)}>
          <div className="finance-preview-toolbar">
            <Download
              module="finance"
              path={"/receipts/" + preview.id + "/content?download=1"}
              name={preview.name}
            >
              <DownloadIcon size={15} /> 下载凭证
            </Download>
          </div>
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
function ReceiptList({
  receipts,
  onPreview,
  onRemove,
}: {
  receipts: any[];
  onPreview: (receipt: any) => void;
  onRemove?: (receipt: any) => void;
}) {
  return (
    <>
      {receipts.length === 0 && <p className="oa-muted">暂无凭证</p>}
      {receipts.map((receipt) => (
        <div className="oa-file-line" key={receipt.id}>
          <FileText size={18} />
          <div>
            <button
              type="button"
              className="oa-text-link"
              onClick={() => onPreview(receipt)}
            >
              {receipt.name}
            </button>
            <small>{bytes(receipt.size)}</small>
          </div>
          <Download
            module="finance"
            path={"/receipts/" + receipt.id + "/content?download=1"}
            name={receipt.name}
          >
            <DownloadIcon size={15} />
            下载
          </Download>
          {onRemove && (
            <button
              type="button"
              className="oa-icon"
              aria-label={"移除" + receipt.name}
              onClick={() => onRemove(receipt)}
            >
              <Trash2 size={16} />
            </button>
          )}
        </div>
      ))}
    </>
  );
}
function SupplementEditor({
  expense,
  act,
  onPreview,
  close,
  saved,
}: {
  expense: any;
  act: ReturnType<typeof useModule>["act"];
  onPreview: (receipt: any) => void;
  close: () => void;
  saved: (id: string) => Promise<void>;
}) {
  const [files, setFiles] = useState<Record<string, File[]>>({});
  const [receipts, setReceipts] = useState<any[]>(expense.receipts);
  const [revision, setRevision] = useState(expense.revision);
  return (
    <Modal title="补充材料" subtitle={expense.code} wide onClose={close}>
      <Form
        submit="提交补充材料"
        onCancel={close}
        onSubmit={async (form) => {
          const note = String(form.get("note") || "").trim();
          const pending = Object.values(files).flat();
          const uploadedThisRound = receipts.some(
            (receipt) =>
              receipt.kind === "supplement" &&
              receipt.supplement_round === expense.supplement_round,
          );
          if (!note && !pending.length && !uploadedThisRound)
            throw new Error("请填写补充说明或添加凭证");
          let currentRevision = revision;
          for (const item of expense.items) {
            for (const file of files[item.id] || []) {
              const body = new FormData();
              body.set("file", file);
              const result = await act(
                `/expenses/${expense.id}/items/${item.id}/receipts`,
                body,
                "POST",
                "凭证已上传",
                { "If-Match": String(currentRevision) },
              );
              currentRevision = result.revision;
              setRevision(currentRevision);
              setReceipts((old) => [
                ...old,
                {
                  id: result.id,
                  expense_item_id: item.id,
                  name: file.name,
                  size: file.size,
                  mime_type: file.type,
                  kind: "supplement",
                  supplement_round: expense.supplement_round,
                },
              ]);
              setFiles((old) => ({
                ...old,
                [item.id]: (old[item.id] || []).filter(
                  (value) => value !== file,
                ),
              }));
            }
          }
          await act(
            `/expenses/${expense.id}/supplement`,
            { note },
            "POST",
            "补充材料已交财务",
            { "If-Match": String(currentRevision) },
          );
          await saved(expense.id);
        }}
      >
        <div className="finance-action-summary">
          <strong>{expense.title}</strong>
          <span>¥ {amount(expense.total)}</span>
        </div>
        <section className="finance-description" aria-label="补充要求">
          <h3 className="oa-section-title">补充要求</h3>
          <p className="finance-note-text">{expense.return_reason || "—"}</p>
        </section>
        <h3 className="oa-section-title">费用明细</h3>
        <div className="finance-line-list">
          {expense.items.map((item: any, index: number) => (
            <section
              className="finance-line-card"
              key={item.id}
              aria-label={`第${index + 1}项费用明细`}
            >
              <header>
                <div>
                  <span className="finance-line-index">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <strong>{item.category_name}</strong>
                  <small>{item.expense_date}</small>
                </div>
                <strong className="oa-money">¥ {amount(item.amount)}</strong>
              </header>
              <p className="finance-line-description">{item.description}</p>
              <div className="finance-line-receipts">
                <h4>
                  <Paperclip size={15} />
                  费用凭证
                </h4>
                <ReceiptList
                  receipts={receipts.filter(
                    (receipt) => receipt.expense_item_id === item.id,
                  )}
                  onPreview={onPreview}
                />
                <ReceiptPicker
                  label={`第${index + 1}项费用凭证`}
                  files={files[item.id] || []}
                  onChange={(value) =>
                    setFiles((old) => ({ ...old, [item.id]: value }))
                  }
                />
              </div>
            </section>
          ))}
        </div>
        <Field label="补充说明">
          <textarea
            name="note"
            className="finance-note-text"
            rows={3}
            maxLength={4000}
          />
        </Field>
      </Form>
    </Modal>
  );
}
function ExpenseEditor({
  state,
  expense,
  close,
  saved,
  onPreview,
}: {
  state: any;
  expense: any;
  close: () => void;
  saved: (id: string) => Promise<void>;
  onPreview: (receipt: any) => void;
}) {
  const { data, act } = state;
  const active = data.categories.filter((c: any) => c.active);
  const blank = () => ({
    clientKey: crypto.randomUUID(),
    category_id: active[0]?.id || "",
    expense_date: today(),
    description: "",
    amount: "",
    files: [] as File[],
  });
  const [items, setItems] = useState<any[]>(
    () =>
      expense?.items.map((i: any) => ({
        ...i,
        clientKey: i.id,
        files: [],
      })) || [blank()],
  );
  const [draftId, setDraftId] = useState(expense?.id || ""),
    [draftRevision, setDraftRevision] = useState(expense?.revision);
  const [savedReceipts, setSavedReceipts] = useState<any[]>(
    expense?.receipts || [],
  );
  const [removing, setRemoving] = useState<any>(null);
  const update = (index: number, key: string, value: string | File[]) =>
    setItems((old) =>
      old.map((item, i) => (i === index ? { ...item, [key]: value } : item)),
    );
  return (
    <>
      <Modal title={expense ? "编辑报销单" : "新建报销单"} wide onClose={close}>
        <Form
          draft={{
            key: "expense:" + (expense?.id || "new"),
            revision: expense?.revision,
            serverId: expense ? undefined : draftId,
            openSaved: saved,
            extra: items.map(({ files, ...item }) => ({ ...item, files: [] })),
            restoreExtra: (v) => {
              if (Array.isArray(v)) setItems(v);
            },
          }}
          submit="提交审核"
          secondarySubmit={{ label: "保存草稿", value: "draft" }}
          onCancel={close}
          onSubmit={async (f, intent) => {
            const payload = {
              title: f.get("title"),
              project_name: f.get("project_name"),
              description: f.get("description"),
              items: items.map(
                ({ id, category_id, expense_date, description, amount }) => ({
                  ...(id ? { id } : {}),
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
            setItems((old) =>
              old.map((item, index) => ({
                ...item,
                id: result.items[index].id,
              })),
            );
            for (let index = 0; index < items.length; index++) {
              const item = items[index],
                itemId = result.items[index].id;
              for (const file of item.files as File[]) {
                const body = new FormData();
                body.set("file", file);
                const uploaded = await act(
                  `/expenses/${eid}/items/${itemId}/receipts`,
                  body,
                  "POST",
                  "凭证已上传",
                  { "If-Match": String(revision) },
                );
                revision = uploaded.revision;
                setDraftRevision(revision);
                setSavedReceipts((old) => [
                  ...old,
                  {
                    id: uploaded.id,
                    expense_item_id: itemId,
                    name: file.name,
                    size: file.size,
                    mime_type: file.type,
                  },
                ]);
                setItems((old) =>
                  old.map((current) =>
                    current.clientKey === item.clientKey
                      ? {
                          ...current,
                          files: current.files.filter((f: File) => f !== file),
                        }
                      : current,
                  ),
                );
              }
            }
            if (intent !== "draft") {
              await act(
                "/expenses/" + eid + "/submit",
                {},
                "POST",
                "已提交审核",
                {
                  "If-Match": String(revision),
                },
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
              placeholder="例如：客户现场差旅报销"
            />
          </Field>
          <Field label="项目名称">
            <input
              name="project_name"
              maxLength={160}
              defaultValue={expense?.project_name || ""}
            />
          </Field>
          <Field label="申请说明">
            <textarea
              className="finance-note-text"
              name="description"
              defaultValue={expense?.description}
              maxLength={4000}
              rows={3}
            />
          </Field>
          <h3 className="oa-section-title">费用明细</h3>
          <div className="finance-line-list">
            {items.map((item, index) => {
              const receipts = savedReceipts.filter(
                (r: any) => r.expense_item_id === item.id,
              );
              return (
                <section
                  className="finance-line-card"
                  key={item.clientKey}
                  aria-label={`第${index + 1}项费用`}
                >
                  <header>
                    <strong>
                      <span className="finance-line-index">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      费用明细
                    </strong>
                    <button
                      type="button"
                      className="oa-icon"
                      disabled={items.length === 1 || receipts.length > 0}
                      aria-label={`删除第${index + 1}项费用`}
                      onClick={() =>
                        setItems((old) => old.filter((_, i) => i !== index))
                      }
                    >
                      <Trash2 size={16} />
                    </button>
                  </header>
                  <div className="finance-line-fields">
                    <Field label="费用类别">
                      <select
                        aria-label={`第${index + 1}项费用类别`}
                        required
                        value={item.category_id}
                        onChange={(e) =>
                          update(index, "category_id", e.target.value)
                        }
                      >
                        <option value="">请选择</option>
                        {active.map((c: any) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="发生日期">
                      <input
                        aria-label={`第${index + 1}项发生日期`}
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
                        aria-label={`第${index + 1}项金额`}
                        type="text"
                        inputMode="decimal"
                        required
                        pattern="[0-9]+(\.[0-9]{1,2})?"
                        placeholder="0.00"
                        value={item.amount}
                        onChange={(e) =>
                          update(index, "amount", e.target.value)
                        }
                      />
                    </Field>
                  </div>
                  <Field label="费用说明">
                    <input
                      aria-label={`第${index + 1}项费用说明`}
                      required
                      maxLength={300}
                      value={item.description}
                      placeholder="例如：高铁车票、酒店住宿"
                      onChange={(e) =>
                        update(index, "description", e.target.value)
                      }
                    />
                  </Field>
                  <div className="finance-line-receipts">
                    <h4>
                      <Paperclip size={15} />
                      费用凭证 <small>提交时必填</small>
                    </h4>
                    <ReceiptList
                      receipts={receipts}
                      onPreview={onPreview}
                      onRemove={setRemoving}
                    />
                    <ReceiptPicker
                      label={`第${index + 1}项费用凭证`}
                      files={item.files}
                      onChange={(files) => update(index, "files", files)}
                    />
                  </div>
                </section>
              );
            })}
          </div>
          <div className="oa-toolbar" style={{ marginTop: 15 }}>
            <Button
              type="button"
              secondary
              disabled={items.length >= 100}
              onClick={() => setItems((old) => [...old, blank()])}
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
        </Form>
      </Modal>
      {removing && (
        <Modal title="移除凭证" onClose={() => setRemoving(null)}>
          <Form
            submit="移除凭证"
            submitDanger
            onCancel={() => setRemoving(null)}
            onSubmit={async () => {
              const result = await act(
                "/receipts/" + removing.id,
                {},
                "DELETE",
                "凭证已移除",
                {
                  "If-Match": String(draftRevision),
                },
              );
              setDraftRevision(result.revision);
              setSavedReceipts((old) =>
                old.filter((receipt) => receipt.id !== removing.id),
              );
              setRemoving(null);
            }}
          >
            <p>{removing.name}</p>
          </Form>
        </Modal>
      )}
    </>
  );
}
function Ledger({
  data,
  open,
  openPayment,
}: {
  data: any;
  open: (id: string) => Promise<void>;
  openPayment: (id: string) => void;
}) {
  const [source, updateSource] = useState(""),
    [page, setPage] = useState(1);
  const [from, updateFrom] = useState(""),
    [to, updateTo] = useState(""),
    [category, updateCategory] = useState(""),
    [applicant, updateApplicant] = useState("");
  const setSource = (value: string) => {
    updateSource(value);
    setPage(1);
  };
  const setFrom = (value: string) => {
    updateFrom(value);
    setPage(1);
  };
  const setTo = (value: string) => {
    updateTo(value);
    setPage(1);
  };
  const setCategory = (value: string) => {
    updateCategory(value);
    setPage(1);
  };
  const setApplicant = (value: string) => {
    updateApplicant(value);
    setPage(1);
  };
  useRememberedView(
    "finance-ledger",
    data.user.id,
    { source, from, to, category, applicant, page },
    (v) => {
      setSource(v.source || "");
      setFrom(v.from || "");
      setTo(v.to || "");
      setCategory(v.category || "");
      setApplicant(v.applicant || "");
      setPage(v.page || 1);
    },
  );
  const queryValues = {
    page: String(page),
    ...(source ? { source } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(category ? { category_id: category } : {}),
    ...(applicant ? { applicant_id: applicant } : {}),
  };
  const query = new URLSearchParams(queryValues).toString();
  const {
    result: ledger,
    error,
    loading,
    retry,
  } = usePagedList("finance", "/spending-ledger", queryValues, data);
  const clearFilters = () => {
    setSource("");
    setFrom("");
    setTo("");
    setCategory("");
    setApplicant("");
    setPage(1);
  };
  return (
    <>
      <div className="oa-toolbar">
        <select
          aria-label="台账来源"
          value={source}
          onChange={(e) => setSource(e.target.value)}
        >
          <option value="">全部来源</option>
          <option value="expenses">垫付报销</option>
          <option value="payments">对公支付</option>
        </select>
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
        <button className="oa-text-link" onClick={clearFilters}>
          清除筛选
        </button>
        <div style={{ marginLeft: "auto" }}>
          <Download
            module="finance"
            path={"/spending-ledger?" + query + "&format=csv"}
            name="支出台账.csv"
          >
            <DownloadIcon size={15} />
            导出台账
          </Download>
        </div>
      </div>
      <div className="oa-panel">
        <div className="oa-panel-heading">
          <h3>支出台账</h3>
          <span>
            合计{" "}
            <strong style={{ color: "#059669", marginLeft: 10 }}>
              {ledger ? `¥ ${amount(ledger.total)}` : "—"}
            </strong>
          </span>
        </div>
        <div className="oa-table-wrap finance-spending-table">
          <table className="oa-table">
            <thead>
              <tr>
                <th>记账日期</th>
                <th>来源</th>
                <th>单号</th>
                <th>收款对象</th>
                <th>申请人</th>
                <th>费用类别</th>
                <th>费用内容</th>
                <th style={{ textAlign: "right" }}>金额（元）</th>
              </tr>
            </thead>
            <tbody>
              {ledger?.entries.map((e: any, i: number) => (
                <tr key={e.id + ":" + i}>
                  <td>{e.posting_date}</td>
                  <td>{e.source === "payments" ? "对公支付" : "垫付报销"}</td>
                  <td>
                    <button
                      className="oa-text-link"
                      onClick={() =>
                        e.source === "payments"
                          ? openPayment(e.request_id)
                          : void open(e.request_id)
                      }
                    >
                      {e.code}
                    </button>
                  </td>
                  <td>{e.payee}</td>
                  <td>
                    {data.users.find((u: any) => u.id === e.applicant_id)?.name}
                  </td>
                  <td>{e.category_name}</td>
                  <td>
                    <span className="finance-ledger-content">
                      {e.description}
                    </span>
                  </td>
                  <td className="oa-money">{amount(e.amount)}</td>
                </tr>
              ))}
              {!ledger?.entries.length && (
                <tr>
                  <td colSpan={8}>
                    <ListResultState
                      loading={loading}
                      error={error}
                      retry={retry}
                      filtered={
                        !!(source || from || to || category || applicant)
                      }
                      clear={clearFilters}
                      empty="暂无记账记录"
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="oa-pagination">
          <span>
            {ledger
              ? `共 ${ledger.totalRows} 条 · ${ledger.page} / ${Math.max(1, Math.ceil(ledger.totalRows / 20))} 页`
              : loading
                ? "正在加载…"
                : "列表未加载"}
          </span>
          <Button
            secondary
            disabled={!ledger || ledger.page <= 1}
            onClick={() => setPage(ledger.page - 1)}
          >
            上一页
          </Button>
          <Button
            secondary
            disabled={!ledger || ledger.page * 20 >= ledger.totalRows}
            onClick={() => setPage(ledger.page + 1)}
          >
            下一页
          </Button>
        </div>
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
