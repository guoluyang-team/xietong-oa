import manifest from "../../../packages/contracts/manifests/seals.json";
import {
  ChevronRight,
  Download as DownloadIcon,
  FileText,
  Plus,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  amount,
  api,
  bytes,
  dateLabel,
  mutate,
} from "../../../packages/web/api";
import { SectionNav } from "../../../packages/web/AppShell";
import { useRememberedView } from "../../../packages/web/list-state";
import { ListResultState } from "../../../packages/web/ListResultState";
import { RecordActions } from "../../../packages/web/RecordActions";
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
  WorkflowNotice,
  WorkflowReadiness,
  stageHandlers,
  type Stage,
} from "../../../packages/web/WorkflowNotice";
import {
  canApplySeal,
  canReadSeal,
  sealActions,
  sealStates,
  sealTypes,
} from "../shared/policy";
import "./styles.css";
const stampLabels: any = {
  company: "公章",
  contract: "合同章",
  finance: "财务章",
};
function Info({ label, value }: { label: string; value: any }) {
  return (
    <div className="seal-info">
      <dt>{label}</dt>
      <dd>{value || "—"}</dd>
    </div>
  );
}
export function Files({
  items,
  title,
  onPreview,
  onRemove,
}: {
  items: any[];
  title: string;
  onPreview: (f: any) => void;
  onRemove?: (f: any) => void;
}) {
  return (
    <section className="seal-section">
      <h3>
        {title}
        <small>{items.length} 份</small>
      </h3>
      {items.length ? (
        <div className="seal-files">
          {items.map((f) => (
            <div className="seal-file" key={f.id}>
              <FileText size={21} />
              <button
                className="oa-text-link"
                onClick={() => onPreview(f)}
                type="button"
              >
                {f.name}
              </button>
              <small>{bytes(Number(f.size))}</small>
              <Download
                module="seals"
                path={`/attachments/${f.id}/content?download=1`}
                name={f.name}
              >
                <DownloadIcon size={15} />
                下载
              </Download>
              {onRemove && (
                <button
                  className="oa-icon"
                  aria-label={"移除 " + f.name}
                  type="button"
                  onClick={() => onRemove(f)}
                >
                  <Trash2 size={16} />
                </button>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="seal-file-empty">暂无文件</div>
      )}
    </section>
  );
}
function Picker({
  files,
  setFiles,
  label,
}: {
  files: File[];
  setFiles: (v: File[]) => void;
  label: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="seal-picker">
      <input
        ref={ref}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          setFiles([...files, ...Array.from(e.target.files || [])]);
          e.target.value = "";
        }}
      />
      <Button secondary type="button" onClick={() => ref.current?.click()}>
        <Upload size={16} />
        {label}
      </Button>
      {files.map((f, i) => (
        <div className="seal-file" key={i}>
          <FileText size={18} />
          <span>{f.name}</span>
          <small>{bytes(f.size)}</small>
          <button
            className="oa-icon"
            aria-label={"移除待上传 " + f.name}
            type="button"
            onClick={() => setFiles(files.filter((_, j) => j !== i))}
          >
            <Trash2 size={15} />
          </button>
        </div>
      ))}
    </div>
  );
}
const stages: Record<string, Stage> = {
  draft: { role: "applicant", label: "完善申请与电子材料后提交审核" },
  submitted: { role: "admin", label: "等待审核人核对申请" },
  stamping: { role: "operator", label: "等待行政办理签字盖章并上传扫描件" },
  confirming: { role: "applicant", label: "由原申请人核对扫描件，确认后归档" },
};
export default function App() {
  const state = useModule("seals"),
    { data } = state;
  const params = new URLSearchParams(location.search);
  const [type, updateType] = useState(
      params.get("type") && Object.hasOwn(sealTypes, params.get("type")!)
        ? params.get("type")!
        : "purchase",
    ),
    [status, updateStatus] = useState(params.get("status") || "all"),
    [query, updateQuery] = useState(""),
    [page, setPage] = useState(1),
    [scope, updateScope] = useState("all"),
    [detail, setDetail] = useState<any>(null),
    [modal, setModal] = useState(""),
    [decision, setDecision] = useState("approve"),
    [preview, setPreview] = useState<any>(null),
    [error, setError] = useState("");
  const setType = (value: string) => {
    updateType(value);
    setPage(1);
  };
  const setStatus = (value: string) => {
    updateStatus(value);
    setPage(1);
  };
  const setQuery = (value: string) => {
    updateQuery(value);
    setPage(1);
  };
  const setScope = (value: string) => {
    updateScope(value);
    setPage(1);
  };
  const detailSequence = useRef(0);
  const actor = data?.user;
  const closeDetail = () => {
    detailSequence.current++;
    setDetail(null);
    setPreview(null);
  };
  const list = (data?.requests || []).filter(
    (p: any) => p.type === type && actor && canReadSeal(actor, p),
  );
  const states = Object.entries(sealStates).filter(
    ([s]) => actor && canReadSeal(actor, { applicant_id: actor.id, status: s }),
  );
  useRememberedView(
    "seals",
    actor?.id,
    { type, status, query, page, scope },
    (v) => {
      setType(params.get("type") || v.type || "purchase");
      setStatus(params.get("status") || v.status || "all");
      setQuery(v.query || "");
      setScope(
        params.get("scope") ||
          (params.get("status") ? "all" : v.scope || "all"),
      );
      setPage(v.page || 1);
    },
    { scope: actor?.role === "member" ? "mine" : "actionable" },
  );
  const visible = list.filter(
    (p: any) =>
      (status === "all" || p.status === status) &&
      (scope === "all" ||
        (scope === "mine" && p.applicant_id === actor.id) ||
        (scope === "actionable" &&
          Object.values(sealActions(actor, p)).some(Boolean)) ||
        (scope === "blocked" &&
          stages[p.status] &&
          !stageHandlers(
            stages[p.status],
            p.applicant_id,
            data.users,
            canApplySeal,
          ).length)) &&
      (
        p.code +
        p.title +
        p.project_name +
        p.partner +
        (data.users.find((u: any) => u.id === p.applicant_id)?.name || "")
      ).includes(query),
  );
  const pageCount = Math.max(1, Math.ceil(visible.length / 20));
  const currentPage = Math.min(page, pageCount);
  const name = (uid: string) =>
    data?.users.find((u: any) => u.id === uid)?.name || "—";
  useEffect(() => {
    closeDetail();
    setModal("");
    setPreview(null);
    return () => {
      detailSequence.current++;
    };
  }, [actor?.id, actor?.role]);
  const navigate = (t: string, s = "all") => {
    setType(t);
    setStatus(s);
    setQuery("");
    history.replaceState(
      null,
      "",
      `?type=${t}${s === "all" ? "" : "&status=" + s}`,
    );
  };
  useEffect(() => {
    if (
      actor &&
      status !== "all" &&
      (!Object.hasOwn(sealStates, status) ||
        !canReadSeal(actor, { applicant_id: actor.id, status }))
    )
      navigate(type);
  }, [actor?.id, actor?.role, status, type]);
  async function open(pid: string) {
    const sequence = ++detailSequence.current;
    setError("");
    try {
      const p = await api("seals", "/requests/" + pid);
      if (sequence !== detailSequence.current) return;
      setDetail(p);
    } catch (e) {
      if (sequence === detailSequence.current) {
        setError((e as Error).message);
        setDetail(null);
        setModal("");
        setPreview(null);
      }
    }
  }
  async function done(pid?: string) {
    setModal("");
    await state.refresh();
    if (pid) await open(pid);
    else closeDetail();
  }
  useEffect(() => {
    const id = new URLSearchParams(location.search).get("request");
    if (id && actor) void open(id);
  }, [actor?.id]);
  useEffect(() => {
    setDecision("approve");
  }, [modal]);
  useEffect(() => {
    if (
      detail &&
      data &&
      !data.requests.some(
        (p: any) => p.id === detail.id && actor && canReadSeal(actor, p),
      )
    ) {
      closeDetail();
      setModal("");
    }
  }, [data]);
  const actions = detail && actor ? sealActions(actor, detail) : null;
  return (
    <ModuleFrame
      title={manifest.name}
      module="seals"
      state={state}
      actions={
        actor && canApplySeal(actor) ? (
          <Button onClick={() => setModal("new")}>
            <Plus size={17} />
            新建申请
          </Button>
        ) : undefined
      }
    >
      {data && (
        <>
          {canApplySeal(actor) && (
            <WorkflowReadiness
              canApply={canApplySeal}
              people={data.users}
              applicantId={actor.id}
              roles={[
                { role: "admin", label: "审核人" },
                { role: "operator", label: "行政人员" },
              ]}
            />
          )}
          <SectionNav
            label="印鉴申请类型"
            value={type}
            onChange={navigate}
            items={Object.entries(sealTypes).map(([id, label]) => ({
              id,
              label,
            }))}
          />
          <div className="seal-status">
            <button
              className={status === "all" ? "active" : ""}
              onClick={() => navigate(type)}
            >
              全部<span>{list.length}</span>
            </button>
            {states.map(([s, v]) => (
              <button
                key={s}
                className={status === s ? "active" : ""}
                onClick={() => navigate(type, s)}
              >
                {v.label}
                <span>{list.filter((p: any) => p.status === s).length}</span>
              </button>
            ))}
          </div>
          <div className="oa-toolbar">
            <select
              aria-label="印鉴事项范围"
              value={scope}
              onChange={(e) => {
                setScope(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">全部可见</option>
              <option value="actionable">待我处理</option>
              <option value="mine">我的申请</option>
              <option value="blocked">缺少处理人</option>
            </select>
            <div className="oa-search">
              <Search size={17} />
              <input
                aria-label="搜索印鉴申请"
                placeholder="搜索编号、名称、项目、申请人"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>
          {error && (
            <div role="alert" className="oa-error">
              {error}
            </div>
          )}
          <div className="oa-panel oa-table-wrap oa-data-table seal-list-panel">
            <table className="oa-table seal-table">
              <thead>
                <tr>
                  <th>申请编号 / 名称</th>
                  <th>申请人</th>
                  <th>
                    {type === "purchase"
                      ? "收款单位"
                      : type === "sale"
                        ? "客户单位"
                        : "接收单位"}
                  </th>
                  {type !== "other" && (
                    <th className="seal-right">合同金额（元）</th>
                  )}
                  <th>状态</th>
                  <th>申请日期</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {!visible.length && (
                  <tr>
                    <td colSpan={type === "other" ? 6 : 7}>
                      <ListResultState
                        filtered={
                          !!query || status !== "all" || scope !== "all"
                        }
                        clear={() => {
                          setQuery("");
                          setStatus("all");
                          setScope("all");
                        }}
                        empty="此类型尚无申请。填写材料信息并保存草稿后，即可上传原稿并提交。"
                      />
                    </td>
                  </tr>
                )}
                {visible
                  .slice((currentPage - 1) * 20, currentPage * 20)
                  .map((p: any) => (
                    <tr key={p.id}>
                      <td>
                        <button
                          className="oa-text-link seal-title"
                          onClick={() => void open(p.id)}
                        >
                          <strong>{p.title}</strong>
                          <small>{p.code}</small>
                        </button>
                      </td>
                      <td>{name(p.applicant_id)}</td>
                      <td>{p.partner || "—"}</td>
                      {type !== "other" && (
                        <td className="seal-right">
                          {p.amount ? amount(p.amount) : "—"}
                        </td>
                      )}
                      <td>
                        <Badge
                          tone={
                            sealStates[p.status as keyof typeof sealStates].tone
                          }
                        >
                          {
                            sealStates[p.status as keyof typeof sealStates]
                              .label
                          }
                        </Badge>
                      </td>
                      <td className="oa-muted">
                        {dateLabel(p.created_at).slice(0, 10)}
                      </td>
                      <td>
                        <button
                          className="oa-text-link"
                          onClick={() => void open(p.id)}
                        >
                          查看
                          <ChevronRight size={15} />
                        </button>
                      </td>
                    </tr>
                  ))}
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
        </>
      )}
      {detail && data && (
        <Modal
          title={sealTypes[detail.type as keyof typeof sealTypes] + "详情"}
          wide
          onClose={closeDetail}
        >
          <RecordActions
            module="seals"
            path={"/requests/" + detail.id}
            name={detail.code}
          />
          <div className="seal-detail-head">
            <div>
              <h2>{detail.title}</h2>
              <span>{detail.code}</span>
            </div>
            <Badge
              tone={sealStates[detail.status as keyof typeof sealStates].tone}
            >
              {sealStates[detail.status as keyof typeof sealStates].label}
            </Badge>
          </div>
          <WorkflowNotice
            canApply={canApplySeal}
            stage={stages[detail.status]}
            applicantId={detail.applicant_id}
            people={data.users}
            note={detail.return_reason}
          />
          <Business p={detail} name={name} />

          <Files
            title="电子材料"
            items={detail.attachments.filter((a: any) => a.kind === "original")}
            onPreview={setPreview}
          />
          {["stamping", "confirming", "archived"].includes(detail.status) && (
            <>
              <Files
                title="签字盖章扫描件"
                items={detail.attachments.filter(
                  (a: any) =>
                    a.kind === "scan" && a.round === detail.scan_round,
                )}
                onPreview={setPreview}
              />
              <dl className="seal-info-grid">
                <Info label="用印说明" value={detail.stamp_note} />
                <Info label="行政经办人" value={name(detail.stamped_by)} />
                <Info
                  label="用印提交时间"
                  value={dateLabel(detail.stamped_at)}
                />
              </dl>
            </>
          )}
          {detail.attachments.some(
            (a: any) => a.kind === "scan" && a.round !== detail.scan_round,
          ) && (
            <details className="seal-section">
              <summary>退回的扫描件</summary>
              <Files
                title="扫描件"
                items={detail.attachments.filter(
                  (a: any) =>
                    a.kind === "scan" && a.round !== detail.scan_round,
                )}
                onPreview={setPreview}
              />
            </details>
          )}
          <section className="seal-section">
            <h3>处理记录</h3>
            {detail.history.length ? (
              <div className="seal-history">
                {detail.history.map((h: any) => (
                  <div key={h.id}>
                    <span className="seal-dot" />
                    <strong>{h.action}</strong>
                    <span>{name(h.actor_id)}</span>
                    <time>{dateLabel(h.created_at)}</time>
                    {h.note && <p>{h.note}</p>}
                  </div>
                ))}
              </div>
            ) : (
              <p className="oa-muted">暂无处理记录</p>
            )}
          </section>
          {actions && Object.values(actions).some(Boolean) && (
            <DialogActions>
              {actions.edit && (
                <Button secondary onClick={() => setModal("edit")}>
                  编辑申请
                </Button>
              )}
              {actions.submit && (
                <Button onClick={() => setModal("submit")}>提交审核</Button>
              )}
              {actions.review && (
                <Button onClick={() => setModal("review")}>审核申请</Button>
              )}
              {actions.stamp && (
                <Button onClick={() => setModal("stamp")}>办理用印</Button>
              )}
              {actions.confirm && (
                <Button onClick={() => setModal("confirm")}>确认扫描件</Button>
              )}
            </DialogActions>
          )}
        </Modal>
      )}
      {["new", "edit"].includes(modal) && (
        <Editor
          p={modal === "edit" ? detail : null}
          type={type}
          onClose={() => setModal("")}
          onDone={done}
          onPreview={setPreview}
        />
      )}
      {["submit", "review", "confirm"].includes(modal) && detail && (
        <Modal
          title={
            modal === "submit"
              ? "提交审核"
              : modal === "review"
                ? "审核申请"
                : "确认扫描件"
          }
          onClose={() => setModal("")}
        >
          <Form
            submitDanger={modal !== "submit" && decision === "return"}
            submit={
              modal === "submit"
                ? "提交审核"
                : modal === "review"
                  ? "确认审核"
                  : "确认处理"
            }
            onCancel={() => setModal("")}
            onSubmit={async (f) => {
              const route = modal;
              const payload =
                route === "submit"
                  ? {}
                  : {
                      approve: f.get("decision") === "approve",
                      note: String(f.get("note") || ""),
                    };
              await mutate(
                "seals",
                `/requests/${detail.id}/${route}`,
                payload,
                "POST",
                { "If-Match": String(detail.revision) },
              );
              await done(detail.id);
            }}
          >
            <div className="seal-action-context">
              <strong>{detail.title}</strong>
              <span>{detail.code}</span>
            </div>
            {modal !== "submit" && (
              <>
                <Field label="处理结果" required>
                  <select
                    name="decision"
                    value={decision}
                    onChange={(e) => setDecision(e.target.value)}
                  >
                    <option value="approve">
                      {modal === "review" ? "审核通过" : "确认无误并归档"}
                    </option>
                    <option value="return">
                      {modal === "review" ? "退回修改" : "退回重做扫描件"}
                    </option>
                  </select>
                </Field>
                <Field
                  label="处理意见"
                  required={decision === "return"}
                  optional={decision !== "return"}
                >
                  <textarea
                    name="note"
                    required={decision === "return"}
                    rows={3}
                    maxLength={1000}
                    placeholder="退回时填写原因"
                  />
                </Field>
              </>
            )}
          </Form>
        </Modal>
      )}
      {modal === "stamp" && detail && (
        <StampEditor
          p={detail}
          onClose={() => setModal("")}
          onDone={done}
          onPreview={setPreview}
        />
      )}
      {preview && (
        <Modal title={preview.name} wide onClose={() => setPreview(null)}>
          <FilePreview
            module="seals"
            path={`/attachments/${preview.id}/content`}
            name={preview.name}
            mime={preview.mime_type}
          />
        </Modal>
      )}
    </ModuleFrame>
  );
}
function Business({ p, name }: { p: any; name: (id: string) => string }) {
  return (
    <section className="seal-section">
      <h3>{p.type === "other" ? "材料信息" : "合同信息"}</h3>
      <dl className="seal-info-grid">
        <Info label="申请人" value={name(p.applicant_id)} />
        <Info label="项目名称" value={p.project_name} />
        <Info
          label={
            p.type === "purchase"
              ? "收款单位（账户户名）"
              : p.type === "sale"
                ? "客户单位"
                : "接收单位"
          }
          value={p.partner}
        />
        {p.type !== "other" && (
          <Info
            label="合同金额（元）"
            value={p.amount ? amount(p.amount) : null}
          />
        )}
        {p.type === "purchase" && (
          <>
            <Info label="开户银行及支行" value={p.bank_name} />
            <Info label="银行账号" value={p.bank_account} />
          </>
        )}
        {p.type === "other" && <Info label="材料用途" value={p.purpose} />}
      </dl>
      <h3>用印要求</h3>
      <dl className="seal-info-grid">
        <Info label="印章类型" value={stampLabels[p.seal_type]} />
        <Info label="份数" value={p.copies} />
        <Info
          label="是否需要签字"
          value={p.signature_required ? "需要" : "不需要"}
        />
      </dl>
    </section>
  );
}
function Editor({ p, type, onClose, onDone, onPreview }: any) {
  const [files, setFiles] = useState<File[]>([]),
    [existing, setExisting] = useState(
      p?.attachments.filter((a: any) => a.kind === "original") || [],
    );
  const saved = useRef<any>(p ? { id: p.id, revision: p.revision } : null);
  const [error, setError] = useState(""),
    [savedId, setSavedId] = useState(p?.id || "");
  async function remove(a: any) {
    setError("");
    try {
      const r = await mutate("seals", "/attachments/" + a.id, {}, "DELETE", {
        "If-Match": String(saved.current.revision),
      });
      saved.current.revision = r.revision;
      setExisting(existing.filter((f: any) => f.id !== a.id));
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Modal
      title={(p ? "编辑" : "新建") + sealTypes[type as keyof typeof sealTypes]}
      wide
      onClose={onClose}
    >
      <Form
        draft={{
          key: "seal:" + type + ":" + (p?.id || "new"),
          revision: p?.revision,
          serverId: p ? undefined : savedId,
          openSaved: onDone,
        }}
        submit="提交审核"
        secondarySubmit={{ label: "保存草稿", value: "draft" }}
        onCancel={onClose}
        onSubmit={async (f, intent) => {
          const d = {
            type,
            title: String(f.get("title")),
            project_name: String(f.get("project_name") || ""),
            partner: String(f.get("partner") || ""),
            amount: String(f.get("amount") || ""),
            bank_name: String(f.get("bank_name") || ""),
            bank_account: String(f.get("bank_account") || ""),
            purpose: String(f.get("purpose") || ""),
            seal_type: String(f.get("seal_type")),
            copies: Number(f.get("copies")),
            signature_required: f.get("signature_required") === "yes",
          };
          if (saved.current) {
            const r = await mutate(
              "seals",
              "/requests/" + saved.current.id,
              d,
              "PATCH",
              { "If-Match": String(saved.current.revision) },
            );
            saved.current.revision = r.revision;
          } else saved.current = await mutate("seals", "/requests", d);
          setSavedId(saved.current.id);
          for (const file of files) {
            const form = new FormData();
            form.set("file", file);
            const r = await mutate(
              "seals",
              `/requests/${saved.current.id}/attachments/original`,
              form,
              "POST",
              { "If-Match": String(saved.current.revision) },
            );
            saved.current.revision = r.revision;
            setFiles((v) => v.filter((x) => x !== file));
            const updated = await api("seals", "/requests/" + saved.current.id);
            setExisting(
              updated.attachments.filter((a: any) => a.kind === "original"),
            );
          }
          if (intent !== "draft")
            await mutate(
              "seals",
              `/requests/${saved.current.id}/submit`,
              {},
              "POST",
              { "If-Match": String(saved.current.revision) },
            );
          await onDone(saved.current.id);
        }}
      >
        <div className="seal-form-grid">
          <Field wide label={type === "other" ? "材料名称" : "合同名称"}>
            <input
              name="title"
              required
              maxLength={160}
              defaultValue={p?.title || ""}
            />
          </Field>
          <Field wide label="项目名称">
            <input
              name="project_name"
              maxLength={160}
              defaultValue={p?.project_name || ""}
            />
          </Field>
          <Field
            submitRequired={type !== "other"}
            optional={type === "other"}
            label={
              type === "purchase"
                ? "收款单位（账户户名）"
                : type === "sale"
                  ? "客户单位"
                  : "接收单位"
            }
          >
            <input
              name="partner"
              maxLength={160}
              defaultValue={p?.partner || ""}
            />
          </Field>
          {type !== "other" && (
            <Field label="合同金额（元）" submitRequired>
              <input
                name="amount"
                type="number"
                min="0.01"
                step="0.01"
                max="9999999999.99"
                defaultValue={p?.amount || ""}
              />
            </Field>
          )}
          {type === "purchase" && (
            <>
              <Field label="开户银行及支行" submitRequired>
                <input
                  name="bank_name"
                  maxLength={200}
                  defaultValue={p?.bank_name || ""}
                />
              </Field>
              <Field label="银行账号" submitRequired>
                <input
                  name="bank_account"
                  maxLength={60}
                  defaultValue={p?.bank_account || ""}
                />
              </Field>
            </>
          )}
          {type === "other" && (
            <Field wide label="材料用途" submitRequired>
              <textarea
                name="purpose"
                rows={3}
                maxLength={1000}
                defaultValue={p?.purpose || ""}
              />
            </Field>
          )}
          <Field label="印章类型" required>
            <select name="seal_type" defaultValue={p?.seal_type || "contract"}>
              {Object.entries(stampLabels).map(([v, l]) => (
                <option key={v} value={v}>
                  {l as string}
                </option>
              ))}
            </select>
          </Field>
          <Field label="份数">
            <input
              name="copies"
              type="number"
              min={1}
              max={100}
              defaultValue={p?.copies || 1}
              required
            />
          </Field>
          <Field label="是否需要签字" required>
            <select
              name="signature_required"
              defaultValue={p?.signature_required === 0 ? "no" : "yes"}
            >
              <option value="yes">需要</option>
              <option value="no">不需要</option>
            </select>
          </Field>
        </div>
        <Files
          title="电子材料 · 提交时必填"
          items={existing}
          onPreview={onPreview}
          onRemove={remove}
        />
        <Picker files={files} setFiles={setFiles} label="添加电子材料" />
        {error && (
          <div className="oa-error" role="alert">
            {error}
          </div>
        )}
      </Form>
    </Modal>
  );
}
function StampEditor({ p, onClose, onDone, onPreview }: any) {
  const [files, setFiles] = useState<File[]>([]),
    [items, setItems] = useState(
      p.attachments.filter(
        (a: any) => a.kind === "scan" && a.round === p.scan_round,
      ),
    ),
    [error, setError] = useState("");
  const revision = useRef(p.revision);
  return (
    <Modal title="办理用印" wide onClose={onClose}>
      <div className="seal-action-context">
        <strong>{p.title}</strong>
        <span>{p.code}</span>
        <span>
          {stampLabels[p.seal_type]} · {p.copies} 份 ·{" "}
          {p.signature_required ? "需要签字" : "不需要签字"}
        </span>
      </div>
      <Form
        submit="提交扫描件"
        onCancel={onClose}
        onSubmit={async (f) => {
          for (const file of files) {
            const form = new FormData();
            form.set("file", file);
            const r = await mutate(
              "seals",
              `/requests/${p.id}/attachments/scan`,
              form,
              "POST",
              { "If-Match": String(revision.current) },
            );
            revision.current = r.revision;
            setFiles((v) => v.filter((x) => x !== file));
            const d = await api("seals", "/requests/" + p.id);
            setItems(
              d.attachments.filter(
                (a: any) => a.kind === "scan" && a.round === p.scan_round,
              ),
            );
          }
          await mutate(
            "seals",
            `/requests/${p.id}/stamp`,
            { note: String(f.get("note") || "") },
            "POST",
            { "If-Match": String(revision.current) },
          );
          await onDone(p.id);
        }}
      >
        <Files
          title="签字盖章扫描件 · 提交时必填"
          items={items}
          onPreview={onPreview}
          onRemove={async (a: any) => {
            setError("");
            try {
              const r = await mutate(
                "seals",
                "/attachments/" + a.id,
                {},
                "DELETE",
                { "If-Match": String(revision.current) },
              );
              revision.current = r.revision;
              setItems(items.filter((f: any) => f.id !== a.id));
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        />
        <Picker files={files} setFiles={setFiles} label="添加扫描件" />
        <Field label="用印说明" optional>
          <textarea
            rows={3}
            name="note"
            maxLength={1000}
            defaultValue={p.stamp_note}
          />
        </Field>
        {error && (
          <div className="oa-error" role="alert">
            {error}
          </div>
        )}
      </Form>
    </Modal>
  );
}
