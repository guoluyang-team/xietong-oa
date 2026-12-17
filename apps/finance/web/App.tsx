import { SectionNav } from "../../../packages/web/AppShell";
import {
  financeViews,
  expenseActions,
  expenseStates,
  canReadExpense,
  financeStatusOptions,
  canApply,
} from "../shared/policy";
import React, { useState, useEffect, useRef } from "react";
import {
  Plus,
  Search,
  FileText,
  Trash2,
  ArrowUpRight,
  Settings2,
  Download as DownloadIcon,
  Paperclip,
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
  Download,
  FilePreview,
} from "../../../packages/web/ui";
import {
  api,
  today,
  amount,
  dateLabel,
  bytes,
} from "../../../packages/web/api";
import "../../../packages/web/styles.css";
import "./styles.css";
import { ReceiptPicker } from "./ReceiptPicker";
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
  "report-payment": "反馈未到账",
};
export default function App() {
  const state = useModule("finance"),
    { data, act } = state;
  const initialQuery = new URLSearchParams(location.search);
  const [tab, setTab] = useState(initialQuery.get("view") || ""),
    [query, setQuery] = useState(""),
    [filter, setFilter] = useState(initialQuery.get("status") || ""),
    [edit, setEdit] = useState<any>(undefined),
    [detail, setDetail] = useState<any>(null),
    [action, setAction] = useState(""),
    [preview, setPreview] = useState<any>(null),
    [categories, setCategories] = useState(false),
    [error, setError] = useState(""),
    [page, setPage] = useState(1);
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
  const expenses = data?.expenses || [];
  const source = data
    ? expenses.filter((expense: any) => canReadExpense(data.user, expense))
    : [];
  const person = (id: string) =>
    data?.users.find((u: any) => u.id === id)?.name || "成员";
  const visible = source.filter(
    (e: any) =>
      (!activeFilter || e.status === activeFilter) &&
      (e.title + e.code + e.project_name + person(e.applicant_id))
        .toLowerCase()
        .includes(query.toLowerCase()),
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
    setPage(1);
  }, [activeTab, query, activeFilter]);
  useEffect(() => {
    if (!data) return;
    const params = new URLSearchParams({ view: activeTab });
    if (activeTab === "expenses" && activeFilter)
      params.set("status", activeFilter);
    window.history.replaceState(null, "", `${location.pathname}?${params}`);
  }, [data, activeTab, activeFilter]);
  useEffect(() => {
    ++sequence.current;
    setDetail(null);
    setEdit(undefined);
    setAction("");
    setPreview(null);
    setCategories(false);
    if (previousIdentity.current && previousIdentity.current !== uid) {
      setTab("");
      setFilter("");
      setQuery("");
    }
    previousIdentity.current = uid || null;
    setError("");
  }, [uid, role]);
  useEffect(() => {
    if (!detail || !data) return;
    const latest = expenses.find((e: any) => e.id === detail.id);
    if (!latest) {
      ++sequence.current;
      setDetail(null);
      setAction("");
      setPreview(null);
    } else if (
      latest.revision !== detail.revision &&
      !action &&
      edit === undefined
    )
      void open(detail.id);
  }, [data]);
  const renderReceipt = (r: any) => (
    <div className="oa-file-line" key={r.id}>
      <FileText size={18} />
      <div>
        <button className="oa-text-link" onClick={() => setPreview(r)}>
          {r.name}
        </button>
        <small className="oa-sub">
          {r.kind === "supplement" ? "补充材料 · " : ""}
          {bytes(r.size)}
        </small>
      </div>
      <Download
        module="finance"
        path={"/receipts/" + r.id + "/content?download=1"}
        name={r.name}
      >
        <DownloadIcon size={15} />
        下载
      </Download>
      {role === "member" && (
        <button
          className="oa-icon"
          disabled={!allowed?.edit}
          aria-label={"移除" + r.name}
          onClick={() => setAction("receipt:" + r.id)}
        >
          <Trash2 size={16} />
        </button>
      )}
    </div>
  );
  const pageCount = Math.max(1, Math.ceil(visible.length / 20)),
    currentPage = Math.min(page, pageCount),
    pageItems = visible.slice((currentPage - 1) * 20, currentPage * 20);
  return (
    <ModuleFrame
      module="finance"
      state={state}
      actions={
        <>
          {role === "admin" && (
            <Button secondary onClick={() => setCategories(true)}>
              <Settings2 size={15} />
              费用类别
            </Button>
          )}
          {role === "member" && (
            <Button onClick={() => setEdit(null)}>
              <Plus size={16} />
              新建申请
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
          {error && (
            <div className="oa-error" role="alert">
              {error}
            </div>
          )}
          {activeTab === "ledger" ? (
            <Ledger data={data} open={open} />
          ) : (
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
                      {option.id
                        ? source.filter(
                            (expense: any) => expense.status === option.id,
                          ).length
                        : source.length}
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
                <button
                  className="oa-text-link"
                  disabled={!query}
                  onClick={() => setQuery("")}
                >
                  清除
                </button>
              </div>
              <div className="oa-table-wrap oa-finance-table">
                <table className="oa-table">
                  <thead>
                    <tr>
                      <th>申请事项</th>
                      {role !== "member" && <th>申请人</th>}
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
                        {role !== "member" && (
                          <td>{person(expense.applicant_id)}</td>
                        )}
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
                        <td colSpan={role === "member" ? 5 : 6}>
                          <Empty>
                            {query
                              ? "没有找到匹配的报销单"
                              : activeFilter
                                ? `暂无${expenseStates[activeFilter as keyof typeof expenseStates].label}的报销单`
                                : "暂无报销单"}
                          </Empty>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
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
            </div>
          )}
        </>
      )}
      {edit !== undefined && data && canApply(data.user) && (
        <ExpenseEditor
          state={state}
          expense={edit}
          close={() => setEdit(undefined)}
          saved={async (id) => {
            setEdit(undefined);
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
          <div className="finance-detail-summary">
            <div>
              <span>申请金额</span>
              <strong>¥ {amount(detail.total)}</strong>
            </div>
            <Badge tone={status[detail.status][1]}>
              {status[detail.status][0]}
            </Badge>
          </div>
          <div className="oa-detail-meta finance-detail-meta">
            <div>
              <small>申请人</small>
              {person(detail.applicant_id)}
            </div>
            <div>
              <small>申请日期</small>
              {detail.created_at.slice(0, 10)}
            </div>
            <div>
              <small>审核人</small>
              {detail.reviewed_by ? person(detail.reviewed_by) : "—"}
            </div>
            <div>
              <small>关联项目</small>
              {detail.project_name || "未关联"}
            </div>
          </div>
          <section className="finance-description" aria-label="申请说明">
            <h3 className="oa-section-title">申请说明</h3>
            <p className="finance-note-text">
              {detail.description || "未填写"}
            </p>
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
                    {receipts.map(renderReceipt)}
                    {!receipts.length && (
                      <p className="oa-muted">尚未添加凭证</p>
                    )}
                    {role === "member" && (
                      <ReceiptUpload
                        expense={detail}
                        item={item}
                        index={index}
                        editable={!!(allowed?.edit || allowed?.supplement)}
                        act={act}
                        refresh={() => open(detail.id)}
                      />
                    )}
                  </div>
                </section>
              );
            })}
          </div>
          <div className="finance-notes">
            <section aria-label="退回或补充要求">
              <h3 className="oa-section-title">退回 / 补充要求</h3>
              <p className="finance-note-text">
                {detail.return_reason || "无"}
              </p>
            </section>
            <section aria-label="补充说明">
              {role === "member" ? (
                <Form
                  key={detail.id + ":" + detail.supplement_round}
                  submit="提交补充材料"
                  disabled={!allowed?.supplement}
                  onSubmit={async (f) => {
                    await act(
                      "/expenses/" + detail.id + "/supplement",
                      { note: f.get("note") },
                      "POST",
                      "补充材料已交财务",
                      { "If-Match": String(detail.revision) },
                    );
                    setDetail(null);
                  }}
                >
                  <Field label="补充说明">
                    <textarea
                      className="finance-note-text"
                      name="note"
                      rows={3}
                      maxLength={4000}
                      defaultValue={detail.supplement_note || ""}
                      placeholder="未填写"
                    />
                  </Field>
                </Form>
              ) : (
                <>
                  <h3 className="oa-section-title">补充说明</h3>
                  <p className="finance-note-text">
                    {detail.supplement_note || "未填写"}
                  </p>
                </>
              )}
            </section>
          </div>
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
              <div>
                <small>确认到账时间</small>
                {detail.confirmed_at ? dateLabel(detail.confirmed_at) : "—"}
              </div>
              <div className="finance-payment-reference">
                <small>付款流水 / 备注</small>
                {detail.payment_reference || "未填写"}
              </div>
            </div>
          </section>
          <section className="finance-history" aria-label="处理记录">
            <h3 className="oa-section-title">
              处理记录 <Badge>{detail.history.length}</Badge>
            </h3>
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
          <footer className="oa-form-actions finance-actions">
            {role === "member" && (
              <>
                <Button
                  secondary
                  disabled={!allowed?.edit}
                  onClick={() => {
                    setEdit(detail);
                    setDetail(null);
                  }}
                >
                  编辑申请
                </Button>
                <Button
                  disabled={!allowed?.submit}
                  onClick={() => setAction("submit")}
                >
                  提交审核
                </Button>
              </>
            )}
            {role === "admin" && (
              <>
                <Button
                  secondary
                  danger
                  disabled={!allowed?.review}
                  onClick={() => setAction("reject")}
                >
                  退回修改
                </Button>
                <Button
                  disabled={!allowed?.review}
                  onClick={() => setAction("approve")}
                >
                  审核通过
                </Button>
              </>
            )}
            {role === "accountant" && (
              <>
                <Button
                  secondary
                  danger
                  disabled={!allowed?.return}
                  onClick={() => setAction("return-draft")}
                >
                  退回重审
                </Button>
                <Button
                  secondary
                  disabled={!allowed?.return || detail.status !== "approved"}
                  onClick={() => setAction("return-supplement")}
                >
                  要求补充材料
                </Button>
              </>
            )}
            {role === "accountant" && (
              <Button
                disabled={!allowed?.post}
                onClick={() => setAction("post")}
              >
                报销记账
              </Button>
            )}
            {role === "member" && (
              <Button
                secondary
                disabled={!allowed?.report}
                onClick={() => setAction("report-payment")}
              >
                反馈未到账
              </Button>
            )}
            {role === "member" && (
              <Button
                disabled={!allowed?.confirm}
                onClick={() => setAction("confirm")}
              >
                确认到账
              </Button>
            )}
          </footer>
        </Modal>
      )}
      {action && detail && (
        <Modal
          title={
            action.startsWith("receipt:") ? "移除凭证" : actionLabels[action]
          }
          onClose={() => setAction("")}
        >
          <Form
            submit={
              action.startsWith("receipt:") ? "移除凭证" : actionLabels[action]
            }
            onCancel={() => setAction("")}
            onSubmit={async (f) => {
              const eid = detail.id;
              let path = "/expenses/" + eid + "/" + action,
                body: any = {};
              if (action.startsWith("receipt:"))
                path = "/receipts/" + action.slice(8);
              else if (["approve", "reject"].includes(action)) {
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
              else if (action === "report-payment")
                body = { note: f.get("note") };
              await act(
                path,
                body,
                action.startsWith("receipt:") ? "DELETE" : "POST",
                "操作已完成",
                { "If-Match": String(detail.revision) },
              );
              setAction("");
              setDetail(null);
              setPreview(null);
            }}
          >
            <div className="finance-action-summary">
              <strong>{detail.title}</strong>
              <span>¥ {amount(detail.total)}</span>
            </div>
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
              "report-payment",
            ].includes(action) && (
              <Field
                label={
                  action === "return-supplement"
                    ? "需要补充的材料及原因"
                    : ["reject", "return-draft"].includes(action)
                      ? "退回原因"
                      : action === "report-payment"
                        ? "未到账情况说明"
                        : "处理说明（选填）"
                }
              >
                <textarea
                  name="note"
                  maxLength={1000}
                  required={[
                    "reject",
                    "return-draft",
                    "return-supplement",
                    "report-payment",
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
function ReceiptUpload({
  expense,
  item,
  index,
  editable,
  act,
  refresh,
}: {
  expense: any;
  item: any;
  index: number;
  editable: boolean;
  act: ReturnType<typeof useModule>["act"];
  refresh: () => Promise<void>;
}) {
  const [files, setFiles] = useState<File[]>([]);
  return (
    <div className="finance-receipt-upload">
      <Form
        submit="上传凭证"
        disabled={!editable}
        submitDisabled={!files.length}
        onSubmit={async () => {
          if (!files.length) throw new Error("请先添加凭证文件");
          let revision = expense.revision;
          try {
            for (const file of files) {
              const body = new FormData();
              body.set("file", file);
              const result = await act(
                `/expenses/${expense.id}/items/${item.id}/receipts`,
                body,
                "POST",
                "凭证已上传",
                { "If-Match": String(revision) },
              );
              revision = result.revision;
              setFiles((pending) => pending.filter((f) => f !== file));
            }
          } finally {
            await refresh();
          }
        }}
      >
        <ReceiptPicker
          label={`第${index + 1}项费用凭证`}
          files={files}
          onChange={setFiles}
        />
      </Form>
    </div>
  );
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
  const [project, setProject] = useState(expense?.project_id || ""),
    [projects, setProjects] = useState<any[]>([]),
    [projectError, setProjectError] = useState("");
  const [draftId, setDraftId] = useState(expense?.id || ""),
    [draftRevision, setDraftRevision] = useState(expense?.revision);
  const [savedReceipts, setSavedReceipts] = useState<any[]>(
    expense?.receipts || [],
  );
  useEffect(() => {
    void api("project", "/references")
      .then(setProjects)
      .catch((e) => {
        if (e.status !== 403)
          setProjectError("项目列表暂时不可用，可以先保存不关联项目的报销。");
      });
  }, []);
  const update = (index: number, key: string, value: string | File[]) =>
    setItems((old) =>
      old.map((item, i) => (i === index ? { ...item, [key]: value } : item)),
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
            project_id: project || null,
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
            old.map((item, index) => ({ ...item, id: result.items[index].id })),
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
                { id: uploaded.id, expense_item_id: itemId, name: file.name },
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
        <Field label="关联项目">
          <select value={project} onChange={(e) => setProject(e.target.value)}>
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
        <Field label="申请说明">
          <textarea
            className="finance-note-text"
            name="description"
            defaultValue={expense?.description}
            maxLength={4000}
            rows={3}
          />
        </Field>
        {projectError && <p className="oa-muted">{projectError}</p>}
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
                      onChange={(e) => update(index, "amount", e.target.value)}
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
                    费用凭证
                  </h4>
                  {receipts.map((r: any) => (
                    <p key={r.id} className="oa-muted">
                      <Paperclip size={13} /> {r.name}
                    </p>
                  ))}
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
            合计{" "}
            <strong style={{ color: "#059669", marginLeft: 10 }}>
              ¥ {amount(ledger?.total || "0.00")}
            </strong>
          </span>
        </div>
        <div className="oa-table-wrap">
          <table className="oa-table">
            <thead>
              <tr>
                <th>记账日期</th>
                <th>报销单号</th>
                <th>申请人</th>
                <th>费用类别</th>
                <th>明细</th>
                <th>关联项目</th>
                <th style={{ textAlign: "right" }}>金额（元）</th>
              </tr>
            </thead>
            <tbody>
              {ledger?.entries.map((e: any, i: number) => (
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
                    {data.users.find((u: any) => u.id === e.applicant_id)?.name}
                  </td>
                  <td>{e.category_name}</td>
                  <td>{e.description}</td>
                  <td>{e.project_name || "未关联"}</td>
                  <td className="oa-money">{amount(e.amount)}</td>
                </tr>
              ))}
              {!ledger?.entries.length && (
                <tr>
                  <td colSpan={7}>
                    <Empty>
                      {ledger ? "此范围内暂无记账记录" : "正在加载…"}
                    </Empty>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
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
