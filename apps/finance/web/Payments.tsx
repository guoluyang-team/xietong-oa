import { canApply } from "../shared/policy";
import {
  ArrowUpRight,
  Download as DownloadIcon,
  FileText,
  Search,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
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
import {
  Badge,
  Button,
  DialogActions,
  Download,
  Field,
  FilePreview,
  Form,
  Modal,
} from "../../../packages/web/ui";
import {
  paymentActions,
  paymentStates,
  paymentStatusOptions,
} from "../shared/payments";
import { ListTools } from "./ListTools";
import { ListResultState } from "../../../packages/web/ListResultState";
import { ReceiptPicker } from "./ReceiptPicker";
import { paymentStages } from "./stages";

const attachmentPath = (a: any) => `/payment-attachments/${a.id}/content`;
const labels: Record<string, string> = {
  submit: "提交付款申请",
  remove: "删除草稿",
  "return-draft": "退回修改",
  "return-supplement": "要求补充材料",
  pay: "付款记账",
  writeoff: "确认冲账",
  "reject-invoice": "退回发票",
};
function Attachments({
  attachments,
  preview,
  remove,
}: {
  attachments: any[];
  preview: (a: any) => void;
  remove?: (a: any) => void;
}) {
  return (
    <>
      {attachments.length === 0 && <p className="oa-muted">暂无文件</p>}
      {attachments.map((a) => (
        <div className="oa-file-line" key={a.id}>
          <FileText size={18} />
          <div className="payment-file-label">
            <button
              type="button"
              className="oa-text-link"
              onClick={() => preview(a)}
            >
              {a.name}
            </button>
            <small>{bytes(a.size)}</small>
          </div>
          <Download
            module="finance"
            path={attachmentPath(a) + "?download=1"}
            name={a.name}
          >
            <DownloadIcon size={15} />
            下载
          </Download>
          {remove && (
            <button
              type="button"
              className="oa-icon"
              aria-label={"移除" + a.name}
              onClick={() => remove(a)}
            >
              <Trash2 size={16} />
            </button>
          )}
        </div>
      ))}
    </>
  );
}
function Payee({ payment }: { payment: any }) {
  return (
    <section className="payment-payee" aria-label="收款信息">
      <h3 className="oa-section-title">收款信息</h3>
      <div className="oa-detail-meta payment-payee-grid">
        <div className="payment-payee-name">
          <small>收款单位（账户户名）</small>
          {payment.payee_name || "—"}
        </div>
        <div>
          <small>开户银行及支行</small>
          {payment.bank_name || "—"}
        </div>
        <div className="payment-account">
          <small>银行账号</small>
          {payment.bank_account || "—"}
        </div>
      </div>
    </section>
  );
}
const documentLabels: Record<string, string> = {
  contract: "合同",
  invoice: "发票",
  support: "补充附件",
};
function Materials({
  payment,
  preview,
  files,
  setFiles,
  attachments,
  remove,
  editing = false,
}: any) {
  const saved = attachments || payment.attachments;
  const types = [
    "contract",
    "invoice",
    ...((
      editing
        ? saved.some((a: any) => a.document_type === "support")
        : payment.supplement_round > 0
    )
      ? ["support"]
      : []),
  ];
  return (
    <section className="payment-materials" aria-label="申请附件">
      {types.map((type) => {
        const all = saved.filter((a: any) => a.document_type === type);
        const removable = (a: any) =>
          editing ||
          (a.kind === "supplement" &&
            a.supplement_round === payment.supplement_round);
        const current = remove ? all.filter(removable) : [];
        const original = remove ? all.filter((a: any) => !removable(a)) : all;
        return (
          <section
            className="finance-line-receipts"
            key={type}
            aria-label={documentLabels[type] + "文件"}
          >
            <h3 className="oa-section-title">
              {documentLabels[type]}{" "}
              {editing &&
                (type === "contract" ||
                  (type === "invoice" &&
                    payment.invoice_mode === "with_invoice")) && (
                  <small>提交时必填</small>
                )}
            </h3>
            {(original.length > 0 || current.length === 0) && (
              <Attachments attachments={original} preview={preview} />
            )}
            {current.length > 0 && (
              <Attachments
                attachments={current}
                preview={preview}
                remove={remove}
              />
            )}
            {files &&
              (!editing || type !== "support") &&
              (type !== "invoice" ||
                payment.invoice_mode !== "after_payment") && (
                <ReceiptPicker
                  label={documentLabels[type] + "文件"}
                  files={files[type] || []}
                  onChange={(value) =>
                    setFiles((old: any) => ({ ...old, [type]: value }))
                  }
                />
              )}
          </section>
        );
      })}
    </section>
  );
}
function PaymentBusiness({ payment }: any) {
  return (
    <section className="finance-description" aria-label="款项信息">
      <h3 className="oa-section-title">款项信息</h3>
      <div className="oa-detail-meta">
        <div>
          <small>款项类别</small>
          {payment.category_name}
        </div>
        <div>
          <small>发票提供方式</small>
          {payment.invoice_mode === "after_payment"
            ? "付款后补交"
            : "付款前提供"}
        </div>
        <div>
          <small>发票号码</small>
          {payment.invoice_number || "—"}
        </div>
      </div>
    </section>
  );
}
export function Payments({
  state,
  active,
  creating,
  closeCreate,
  openId,
  closeOpen,
}: any) {
  const { data, act } = state;
  const initial = new URLSearchParams(location.search);
  const [filter, setFilterValue] = useState(
    initial.get("view") === "payments" ? initial.get("status") || "" : "",
  );
  const [query, setQueryValue] = useState(""),
    [page, setPage] = useState(1),
    [scope, setScopeValue] = useState("all"),
    [sort, setSortValue] = useState("updated"),
    [late, setLateValue] = useState(false),
    [detail, setDetail] = useState<any>(null),
    [edit, setEdit] = useState<any>(undefined),
    [supplement, setSupplement] = useState<any>(null),
    [invoice, setInvoice] = useState<any>(null),
    [action, setAction] = useState(""),
    [preview, setPreview] = useState<any>(null),
    [error, setError] = useState("");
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
  const role = data.user.role,
    options = paymentStatusOptions(role);
  const activeFilter = options.some((s) => s.id === filter) ? filter : "";
  const person = (id: string) =>
    data.users.find((u: any) => u.id === id)?.name || "成员";
  const {
    result: pageData,
    error: listError,
    loading: listLoading,
    retry: retryList,
  } = usePagedList(
    "finance",
    "/payments",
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
  const list = pageData?.items || [],
    visible = list;
  const count = Math.max(1, Math.ceil((pageData?.total || 0) / 20)),
    currentPage = Math.min(page, count);
  useRememberedView(
    "finance-payments",
    data.user.id,
    { query, filter, page, scope, sort, late },
    (v) => {
      setQuery(v.query || "");
      setFilter(initial.get("status") || v.filter || "");
      setScope(
        initial.get("scope") ||
          (initial.get("status") ? "all" : v.scope || "all"),
      );
      setSort(v.sort || "updated");
      setLate(!!v.late);
      setPage(v.page || 1);
    },
    { scope: role === "member" ? "mine" : "actionable" },
  );
  const open = async (id: string) => {
    const seq = ++sequence.current;
    try {
      const value = await api("finance", "/payments/" + id);
      if (seq === sequence.current) {
        setDetail(value);
        setError("");
      }
    } catch (e) {
      if (seq === sequence.current) {
        setError((e as Error).message);
        setDetail(null);
      }
    }
  };
  useEffect(() => {
    if (active) {
      const q = new URLSearchParams({ view: "payments" });
      if (activeFilter) q.set("status", activeFilter);
      window.history.replaceState(null, "", `${location.pathname}?${q}`);
    }
  }, [active, activeFilter]);
  useEffect(() => {
    if (openId) void open(openId);
  }, [openId]);
  useEffect(() => {
    if (detail && !action && edit === undefined && !supplement && !invoice)
      void open(detail.id);
  }, [data]);
  const closeDetail = () => {
    ++sequence.current;
    setDetail(null);
    setAction("");
    closeOpen();
  };
  const saved = async (id: string) => {
    setEdit(undefined);
    setSupplement(null);
    setInvoice(null);
    closeCreate();
    await open(id);
  };
  const allowed = detail ? paymentActions(data.user, detail) : null;
  return (
    <>
      {active && canApply(data.user) && (
        <WorkflowReadiness
          canApply={canApply}
          people={data.users}
          applicantId={data.user.id}
          roles={[{ role: "accountant", label: "财务人员" }]}
        />
      )}
      {active && (
        <>
          <div className="oa-panel finance-expenses payment-list">
            <nav className="finance-status-tabs" aria-label="对公支付状态">
              {[{ id: "", label: "全部" }, ...options].map((s) => (
                <button
                  key={s.id}
                  type="button"
                  aria-current={activeFilter === s.id ? "page" : undefined}
                  onClick={() => setFilter(s.id)}
                >
                  {s.label}
                  <span>
                    {!pageData
                      ? "—"
                      : s.id
                        ? pageData?.counts[s.id] || 0
                        : Object.values(pageData?.counts || {}).reduce(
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
                  aria-label="搜索付款申请"
                  placeholder="搜索事由、单号、项目、收款单位、申请人"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <ListTools
                {...{ scope, setScope, sort, setSort, late, setLate }}
                payment
              />
              <button className="oa-text-link" onClick={clearFilters}>
                清除
              </button>
            </div>
            <div className="oa-table-wrap oa-data-table oa-finance-table">
              <table className="oa-table">
                <thead>
                  <tr>
                    <th>付款事由</th>
                    <th>收款单位</th>
                    <th>申请人</th>
                    <th>申请日期</th>
                    <th className="finance-amount-column">金额（元）</th>
                    <th>状态</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((p: any) => (
                    <tr key={p.id}>
                      <td>
                        <button
                          className="oa-text-link finance-title"
                          onClick={() => void open(p.id)}
                        >
                          {p.purpose}
                        </button>
                        <small className="finance-code">{p.code}</small>
                      </td>
                      <td>{p.payee_name || "—"}</td>
                      <td>{person(p.applicant_id)}</td>
                      <td>{p.created_at.slice(0, 10)}</td>
                      <td className="oa-money">{amount(p.total)}</td>
                      <td>
                        <Badge tone={(paymentStates as any)[p.status].tone}>
                          {(paymentStates as any)[p.status].label}
                        </Badge>
                      </td>
                      <td>
                        <button
                          className="oa-text-link"
                          onClick={() => void open(p.id)}
                        >
                          查看 <ArrowUpRight size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {!visible.length && (
                    <tr>
                      <td colSpan={7}>
                        <ListResultState
                          loading={listLoading}
                          error={listError}
                          retry={retryList}
                          filtered={
                            !!(query || activeFilter || scope !== "all" || late)
                          }
                          clear={clearFilters}
                          empty="暂无付款申请"
                        />
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
          <div className="oa-pagination">
            <span>
              {pageData
                ? `共 ${pageData.total} 笔 · ${currentPage} / ${count} 页`
                : listLoading
                  ? "正在加载…"
                  : "列表未加载"}
            </span>
            <Button
              secondary
              disabled={!pageData || currentPage === 1}
              onClick={() => setPage(currentPage - 1)}
            >
              上一页
            </Button>
            <Button
              secondary
              disabled={!pageData || currentPage === count}
              onClick={() => setPage(currentPage + 1)}
            >
              下一页
            </Button>
          </div>
        </>
      )}
      {error && (
        <div className="oa-error" role="alert">
          {error}
        </div>
      )}
      {(creating || edit !== undefined) && (
        <PaymentEditor
          state={state}
          payment={edit}
          close={() => {
            if (edit?.id) void open(edit.id);
            setEdit(undefined);
            closeCreate();
          }}
          saved={saved}
          preview={setPreview}
        />
      )}
      {supplement && (
        <Supplement
          state={state}
          payment={supplement}
          close={() => {
            void open(supplement.id);
            setSupplement(null);
          }}
          saved={saved}
          preview={setPreview}
        />
      )}
      {invoice && (
        <InvoiceEditor
          state={state}
          payment={invoice}
          close={() => {
            void open(invoice.id);
            setInvoice(null);
          }}
          saved={saved}
          preview={setPreview}
        />
      )}
      {detail && (
        <Modal
          title="付款申请详情"
          subtitle={detail.code}
          wide
          bodyClassName="finance-detail-body"
          onClose={closeDetail}
        >
          <RecordActions
            module="finance"
            path={"/payments/" + detail.id}
            name={detail.code}
          />
          <div className="finance-detail-summary">
            <div>
              <span>申请金额</span>
              <strong>¥ {amount(detail.total)}</strong>
            </div>
            <Badge tone={(paymentStates as any)[detail.status].tone}>
              {(paymentStates as any)[detail.status].label}
            </Badge>
          </div>
          <WorkflowNotice
            canApply={canApply}
            stage={paymentStages[detail.status]}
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
            <div>
              <small>期望付款日期</small>
              {detail.expected_date || "—"}
            </div>
          </div>
          <Field label="付款事由">
            <p className="finance-note-text">{detail.purpose}</p>
          </Field>
          <Field label="项目名称">
            <p className="oa-field-value">{detail.project_name || "—"}</p>
          </Field>
          <Payee payment={detail} />
          <PaymentBusiness payment={detail} />
          <Materials payment={detail} preview={setPreview} />

          {detail.paid_at && (
            <section className="finance-payment" aria-label="付款信息">
              <h3 className="oa-section-title">付款信息</h3>
              <div className="oa-detail-meta">
                <div>
                  <small>实际付款日期</small>
                  {detail.payment_date}
                </div>
                <div>
                  <small>记账日期</small>
                  {detail.ledger[0]?.posting_date || "—"}
                </div>
                <div>
                  <small>办理人</small>
                  {person(detail.paid_by)}
                </div>
                <div className="finance-payment-reference">
                  <small>银行流水 / 付款凭证号</small>
                  {detail.payment_reference}
                </div>
              </div>
              <h4>银行付款回单</h4>
              <Attachments
                attachments={detail.attachments.filter(
                  (a: any) => a.kind === "bank",
                )}
                preview={setPreview}
              />
            </section>
          )}
          {detail.writeoff_at && (
            <section className="finance-payment" aria-label="冲账信息">
              <h3 className="oa-section-title">冲账信息</h3>
              <div className="oa-detail-meta">
                <div>
                  <small>冲账时间</small>
                  {dateLabel(detail.writeoff_at)}
                </div>
                <div>
                  <small>办理人</small>
                  {person(detail.writeoff_by)}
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
              {allowed.remove && !detail.submitted_at && (
                <Button secondary danger onClick={() => setAction("remove")}>
                  删除草稿
                </Button>
              )}
              {allowed.submit && (
                <Button onClick={() => setAction("submit")}>
                  提交付款申请
                </Button>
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
              {allowed.returnDraft && (
                <Button
                  secondary
                  danger
                  onClick={() => setAction("return-draft")}
                >
                  退回修改
                </Button>
              )}
              {allowed.returnSupplement && (
                <Button
                  secondary
                  onClick={() => setAction("return-supplement")}
                >
                  要求补充材料
                </Button>
              )}
              {allowed.pay && (
                <Button onClick={() => setAction("pay")}>付款记账</Button>
              )}
              {allowed.invoice && (
                <Button
                  onClick={() => {
                    setInvoice(detail);
                    setDetail(null);
                  }}
                >
                  补交发票
                </Button>
              )}
              {allowed.writeoff && (
                <>
                  <Button
                    secondary
                    danger
                    onClick={() => setAction("reject-invoice")}
                  >
                    退回发票
                  </Button>
                  <Button onClick={() => setAction("writeoff")}>
                    确认冲账
                  </Button>
                </>
              )}
            </DialogActions>
          )}
        </Modal>
      )}
      {action && detail && (
        <PaymentAction
          payment={detail}
          action={action}
          act={act}
          close={() => setAction("")}
          done={() => {
            setAction("");
            closeDetail();
          }}
        />
      )}
      {preview && (
        <Modal title={preview.name} wide onClose={() => setPreview(null)}>
          <div className="finance-preview-toolbar">
            <Download
              module="finance"
              path={attachmentPath(preview) + "?download=1"}
              name={preview.name}
            >
              <DownloadIcon size={15} />
              下载凭证
            </Download>
          </div>
          <FilePreview
            module="finance"
            path={attachmentPath(preview)}
            name={preview.name}
            mime={preview.mime_type}
          />
        </Modal>
      )}
    </>
  );
}
function PaymentAction({ payment, action, act, close, done }: any) {
  const [files, setFiles] = useState<File[]>([]);
  const reason = [
    "return-draft",
    "return-supplement",
    "reject-invoice",
  ].includes(action);
  return (
    <Modal title={labels[action]} onClose={close}>
      <Form
        submit={
          action === "pay"
            ? payment.invoice_mode === "after_payment"
              ? "登记付款"
              : "登记并归档"
            : action === "writeoff"
              ? "冲账并归档"
              : labels[action]
        }
        onCancel={close}
        submitDanger={reason || action === "remove"}
        onSubmit={async (f) => {
          let path = `/payments/${payment.id}/${action}`,
            body: any = {};
          if (action === "remove") path = `/payments/${payment.id}`;
          if (action === "writeoff" || action === "reject-invoice") {
            path = `/payments/${payment.id}/writeoff`;
            body = {
              approve: action === "writeoff",
              note: f.get("note") || "",
            };
          } else if (action.startsWith("return-")) {
            path = `/payments/${payment.id}/return`;
            body = { mode: action.slice(7), reason: f.get("note") };
          } else if (action === "pay") {
            if (!files.length) throw Error("请上传至少一份银行付款回单");
            body = new FormData();
            for (const key of [
              "payment_date",
              "posting_date",
              "payment_reference",
              "note",
            ])
              body.set(key, f.get(key) || "");
            for (const file of files) body.append("files", file);
          }
          await act(
            path,
            body,
            action === "remove" ? "DELETE" : "POST",
            "操作已完成",
            {
              "If-Match": String(payment.revision),
            },
          );
          done();
        }}
      >
        <div className="finance-action-summary payment-action-summary">
          <strong>{payment.purpose}</strong>
          <span>¥ {amount(payment.total)}</span>
        </div>
        {(action === "writeoff" || action === "reject-invoice") && (
          <div className="oa-detail-meta">
            <div>
              <small>发票号码</small>
              {payment.invoice_number}
            </div>
            <div>
              <small>付款日期</small>
              {payment.payment_date}
            </div>
          </div>
        )}
        {action === "pay" && (
          <>
            <section className="payment-confirm-summary">
              <strong>付款核对</strong>
              <p>{payment.payee_name}</p>
              <p>
                {payment.bank_name} · {payment.bank_account}
              </p>
              <strong>¥ {amount(payment.total)}</strong>
              <label className="oa-check">
                <input
                  type="checkbox"
                  required
                  aria-label="已核对收款信息和金额"
                />
                已核对收款信息和金额与银行回单一致
              </label>
            </section>
            <div className="oa-detail-meta">
              <div>
                <small>付款后状态</small>
                {payment.invoice_mode === "after_payment"
                  ? "待补发票"
                  : "已归档"}
              </div>
            </div>
            <Payee payment={payment} />
            <div className="payment-form-grid">
              <Field label="实际付款日期">
                <input
                  name="payment_date"
                  type="date"
                  defaultValue={today()}
                  max={today()}
                  required
                />
              </Field>
              <Field label="记账日期">
                <input
                  name="posting_date"
                  type="date"
                  defaultValue={today()}
                  max={today()}
                  required
                />
              </Field>
            </div>
            <Field label="银行流水 / 付款凭证号">
              <input name="payment_reference" maxLength={240} required />
            </Field>
            <section aria-label="银行付款回单">
              <h3 className="oa-section-title">银行付款回单</h3>
              <ReceiptPicker
                label="银行付款回单"
                files={files}
                onChange={setFiles}
              />
            </section>
          </>
        )}
        {!["submit", "remove"].includes(action) && (
          <Field
            label={
              reason
                ? action === "return-supplement"
                  ? "需要补充的材料及原因"
                  : "退回原因"
                : "处理说明"
            }
          >
            <textarea name="note" rows={3} maxLength={1000} required={reason} />
          </Field>
        )}
      </Form>
    </Modal>
  );
}
function PaymentEditor({ state, payment, close, saved, preview }: any) {
  const { data, act } = state,
    active = data.categories.filter((c: any) => c.active);
  const [files, setFiles] = useState<Record<string, File[]>>({}),
    [attachments, setAttachments] = useState<any[]>(payment?.attachments || []),
    [revision, setRevision] = useState(payment?.revision),
    [draftId, setDraftId] = useState(payment?.id || ""),
    [error, setError] = useState(""),
    [invoiceMode, setInvoiceMode] = useState(
      payment?.invoice_mode || "with_invoice",
    );
  const remove = async (a: any) => {
    try {
      const r = await act(
        "/payment-attachments/" + a.id,
        {},
        "DELETE",
        "凭证已移除",
        { "If-Match": String(revision) },
      );
      setRevision(r.revision);
      setAttachments((v) => v.filter((x) => x.id !== a.id));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal
      title={payment ? "编辑付款申请" : "新建付款申请"}
      wide
      onClose={close}
    >
      <Form
        draft={{
          key: "payment:" + (payment?.id || "new"),
          revision: payment?.revision,
          serverId: payment ? undefined : draftId,
          openSaved: saved,
          extra: { invoiceMode },
          restoreExtra: (v) => setInvoiceMode(v.invoiceMode),
        }}
        submit="提交付款申请"
        secondarySubmit={{ label: "保存草稿", value: "draft" }}
        onCancel={close}
        onSubmit={async (f, intent) => {
          const payload = {
            purpose: f.get("purpose"),
            project_name: f.get("project_name"),
            payee_name: f.get("payee_name"),
            bank_name: f.get("bank_name"),
            bank_account: f.get("bank_account"),
            expected_date: f.get("expected_date") || null,
            invoice_mode: invoiceMode,
            invoice_number:
              invoiceMode === "after_payment"
                ? ""
                : String(f.get("invoice_number") || ""),
            category_id: f.get("category_id"),
            amount: f.get("amount"),
          };
          const r = await act(
            draftId ? "/payments/" + draftId : "/payments",
            payload,
            draftId ? "PATCH" : "POST",
            "草稿已保存",
            draftId ? { "If-Match": String(revision) } : {},
          );
          const pid = draftId || r.id;
          setDraftId(pid);
          let current = r.revision;
          setRevision(current);
          for (const [type, selected] of Object.entries(files))
            for (const file of selected) {
              const body = new FormData();
              body.set("file", file);
              const a = await act(
                `/payments/${pid}/attachments/${type}`,
                body,
                "POST",
                "文件已上传",
                { "If-Match": String(current) },
              );
              current = a.revision;
              setRevision(current);
              setAttachments((v) => [
                ...v,
                {
                  id: a.id,
                  document_type: type,
                  name: file.name,
                  size: file.size,
                  mime_type: file.type,
                  kind: "original",
                },
              ]);
              setFiles((v) => ({
                ...v,
                [type]: v[type].filter((x) => x !== file),
              }));
            }
          if (intent !== "draft")
            await act(`/payments/${pid}/submit`, {}, "POST", "付款申请已提交", {
              "If-Match": String(current),
            });
          await saved(pid);
        }}
      >
        <Field label="付款事由">
          <textarea
            name="purpose"
            rows={2}
            maxLength={1000}
            required
            defaultValue={payment?.purpose || ""}
          />
        </Field>
        <Field label="项目名称">
          <input
            name="project_name"
            maxLength={160}
            defaultValue={payment?.project_name || ""}
          />
        </Field>
        <h3 className="oa-section-title">收款信息</h3>
        <div className="payment-form-grid">
          <Field label="收款单位（账户户名）" submitRequired>
            <input
              name="payee_name"
              maxLength={160}
              defaultValue={payment?.payee_name || ""}
            />
          </Field>
          <Field label="开户银行及支行" submitRequired>
            <input
              name="bank_name"
              maxLength={200}
              defaultValue={payment?.bank_name || ""}
            />
          </Field>
          <Field label="银行账号" submitRequired>
            <input
              name="bank_account"
              maxLength={60}
              inputMode="numeric"
              defaultValue={payment?.bank_account || ""}
            />
          </Field>
        </div>
        <h3 className="oa-section-title">款项信息</h3>
        <div className="payment-form-grid">
          <Field label="款项类别">
            <select
              name="category_id"
              required
              defaultValue={payment?.category_id || active[0]?.id}
            >
              {active.map((c: any) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="本次付款金额（元）">
            <input
              name="amount"
              required
              inputMode="decimal"
              pattern="[0-9]+(\.[0-9]{1,2})?"
              defaultValue={payment?.total}
            />
          </Field>
          <Field label="期望付款日期">
            <input
              name="expected_date"
              type="date"
              defaultValue={payment?.expected_date || ""}
            />
          </Field>
          <Field label="发票提供方式">
            <select
              value={invoiceMode}
              onChange={(e) => {
                setInvoiceMode(e.target.value);
                if (e.target.value === "after_payment")
                  setFiles((v) => ({ ...v, invoice: [] }));
              }}
            >
              <option value="with_invoice">付款前提供</option>
              <option value="after_payment">付款后补交</option>
            </select>
          </Field>
          <Field
            label="发票号码"
            submitRequired={invoiceMode === "with_invoice"}
          >
            {invoiceMode === "with_invoice" ? (
              <input
                name="invoice_number"
                maxLength={120}
                defaultValue={payment?.invoice_number}
              />
            ) : (
              <span className="oa-field-value">付款后填写</span>
            )}
          </Field>
        </div>
        <Materials
          payment={{
            ...payment,
            attachments: payment?.attachments || [],
            invoice_mode: invoiceMode,
          }}
          attachments={attachments}
          preview={preview}
          editing
          files={files}
          setFiles={setFiles}
          remove={remove}
        />
        {error && (
          <div className="oa-error" role="alert">
            {error}
          </div>
        )}
      </Form>
    </Modal>
  );
}

function Supplement({ state, payment, close, saved, preview }: any) {
  const { act } = state;
  const [files, setFiles] = useState<Record<string, File[]>>({}),
    [attachments, setAttachments] = useState(payment.attachments),
    [revision, setRevision] = useState(payment.revision),
    [error, setError] = useState("");
  const remove = async (a: any) => {
    try {
      const result = await act(
        "/payment-attachments/" + a.id,
        {},
        "DELETE",
        "凭证已移除",
        { "If-Match": String(revision) },
      );
      setRevision(result.revision);
      setAttachments((old: any[]) => old.filter((v) => v.id !== a.id));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal title="补充付款材料" subtitle={payment.code} wide onClose={close}>
      <Form
        submit="提交补充材料"
        onCancel={close}
        onSubmit={async (f) => {
          const note = String(f.get("note") || "").trim();
          if (
            !note &&
            !Object.values(files).flat().length &&
            !attachments.some(
              (a: any) =>
                a.kind === "supplement" &&
                a.supplement_round === payment.supplement_round,
            )
          )
            throw Error("请填写补充说明或添加付款依据");
          let current = revision;
          for (const [type, selected] of Object.entries(files))
            for (const file of selected) {
              const body = new FormData();
              body.set("file", file);
              const a = await act(
                `/payments/${payment.id}/attachments/${type}`,
                body,
                "POST",
                "文件已上传",
                { "If-Match": String(current) },
              );
              current = a.revision;
              setRevision(current);
              setAttachments((old: any[]) => [
                ...old,
                {
                  id: a.id,
                  document_type: type,
                  name: file.name,
                  size: file.size,
                  mime_type: file.type,
                  kind: "supplement",
                  supplement_round: payment.supplement_round,
                },
              ]);
              setFiles((old) => ({
                ...old,
                [type]: old[type].filter((x) => x !== file),
              }));
            }
          await act(
            `/payments/${payment.id}/supplement`,
            { note },
            "POST",
            "补充材料已交财务",
            { "If-Match": String(current) },
          );
          await saved(payment.id);
        }}
      >
        <div className="finance-action-summary payment-action-summary">
          <strong>{payment.purpose}</strong>
          <span>¥ {amount(payment.total)}</span>
        </div>
        <section className="finance-description" aria-label="补充要求">
          <h3 className="oa-section-title">补充要求</h3>
          <p className="finance-note-text">{payment.return_reason}</p>
        </section>
        <Payee payment={payment} />
        <PaymentBusiness payment={payment} />
        <Materials
          payment={payment}
          preview={preview}
          files={files}
          setFiles={setFiles}
          attachments={attachments}
          remove={remove}
        />
        <Field label="补充说明">
          <textarea
            name="note"
            className="finance-note-text"
            maxLength={4000}
            rows={3}
          />
        </Field>
        {error && (
          <div role="alert" className="oa-error">
            {error}
          </div>
        )}
      </Form>
    </Modal>
  );
}

function InvoiceEditor({ state, payment, close, saved, preview }: any) {
  const [files, setFiles] = useState<File[]>([]),
    [attachments, setAttachments] = useState<any[]>(
      payment.attachments.filter((a: any) => a.kind === "writeoff"),
    ),
    [revision, setRevision] = useState(payment.revision),
    [error, setError] = useState("");
  const remove = async (a: any) => {
    try {
      const result = await state.act(
        `/payment-attachments/${a.id}`,
        {},
        "DELETE",
        "凭证已移除",
        { "If-Match": String(revision) },
      );
      setRevision(result.revision);
      setAttachments((old) => old.filter((v) => v.id !== a.id));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal title="补交冲账发票" subtitle={payment.code} onClose={close}>
      <Form
        submit="提交财务冲账"
        onCancel={close}
        onSubmit={async (f) => {
          if (!files.length && !attachments.length)
            throw Error("请上传冲账发票文件");
          let current = revision;
          for (const file of files) {
            const body = new FormData();
            body.set("file", file);
            const result = await state.act(
              `/payments/${payment.id}/attachments/invoice`,
              body,
              "POST",
              "文件已上传",
              { "If-Match": String(current) },
            );
            current = result.revision;
            setRevision(current);
            setAttachments((old) => [
              ...old,
              {
                id: result.id,
                name: file.name,
                size: file.size,
                mime_type: file.type,
              },
            ]);
            setFiles((old) => old.filter((v) => v !== file));
          }
          await state.act(
            `/payments/${payment.id}/invoice`,
            { invoice_number: f.get("invoice_number") },
            "POST",
            "已提交财务冲账",
            { "If-Match": String(current) },
          );
          await saved(payment.id);
        }}
      >
        <div className="finance-action-summary payment-action-summary">
          <strong>{payment.purpose}</strong>
          <span>¥ {amount(payment.total)}</span>
        </div>
        {payment.return_reason && (
          <section className="finance-stage-info" aria-label="发票退回原因">
            <h3 className="oa-section-title">发票退回原因</h3>
            <p className="finance-note-text">{payment.return_reason}</p>
          </section>
        )}
        <Field label="发票号码">
          <input
            name="invoice_number"
            defaultValue={payment.invoice_number}
            maxLength={120}
            required
          />
        </Field>
        <section className="finance-line-receipts" aria-label="冲账发票文件">
          <h3 className="oa-section-title">发票</h3>
          <Attachments
            attachments={attachments}
            preview={preview}
            remove={(a) => void remove(a)}
          />
          <ReceiptPicker
            label="冲账发票文件"
            files={files}
            onChange={setFiles}
          />
        </section>
        {error && (
          <div className="oa-error" role="alert">
            {error}
          </div>
        )}
      </Form>
    </Modal>
  );
}
