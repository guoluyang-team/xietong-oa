import {
  supportMode,
  supportTeamId,
  supportPath,
  supportEntry,
} from "./access";
import manifest from "../../../packages/contracts/manifests/feedback.json";
import { FileText, Plus, RefreshCw, Trash2 } from "lucide-react";
import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { api, bytes, dateLabel, mutate } from "../../../packages/web/api";
import { SectionNav } from "../../../packages/web/AppShell";
import { useRememberedView } from "../../../packages/web/list-state";
import { VisibleTeamProvider } from "../../../packages/web/TeamContext";
import { ListResultState } from "../../../packages/web/ListResultState";
import { RecordActions } from "../../../packages/web/RecordActions";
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
  feedbackEvents,
  feedbackResults,
  feedbackStates,
  feedbackTypes,
} from "../shared/policy";

const ScopeContext = createContext<Record<string, string>>({});
type Attachment = {
  id: string;
  message_id: string;
  name: string;
  mime_type: string;
  size: number;
  preview_available?: boolean;
};
type Message = {
  id: string;
  sequence: number;
  action: keyof typeof feedbackEvents;
  author_name: string;
  author_role: string;
  perspective: string;
  body: string;
  result: keyof typeof feedbackResults | null;
  created_at: string;
};
type Ticket = {
  team_id: string;
  team_name: string;
  team_code: string;
  handler_id: string | null;
  handler_name: string | null;
  handler_role: "admin" | "support" | null;
  id: string;
  code: string;
  creator_id: string;
  creator_name: string;
  type: keyof typeof feedbackTypes;
  scope: string;
  title: string;
  description: string;
  occurred_at: string | null;
  status: keyof typeof feedbackStates;
  result: keyof typeof feedbackResults | null;
  revision: number;
  created_at: string;
  updated_at: string;
  unread: boolean;
  permissions: Record<Action, boolean>;
  messages: Message[];
  attachments: Attachment[];
  last_sequence: number;
  history: {
    id: string;
    action: keyof typeof feedbackEvents;
    from_status: keyof typeof feedbackStates | null;
    to_status: keyof typeof feedbackStates;
    actor_name: string;
    created_at: string;
  }[];
};
type Action =
  | "reply"
  | "start"
  | "claim"
  | "release"
  | "takeover"
  | "request_info"
  | "close"
  | "withdraw"
  | "reopen";
const labels: Record<Action, string> = {
  reply: "回复",
  start: "开始处理",
  claim: "认领处理",
  release: "释放认领",
  takeover: "接手处理",
  request_info: "要求补充",
  close: "结束处理",
  withdraw: "撤回反馈",
  reopen: "重新打开",
};
function Status({ status }: { status: Ticket["status"] }) {
  return (
    <Badge tone={feedbackStates[status].tone}>
      {feedbackStates[status].label}
    </Badge>
  );
}
function Options({ values }: { values: Record<string, string> }) {
  return (
    <>
      {Object.entries(values).map(([key, label]) => (
        <option key={key} value={key}>
          {label}
        </option>
      ))}
    </>
  );
}

export default function App() {
  const state = useModule("feedback");
  return (
    <ModuleFrame
      module="feedback"
      state={state}
      title={supportMode ? supportEntry.name : manifest.name}
      pageIdentity={
        supportMode
          ? { title: supportEntry.name, role: supportEntry.role_label }
          : undefined
      }
    >
      {state.data && (
        <ScopeContext.Provider value={state.data.scopes}>
          <Workspace
            key={
              state.data.user.id +
              ":" +
              state.data.user.role +
              ":" +
              Object.keys(state.data.scopes).join(",")
            }
            user={state.data.user}
            users={state.data.users}
            notify={state.setNotice}
          />
        </ScopeContext.Provider>
      )}
    </ModuleFrame>
  );
}
function Workspace({
  user,
  users,
  notify,
}: {
  user: { id: string; role: string };
  users: { id: string; name: string }[];
  notify: (s: string) => void;
}) {
  const feedbackScopes = useContext(ScopeContext);
  const [view, setView] = useState(user.role !== "member" ? "all" : "mine");
  const [filters, setFilters] = useState({
    q: "",
    status: "",
    type: "",
    scope: "",
    unread: "0",
    creator: "",
    assignment: "",
    team: "",
  });
  const [page, setPage] = useState(1),
    [data, setData] = useState<{
      items: Ticket[];
      counts: Record<string, number>;
      total: number;
    } | null>(null);
  const [error, setError] = useState(""),
    [denied, setDenied] = useState(false),
    [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<Ticket | null>(null),
    [create, setCreate] = useState(false);
  const [operation, setOperation] = useState<{
    ticket: Ticket;
    action: Action;
  } | null>(null);
  const [preview, setPreview] = useState<Attachment | null>(null);
  const activeId = useRef<string | null>(null),
    detailSequence = useRef(0),
    listSequence = useRef(0),
    mounted = useRef(true);
  useRememberedView(
    "feedback" + (supportMode ? "-support" : ""),
    user.id,
    { view, filters, page },
    (v) => {
      setView(user.role === "member" ? "mine" : v.view || "all");
      setFilters({
        assignment: "",
        team: "",
        ...(v.filters || {
          q: "",
          status: "",
          type: "",
          scope: "",
          unread: "0",
          creator: "",
        }),
        scope: Object.hasOwn(feedbackScopes, v.filters?.scope || "")
          ? v.filters.scope
          : "",
      });
      setPage(v.page || 1);
    },
  );
  const filter = (name: keyof typeof filters, value: string) => {
    setFilters((f) => ({ ...f, [name]: value }));
    setPage(1);
  };
  const fail = useCallback((e: any) => {
    if (!mounted.current) return;
    setError(e.message);
    if ([401, 403].includes(e.status)) {
      setDenied(true);
      setData(null);
      setCreate(false);
      setDetail(null);
      setOperation(null);
      setPreview(null);
      activeId.current = null;
    }
  }, []);
  const load = useCallback(async () => {
    const seq = ++listSequence.current;
    setLoading(true);
    try {
      const result = await api(
        "feedback",
        "/feedback?" +
          new URLSearchParams({
            ...Object.fromEntries(
              Object.entries(filters).filter(
                ([k]) => supportMode || k !== "team",
              ),
            ),
            view,
            page: String(page),
            page_size: "20",
          }),
      );
      if (!mounted.current || seq !== listSequence.current) return;
      const max = Math.max(1, Math.ceil(result.total / 20));
      if (page > max) {
        setPage(max);
        return;
      }
      setData(result);
      setError("");
      setDenied(false);
    } catch (e) {
      if (seq === listSequence.current) fail(e);
    } finally {
      if (mounted.current && seq === listSequence.current) setLoading(false);
    }
  }, [filters, view, page, fail]);
  const readDetail = useCallback(
    async (fid: string) => {
      const seq = ++detailSequence.current;
      try {
        const d: Ticket = await api("feedback", "/feedback/" + fid);
        if (
          !mounted.current ||
          seq !== detailSequence.current ||
          activeId.current !== fid
        )
          return;
        setDetail(d);
        return d;
      } catch (e: any) {
        if (!mounted.current || seq !== detailSequence.current) return;
        if ([401, 403, 404].includes(e.status)) {
          activeId.current = null;
          setDetail(null);
          setOperation(null);
          setPreview(null);
        }
        fail(e);
      }
    },
    [fail],
  );
  const openDetail = useCallback(
    (fid: string, teamId?: string) => {
      if (supportMode && teamId && teamId !== supportTeamId) {
        location.href = `${supportPath}t/${teamId}/?id=${fid}`;
        return;
      }
      activeId.current = fid;
      setDetail(null);
      setOperation(null);
      setPreview(null);
      history.replaceState(null, "", "?id=" + fid);
      void readDetail(fid);
    },
    [readDetail],
  );
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      listSequence.current++;
      detailSequence.current++;
    };
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    // Covered details and background tabs have not shown the new snapshot to the reader.
    if (
      !detail ||
      operation ||
      preview ||
      create ||
      document.visibilityState !== "visible"
    )
      return;
    let cancelled = false;
    void mutate("feedback", `/feedback/${detail.id}/read`, {
      sequence: Number(detail.last_sequence),
    })
      .then(() => {
        if (!cancelled && mounted.current) void load();
      })
      .catch((e) => {
        if (!cancelled) fail(e);
      });
    return () => {
      cancelled = true;
    };
  }, [detail, operation, preview, create, load, fail]);
  useEffect(() => {
    const refresh = () => {
      void load();
      if (activeId.current) void readDetail(activeId.current);
    };
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, 30000);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [load, readDetail]);
  const initial = useRef(false);
  useEffect(() => {
    const fid = new URLSearchParams(location.search).get("id");
    if (!initial.current && fid) openDetail(fid);
    initial.current = true;
    return () => {
      initial.current = false;
    };
  }, [openDetail]);
  const closeDetail = () => {
    activeId.current = null;
    detailSequence.current++;
    setDetail(null);
    history.replaceState(null, "", location.pathname);
  };
  const done = async (fid: string) => {
    setCreate(false);
    setOperation(null);
    notify("已提交");
    openDetail(fid);
    await load();
  };
  if (denied)
    return (
      <div className="oa-error" role="alert">
        {error} <a href="/">返回办公首页</a>
      </div>
    );
  const count = Object.values(data?.counts || {}).reduce((a, b) => a + b, 0);
  return (
    <>
      <div className="oa-page-heading">
        {user.role === "admin" ? (
          <SectionNav
            label="反馈视图"
            value={view}
            onChange={(v) => {
              setView(v);
              setPage(1);
            }}
            items={[
              { id: "all", label: "全部反馈" },
              { id: "mine", label: "我的反馈" },
            ]}
          />
        ) : (
          <h2>{supportMode ? "各团队反馈" : "我的反馈"}</h2>
        )}
        {!supportMode && (
          <Button onClick={() => setCreate(true)}>
            <Plus size={17} />
            新建反馈
          </Button>
        )}
      </div>
      <div className="oa-tabs" role="group" aria-label="反馈状态">
        <button
          className={!filters.status ? "active" : ""}
          onClick={() => filter("status", "")}
        >
          全部 {count}
        </button>
        {Object.entries(feedbackStates).map(([key, s]) => (
          <button
            key={key}
            className={filters.status === key ? "active" : ""}
            onClick={() => filter("status", key)}
          >
            {s.label} {data?.counts[key] || 0}
          </button>
        ))}
      </div>
      <div className="feedback-filters">
        <div className="feedback-search">
          <Field label="搜索" optional={false}>
            <input
              value={filters.q}
              maxLength={160}
              placeholder="编号、标题或沟通内容"
              onChange={(e) => filter("q", e.target.value)}
            />
          </Field>
        </div>
        <Field label="反馈类型" optional={false}>
          <select
            aria-label="反馈类型"
            value={filters.type}
            onChange={(e) => filter("type", e.target.value)}
          >
            <option value="">全部类型</option>
            <Options values={feedbackTypes} />
          </select>
        </Field>
        <Field label="反馈范围" optional={false}>
          <select
            aria-label="反馈范围"
            value={filters.scope}
            onChange={(e) => filter("scope", e.target.value)}
          >
            <option value="">全部范围</option>
            <Options values={feedbackScopes} />
          </select>
        </Field>
        {user.role === "admin" && (
          <Field label="提交人" optional={false}>
            <select
              value={filters.creator}
              onChange={(e) => filter("creator", e.target.value)}
            >
              <option value="">全部人员</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        {supportMode && (
          <Field label="提交团队" optional={false}>
            <input
              value={filters.team}
              maxLength={100}
              placeholder="团队名称或完整短编号"
              onChange={(e) => filter("team", e.target.value)}
            />
          </Field>
        )}
        {user.role !== "member" && (
          <Field label="处理归属" optional={false}>
            <select
              value={filters.assignment}
              onChange={(e) => filter("assignment", e.target.value)}
            >
              <option value="">全部处理人</option>
              <option value="unassigned">尚未认领</option>
              <option value="assigned_to_me">由我处理</option>
            </select>
          </Field>
        )}
        <label className="feedback-unread-filter">
          <input
            type="checkbox"
            checked={filters.unread === "1"}
            onChange={(e) => filter("unread", e.target.checked ? "1" : "0")}
          />
          仅看未读
        </label>
        <Button
          secondary
          onClick={() => {
            setFilters({
              q: "",
              status: "",
              type: "",
              scope: "",
              unread: "0",
              creator: "",
              assignment: "",
              team: "",
            });
            setPage(1);
          }}
        >
          重置
        </Button>
        <Button
          secondary
          aria-label="刷新反馈列表"
          onClick={() => void load()}
          disabled={loading}
        >
          <RefreshCw size={16} />
        </Button>
      </div>
      {error && (
        <div className="oa-error" role="alert">
          {error}
        </div>
      )}
      <div className="oa-panel feedback-list">
        <div className="oa-data-table" aria-busy={loading}>
          <table className="oa-table">
            <thead>
              <tr>
                <th>编号／标题</th>
                <th>类型</th>
                <th>反馈范围</th>
                <th>提交人</th>
                <th>状态</th>
                <th>当前处理人</th>
                <th>最后更新</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {data?.items.map((t) => (
                <tr key={t.id}>
                  <td className="feedback-title">
                    <button
                      className="oa-text-link"
                      onClick={() => openDetail(t.id, t.team_id)}
                    >
                      {t.title}
                    </button>
                    {!!t.unread && (
                      <span className="feedback-unread">新进展</span>
                    )}
                    <small>
                      {t.code}
                      {supportMode ? ` · ${t.team_name} · ${t.team_code}` : ""}
                    </small>
                  </td>
                  <td>{feedbackTypes[t.type]}</td>
                  <td>{feedbackScopes[t.scope] || feedbackScopes.other}</td>
                  <td>{t.creator_name}</td>
                  <td>
                    <Status status={t.status} />
                  </td>
                  <td>
                    {t.handler_name || (t.status === "closed" ? "—" : "待认领")}
                  </td>
                  <td>{dateLabel(t.updated_at)}</td>
                  <td>
                    <button
                      className="oa-text-link"
                      onClick={() => openDetail(t.id, t.team_id)}
                    >
                      查看
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data?.items.length && (
            <ListResultState
              loading={loading}
              error={error}
              retry={() => void load()}
              filtered={Object.entries(filters).some(([k, v]) =>
                k === "unread" ? v === "1" : !!v,
              )}
              clear={() => {
                setFilters({
                  q: "",
                  status: "",
                  type: "",
                  scope: "",
                  unread: "0",
                  creator: "",
                  assignment: "",
                  team: "",
                });
                setPage(1);
              }}
              empty={
                supportMode || (user.role === "admin" && view === "all")
                  ? "尚无用户反馈。收到反馈后可在这里认领并回复。"
                  : "您尚未提交反馈。遇到问题或有改进建议时，可以在这里告诉我们。"
              }
            />
          )}
        </div>
        <div className="oa-pagination">
          <span>
            共 {data?.total || 0} 条 · {page} /{" "}
            {Math.max(1, Math.ceil((data?.total || 0) / 20))} 页
          </span>
          <Button
            secondary
            disabled={page === 1 || loading}
            onClick={() => setPage((p) => p - 1)}
          >
            上一页
          </Button>
          <Button
            secondary
            disabled={page * 20 >= (data?.total || 0) || loading}
            onClick={() => setPage((p) => p + 1)}
          >
            下一页
          </Button>
        </div>
      </div>
      <FeedbackTeam ticket={operation?.ticket || detail}>
        {detail && (
          <Detail
            ticket={detail}
            user={user}
            close={closeDetail}
            preview={setPreview}
            operate={(action) => setOperation({ ticket: detail, action })}
          />
        )}
        {create && <Composer close={() => setCreate(false)} done={done} />}
        {operation && (
          <Composer
            key={operation.ticket.id + operation.action}
            ticket={operation.ticket}
            action={operation.action}
            own={!supportMode && operation.ticket.creator_id === user.id}
            close={() => setOperation(null)}
            done={done}
          />
        )}
        {preview && (
          <Modal title={preview.name} wide onClose={() => setPreview(null)}>
            <FilePreview
              module="feedback"
              path={`/attachments/${preview.id}/content${preview.preview_available ? "?preview=1" : ""}`}
              name={preview.name}
              mime={
                preview.preview_available
                  ? "application/pdf"
                  : preview.mime_type
              }
            />
          </Modal>
        )}
      </FeedbackTeam>
    </>
  );
}
function FeedbackTeam({
  ticket,
  children,
}: {
  ticket: Ticket | null;
  children: ReactNode;
}) {
  if (!supportMode) return children;
  return (
    <VisibleTeamProvider
      team={
        ticket
          ? {
              id: ticket.team_id,
              name: ticket.team_name + " · " + ticket.team_code,
            }
          : null
      }
    >
      {children}
    </VisibleTeamProvider>
  );
}
function Files({
  files,
  preview,
}: {
  files: Attachment[];
  preview: (a: Attachment) => void;
}) {
  return (
    <div className="feedback-file-list">
      {files.map((a) => (
        <div className="feedback-file" key={a.id}>
          <FileText size={18} />
          <button className="oa-text-link" onClick={() => preview(a)}>
            {a.name}
          </button>
          <small>{bytes(Number(a.size))}</small>
          <Download
            module="feedback"
            path={`/attachments/${a.id}/content?download=1`}
            name={a.name}
          >
            下载
          </Download>
        </div>
      ))}
    </div>
  );
}
function Info({
  label,
  value,
  wide = false,
}: {
  label: string;
  value: any;
  wide?: boolean;
}) {
  return (
    <div className={wide ? "feedback-wide" : ""}>
      <dt>{label}</dt>
      <dd>{value || "—"}</dd>
    </div>
  );
}
function Detail({
  ticket: t,
  user,
  close,
  preview,
  operate,
}: {
  ticket: Ticket;
  user: { id: string };
  close: () => void;
  preview: (a: Attachment) => void;
  operate: (a: Action) => void;
}) {
  const feedbackScopes = useContext(ScopeContext);
  const first = t.messages.find((m) => m.action === "created"),
    actions = (Object.keys(labels) as Action[]).filter(
      (a) => t.permissions[a] && !(a === "claim" && t.permissions.start),
    );
  const primary = actions.includes("reply")
    ? "reply"
    : actions.includes("reopen")
      ? "reopen"
      : actions[0];
  return (
    <Modal title={t.title} subtitle={t.code} wide onClose={close}>
      <RecordActions
        module="feedback"
        path={"/feedback/" + t.id}
        name={t.code}
      />
      <section className="feedback-section">
        <h3>基本信息</h3>
        <dl>
          {supportMode && (
            <Info
              label="提交团队"
              value={`${t.team_name} · ${t.team_code}`}
              wide
            />
          )}
          <Info label="反馈类型" value={feedbackTypes[t.type]} />
          <Info
            label="反馈范围"
            value={feedbackScopes[t.scope] || feedbackScopes.other}
          />
          <Info label="标题" value={t.title} wide />
          <Info
            label="详细描述"
            value={<div className="feedback-description">{t.description}</div>}
            wide
          />
          {t.type === "issue" && (
            <Info
              label="发生时间"
              value={dateLabel(t.occurred_at || undefined)}
            />
          )}
          <Info label="提交人" value={t.creator_name} />
          <Info label="提交时间" value={dateLabel(t.created_at)} />
          <Info label="状态" value={<Status status={t.status} />} />
          <Info
            label="当前处理人"
            value={
              t.handler_name
                ? `${t.handler_name} · ${t.handler_role === "support" ? "产品客服" : "团队反馈运维"}`
                : t.status === "closed"
                  ? "—"
                  : "待认领"
            }
          />
          {t.status === "closed" && (
            <Info
              label="处理结论"
              value={t.result && feedbackResults[t.result]}
            />
          )}
        </dl>
      </section>
      <section className="feedback-section">
        <h3>原始附件</h3>
        {t.attachments.some((a) => a.message_id === first?.id) ? (
          <Files
            files={t.attachments.filter((a) => a.message_id === first?.id)}
            preview={preview}
          />
        ) : (
          <p className="oa-muted">—</p>
        )}
      </section>
      <section className="feedback-section">
        <h3>沟通记录</h3>
        <div className="feedback-messages">
          {t.messages
            .filter((m) => !["created", "start"].includes(m.action))
            .map((m) => (
              <article className="feedback-message" key={m.id}>
                <header>
                  <strong>{m.author_name}</strong>
                  <Badge
                    tone={m.perspective === "operator" ? "blue" : "neutral"}
                  >
                    {m.author_role === "support"
                      ? "产品运维"
                      : m.perspective === "operator"
                        ? "本团队反馈运维"
                        : "提交人"}
                  </Badge>
                  <span>{feedbackEvents[m.action]}</span>
                  <time>{dateLabel(m.created_at)}</time>
                </header>
                {m.result && <p>处理结论：{feedbackResults[m.result]}</p>}
                {m.body && (
                  <div className="feedback-message-body">{m.body}</div>
                )}
                <Files
                  files={t.attachments.filter((a) => a.message_id === m.id)}
                  preview={preview}
                />
              </article>
            ))}
          {!t.messages.some(
            (m) => !["created", "start"].includes(m.action),
          ) && <p className="oa-muted">暂无沟通记录</p>}
        </div>
      </section>
      <section className="feedback-section">
        <h3>处理记录</h3>
        <ol className="feedback-history">
          {t.history.map((h) => (
            <li key={h.id}>
              {h.from_status ? feedbackStates[h.from_status].label + " → " : ""}
              {feedbackStates[h.to_status].label} · {h.actor_name}
              <time>{dateLabel(h.created_at)}</time>
            </li>
          ))}
        </ol>
      </section>
      {!!actions.length && (
        <DialogActions>
          {actions.map((a) => (
            <Button
              key={a}
              secondary={a !== primary}
              danger={a === "withdraw"}
              onClick={() => operate(a)}
            >
              {a === "reply" && !supportMode && t.creator_id === user.id
                ? "补充说明"
                : labels[a]}
            </Button>
          ))}
        </DialogActions>
      )}
    </Modal>
  );
}

function Composer({
  ticket,
  action,
  own,
  close,
  done,
}: {
  ticket?: Ticket;
  action?: Action;
  own?: boolean;
  close: () => void;
  done: (id: string) => Promise<void>;
}) {
  const feedbackScopes = useContext(ScopeContext);
  const [type, setType] = useState<keyof typeof feedbackTypes>("suggestion"),
    [files, setFiles] = useState<File[]>([]),
    [fileError, setFileError] = useState("");
  const [conflict, setConflict] = useState(false),
    [latest, setLatest] = useState<Ticket | null>(null),
    [refreshing, setRefreshing] = useState(false);
  const revision = useRef(ticket?.revision),
    uploaded = useRef(new Map<File, string>()),
    committed = useRef(false);
  const retry = useRef({ payload: "", key: "" });
  const title = !ticket
    ? "新建反馈"
    : action === "reply" && own
      ? "补充说明"
      : labels[action!];
  useEffect(
    () => () => {
      if (!committed.current)
        for (const aid of uploaded.current.values())
          void mutate("feedback", "/attachments/" + aid, {}, "DELETE").catch(
            () => {},
          );
    },
    [],
  );
  const pick = (list: FileList | null) => {
    const next = [...files, ...Array.from(list || [])];
    if (next.length > 10) {
      setFileError("每次最多选择 10 份附件");
      return;
    }
    if (next.some((f) => f.size > 50 * 1024 * 1024)) {
      setFileError("单个附件最大 50 MB");
      return;
    }
    setFiles(next);
    setFileError("");
  };
  const remove = (file: File) => {
    const aid = uploaded.current.get(file);
    if (aid) {
      void mutate("feedback", "/attachments/" + aid, {}, "DELETE").catch(
        () => {},
      );
      uploaded.current.delete(file);
    }
    setFiles((f) => f.filter((item) => item !== file));
    setFileError("");
  };
  const refresh = async () => {
    setRefreshing(true);
    try {
      const d = await api<Ticket>("feedback", "/feedback/" + ticket!.id);
      setLatest(d);
      revision.current = d.revision;
      setConflict(false);
      setFileError("");
    } catch (e: any) {
      setFileError(e.message);
    } finally {
      setRefreshing(false);
    }
  };
  return (
    <Modal
      title={title}
      subtitle={ticket?.code}
      wide={!ticket}
      onClose={close}
      busy={refreshing}
    >
      <Form
        className={!ticket ? "feedback-form" : ""}
        submit={!ticket ? "提交反馈" : action === "reply" ? "发送" : title}
        submitDanger={action === "withdraw"}
        onCancel={close}
        onSubmit={async (form) => {
          if (latest && action && !latest.permissions[action])
            throw new Error(
              "当前反馈状态已变化，此操作不再适用；请关闭窗口查看最新进展",
            );
          if (conflict) throw new Error("请先刷新并核对最新进展");
          if (fileError) throw new Error(fileError);
          for (const file of files)
            if (!uploaded.current.has(file)) {
              const fd = new FormData();
              fd.set("file", file);
              const result = await mutate("feedback", "/attachments", fd);
              uploaded.current.set(file, result.id);
            }
          const body: any = ticket
            ? {
                action,
                body: action === "start" ? "" : String(form.get("body") || ""),
                ...(action === "close" ? { result: form.get("result") } : {}),
              }
            : {
                type,
                scope: form.get("scope"),
                title: form.get("title"),
                description: form.get("description"),
                occurred_at:
                  type === "issue" ? String(form.get("occurred_at") || "") : "",
              };
          body.attachment_ids = files.map((f) => uploaded.current.get(f));
          const payload = JSON.stringify(body);
          if (payload !== retry.current.payload)
            retry.current = { payload, key: crypto.randomUUID() };
          body.request_key = retry.current.key;
          let result;
          try {
            result = await mutate(
              "feedback",
              ticket ? `/feedback/${ticket.id}/messages` : "/feedback",
              body,
              "POST",
              ticket ? { "If-Match": String(revision.current) } : {},
            );
          } catch (e: any) {
            if (e.status === 409 && ticket) setConflict(true);
            throw e;
          }
          committed.current = true;
          await done(result.id);
        }}
      >
        {!ticket ? (
          <>
            <Field label="反馈类型">
              <select
                name="type"
                value={type}
                required
                onChange={(e) => setType(e.target.value as any)}
              >
                <Options values={feedbackTypes} />
              </select>
            </Field>
            <Field label="反馈范围">
              <select name="scope" defaultValue="" required>
                <option value="" disabled>
                  请选择
                </option>
                <Options values={feedbackScopes} />
              </select>
            </Field>
            <Field label="标题" wide>
              <input name="title" required maxLength={160} />
            </Field>
            <Field label="详细描述" wide>
              <textarea
                name="description"
                rows={7}
                required
                maxLength={10000}
                placeholder={
                  type === "issue"
                    ? "请描述操作步骤、实际出现的情况和预期结果"
                    : "请描述遇到的不便，以及希望如何改进"
                }
              />
            </Field>
            {type === "issue" && (
              <Field label="发生时间">
                <input name="occurred_at" type="datetime-local" />
              </Field>
            )}
          </>
        ) : (
          <>
            {["start", "claim"].includes(action || "") ? (
              <p>
                {labels[action!]}“{ticket.title}”？认领后将由您负责跟进。
              </p>
            ) : (
              <>
                {action === "takeover" && (
                  <p>
                    当前由 {ticket.handler_name}{" "}
                    跟进。接手后由您负责，请说明接手原因，原处理人可在沟通记录中查看。
                  </p>
                )}
                {action === "release" && (
                  <p>
                    释放后回到待认领队列，处理状态保持不变。请说明交接进展。
                  </p>
                )}
                {action === "close" && (
                  <Field label="处理结论">
                    <select name="result" required defaultValue="">
                      <option value="" disabled>
                        请选择
                      </option>
                      <Options
                        values={Object.fromEntries(
                          Object.entries(feedbackResults).filter(
                            ([k]) => k !== "withdrawn",
                          ),
                        )}
                      />
                    </select>
                  </Field>
                )}
                <Field
                  label={
                    action === "request_info"
                      ? "需要补充的信息"
                      : action === "reopen" || action === "withdraw"
                        ? "原因"
                        : "说明"
                  }
                  wide
                >
                  <textarea
                    name="body"
                    rows={7}
                    required={action !== "reply" || files.length === 0}
                    maxLength={10000}
                  />
                </Field>
              </>
            )}
            {(conflict || latest) && (
              <div className="feedback-conflict feedback-wide" role="status">
                {conflict && (
                  <>
                    <p>
                      反馈有新进展，当前输入已保留。请刷新并核对后重新提交。
                    </p>
                    <Button
                      secondary
                      type="button"
                      onClick={() => void refresh()}
                    >
                      刷新并核对
                    </Button>
                  </>
                )}
                {latest && (
                  <>
                    <p>最新状态：{feedbackStates[latest.status].label}</p>
                    {latest.messages.slice(-3).map((m) => (
                      <p key={m.id}>
                        {m.author_name} · {feedbackEvents[m.action]}：
                        {m.body || "—"}
                      </p>
                    ))}
                    <p>
                      {action && latest.permissions[action]
                        ? "请核对以上进展，再提交当前内容。"
                        : "当前操作已不再适用，请关闭窗口查看反馈。"}
                    </p>
                  </>
                )}
              </div>
            )}
          </>
        )}
        {!["start", "claim", "release", "takeover"].includes(action || "") &&
          !supportMode && (
            <div className="feedback-picker">
              <p>反馈内容及附件将提供给本团队反馈运维和产品运维用于处理。</p>
              <label htmlFor="feedback-attachments">附件（选填）</label>
              <input
                id="feedback-attachments"
                type="file"
                multiple
                onChange={(e) => {
                  pick(e.target.files);
                  e.target.value = "";
                }}
              />
              <p>支持截图与文件，每次最多 10 份，单份不超过 50 MB。</p>
              {files.map((f, i) => (
                <div className="feedback-file" key={i}>
                  <FileText size={18} />
                  <span>{f.name}</span>
                  <small>{bytes(f.size)}</small>
                  <button
                    className="oa-icon"
                    type="button"
                    aria-label={"移除 " + f.name}
                    onClick={() => remove(f)}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
            </div>
          )}
        {fileError && (
          <div className="oa-error" role="alert">
            {fileError}
          </div>
        )}
      </Form>
    </Modal>
  );
}
