import manifest from "../../../packages/contracts/manifests/task-center.json";
import {
  AlertCircle,
  ArrowUpRight,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  LayoutGrid,
  List,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, bytes, dateLabel, today } from "../../../packages/web/api";
import { SectionNav } from "../../../packages/web/AppShell";
import { useRememberedView } from "../../../packages/web/list-state";
import { ListResultState } from "../../../packages/web/ListResultState";
import { usePagination } from "../../../packages/web/Pagination";
import { RecordActions } from "../../../packages/web/RecordActions";
import "../../../packages/web/styles.css";
import {
  Avatar,
  Badge,
  Button,
  DialogActions,
  Download,
  Empty,
  Field,
  FilePreview,
  Form,
  Modal,
  ModuleFrame,
  People,
  useModule,
} from "../../../packages/web/ui";
import "./styles.css";
const module = "task-center";
const states: Record<string, string> = {
  todo: "未开始",
  doing: "进行中",
  review: "待验收",
  done: "已完成",
  cancelled: "已取消",
};
const tones: Record<string, string> = {
  todo: "neutral",
  doing: "blue",
  review: "amber",
  done: "green",
  cancelled: "neutral",
};
const priorities: Record<string, string> = {
  normal: "普通",
  high: "高",
  urgent: "紧急",
};
const openStates = ["todo", "doing", "review"];
const query = () => new URLSearchParams(location.search);
function replaceQuery(changes: Record<string, string | undefined>) {
  const params = query(),
    url = new URL(location.href);
  for (const [key, value] of Object.entries(changes))
    if (value) params.set(key, value);
    else params.delete(key);
  url.search = params.toString();
  history.replaceState(null, "", url);
}
const overdue = (t: any) =>
  openStates.includes(t.status) && t.due_date < today();
export default function App() {
  const state = useModule(module),
    { data } = state;
  const [view, setView] = useState(
      ["review", "created", "all"].includes(query().get("view") || "")
        ? query().get("view")!
        : "owned",
    ),
    [mode, setMode] = useState("list"),
    [scope, setScope] = useState(
      query().get("view") === "execution" ? "execution" : "active",
    ),
    [search, setSearch] = useState(""),
    [status, setStatus] = useState(""),
    [owner, setOwner] = useState(""),
    [priority, setPriority] = useState(""),
    [dueFrom, setDueFrom] = useState(""),
    [dueTo, setDueTo] = useState(""),
    [onlyLate, setOnlyLate] = useState(false),
    [onlyTransfer, setOnlyTransfer] = useState(false),
    [edit, setEdit] = useState<any>(undefined),
    [selected, setSelected] = useState(query().get("id") || "");
  useRememberedView(
    "task-center",
    data?.user.id,
    {
      view,
      mode,
      scope,
      search,
      status,
      owner,
      priority,
      dueFrom,
      dueTo,
      onlyLate,
      onlyTransfer,
    },
    (v) => {
      setView(query().get("view") || v.view || "owned");
      setMode(v.mode || "list");
      setScope(v.scope || "active");
      setSearch(v.search || "");
      setStatus(v.status || "");
      setOwner(v.owner || "");
      setPriority(v.priority || "");
      setDueFrom(v.dueFrom || "");
      setDueTo(v.dueTo || "");
      setOnlyLate(!!v.onlyLate);
      setOnlyTransfer(!!v.onlyTransfer);
    },
  );
  const previousIdentity = useRef<string | null>(null);
  useEffect(() => {
    const identity = data ? `${data.user.id}:${data.user.role}` : null;
    setEdit(undefined);
    if (previousIdentity.current && previousIdentity.current !== identity) {
      setSelected("");
      replaceQuery({ id: undefined });
    }
    previousIdentity.current = identity;
  }, [data?.user.id, data?.user.role]);
  const person = (id: string) =>
    data?.users.find((u: any) => u.id === id) || { name: "成员" };
  const open = (id: string) => {
    setSelected(id);
    replaceQuery({ id });
  };
  const close = () => {
    setSelected("");
    replaceQuery({ id: undefined });
  };
  const choose = (v: string, urlView = v) => {
    setView(v);
    replaceQuery({ view: urlView === "owned" ? undefined : urlView });
    setOnlyTransfer(false);
    setOnlyLate(false);
    if (v === "review") {
      setScope("active");
      setStatus("");
    }
  };
  const summaryView = (v: string, execution = false) => {
    choose(v, execution ? "execution" : v);
    setScope(execution ? "execution" : "active");
    setStatus("");
    setSearch("");
    setOwner("");
    setPriority("");
    setDueFrom("");
    setDueTo("");
  };
  useEffect(() => {
    if (data && data.user.role !== "admin" && view === "all") choose("owned");
  }, [data?.user.role, view]);
  const invalidDateRange = !!(dueFrom && dueTo && dueFrom > dueTo);
  const tasks = (data?.tasks || [])
    .filter((t: any) => {
      if (view === "owned" && t.owner_id !== data.user.id) return false;
      if (
        view === "review" &&
        (t.reviewer_id !== data.user.id || t.status !== "review")
      )
        return false;
      if (view === "created" && t.creator_id !== data.user.id) return false;
      if (scope === "active" && !openStates.includes(t.status)) return false;
      if (scope === "execution" && !["todo", "doing"].includes(t.status))
        return false;
      if (scope === "history" && openStates.includes(t.status)) return false;
      return (
        (!status || t.status === status) &&
        (!owner || t.owner_id === owner) &&
        (!priority || t.priority === priority) &&
        (!dueFrom || t.due_date >= dueFrom) &&
        (!dueTo || t.due_date <= dueTo) &&
        (!onlyLate || overdue(t)) &&
        (!onlyTransfer || t.needs_transfer) &&
        [t.title, t.code, t.project_name]
          .join(" ")
          .toLowerCase()
          .includes(search.toLowerCase())
      );
    })
    .sort(
      (a: any, b: any) =>
        a.due_date.localeCompare(b.due_date) ||
        b.created_at.localeCompare(a.created_at),
    );
  const taskPage = usePagination<any>(
    tasks,
    JSON.stringify([
      view,
      mode,
      scope,
      search,
      status,
      owner,
      priority,
      dueFrom,
      dueTo,
      onlyLate,
      onlyTransfer,
    ]),
  );
  return (
    <ModuleFrame
      title={manifest.name}
      module={module}
      state={state}
      actions={
        <Button onClick={() => setEdit(null)}>
          <Plus size={17} />
          新建任务
        </Button>
      }
    >
      <div className="tc-summary">
        <button
          onClick={() => {
            summaryView("owned", true);
          }}
        >
          <span className="tc-summary-icon">
            <Clock3 size={21} />
          </span>
          <span>
            <small>待我执行</small>
            <strong>
              {data?.counts.execution || 0}
              <em>项</em>
            </strong>
          </span>
        </button>
        <button
          onClick={() => {
            summaryView("review");
          }}
        >
          <span className="tc-summary-icon amber">
            <ClipboardCheck size={21} />
          </span>
          <span>
            <small>待我验收</small>
            <strong>
              {data?.counts.review || 0}
              <em>项</em>
            </strong>
          </span>
        </button>
        <button
          onClick={() => {
            summaryView("owned");
            setOnlyLate(true);
          }}
        >
          <span className="tc-summary-icon red">
            <CalendarDays size={21} />
          </span>
          <span>
            <small>我的逾期任务</small>
            <strong>
              {data?.tasks.filter(
                (t: any) => t.owner_id === data.user.id && overdue(t),
              ).length || 0}
              <em>项</em>
            </strong>
          </span>
        </button>
        {data?.user.role === "admin" && (
          <button
            onClick={() => {
              summaryView("all");
              setOnlyTransfer(true);
            }}
          >
            <span className="tc-summary-icon">
              <AlertCircle size={21} />
            </span>
            <span>
              <small>需要移交</small>
              <strong>
                {data?.counts.transfer || 0}
                <em>项</em>
              </strong>
            </span>
          </button>
        )}
      </div>
      <div className="tc-viewbar">
        <SectionNav
          label="任务工作导航"
          value={view}
          onChange={choose}
          items={[
            { id: "owned", label: "我负责的" },
            { id: "review", label: "待我验收" },
            { id: "created", label: "我创建的" },
            ...(data?.user.role === "admin"
              ? [{ id: "all", label: "全部任务" }]
              : []),
          ]}
        />
        <div className="tc-switch" aria-label="任务视图">
          <button
            aria-pressed={mode === "list"}
            aria-label="列表视图"
            onClick={() => setMode("list")}
          >
            <List size={17} />
            <span>列表</span>
          </button>
          <button
            aria-pressed={mode === "board"}
            aria-label="状态看板"
            onClick={() => setMode("board")}
          >
            <LayoutGrid size={17} />
            <span>看板</span>
          </button>
        </div>
      </div>
      <div className="tc-filters oa-panel">
        <div className="oa-search">
          <Search size={16} />
          <input
            aria-label="搜索任务"
            placeholder="搜索任务名称、编号、项目"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          aria-label="任务范围"
          value={scope}
          onChange={(e) => setScope(e.target.value)}
        >
          <option value="active">未结束任务</option>
          <option value="execution">待执行任务</option>
          <option value="history">历史任务</option>
          <option value="all">全部状态范围</option>
        </select>
        <div id="task-filter-fields" className="tc-filter-fields">
          <select
            aria-label="任务状态"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              if (e.target.value) setScope("all");
            }}
          >
            <option value="">全部状态</option>
            {Object.entries(states).map(([k, v]) => (
              <option value={k} key={k}>
                {v}
              </option>
            ))}
          </select>
          <select
            aria-label="负责人筛选"
            value={owner}
            onChange={(e) => setOwner(e.target.value)}
          >
            <option value="">全部负责人</option>
            {data?.users.map((u: any) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
          <select
            aria-label="优先级筛选"
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
          >
            <option value="">全部优先级</option>
            {Object.entries(priorities).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <label className="tc-date-filter">
            <span>截止从</span>
            <input
              type="date"
              aria-label="截止日期起"
              value={dueFrom}
              onChange={(e) => setDueFrom(e.target.value)}
            />
          </label>
          <label className="tc-date-filter">
            <span>至</span>
            <input
              type="date"
              aria-label="截止日期止"
              value={dueTo}
              onChange={(e) => setDueTo(e.target.value)}
            />
          </label>
          <label className="oa-check">
            <input
              type="checkbox"
              checked={onlyLate}
              onChange={(e) => setOnlyLate(e.target.checked)}
            />
            仅看逾期
          </label>
          {data?.user.role === "admin" && (
            <label className="oa-check">
              <input
                type="checkbox"
                checked={onlyTransfer}
                onChange={(e) => setOnlyTransfer(e.target.checked)}
              />
              需要移交
            </label>
          )}
          <button
            className="oa-text-link"
            onClick={() => {
              setSearch("");
              setStatus("");
              setOwner("");
              setPriority("");
              setDueFrom("");
              setDueTo("");
              setOnlyLate(false);
              setOnlyTransfer(false);
            }}
          >
            重置筛选
          </button>
        </div>
      </div>
      {invalidDateRange ? (
        <div className="oa-error" role="alert">
          截止日期起不能晚于截止日期止，请调整日期范围或重置筛选。
        </div>
      ) : (
        <>
          <div className="tc-result-heading">
            <strong>{tasks.length} 项任务</strong>
          </div>
          {mode === "list" ? (
            <div className="oa-panel oa-table-wrap oa-data-table tc-list-panel">
              <table className="oa-table tc-table">
                <thead>
                  <tr>
                    <th>任务</th>
                    <th>负责人</th>
                    <th>验收人</th>
                    <th>开始 / 截止</th>
                    <th>优先级</th>
                    <th>状态</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {taskPage.items.map((t: any) => (
                    <tr key={t.id}>
                      <td>
                        <button
                          className="tc-task-title"
                          onClick={() => open(t.id)}
                        >
                          {t.title}
                        </button>
                        <span className="oa-sub">{t.code}</span>
                      </td>
                      <td data-label="负责人">
                        <span className="oa-inline">
                          <Avatar
                            name={person(t.owner_id).name}
                            color={person(t.owner_id).color}
                          />
                          {person(t.owner_id).name}
                        </span>
                      </td>
                      <td data-label="验收人">{person(t.reviewer_id).name}</td>
                      <td data-label="开始 / 截止" className="tc-cell-dates">
                        <span>{t.start_date}</span>
                        <span
                          className={"oa-sub " + (overdue(t) ? "tc-late" : "")}
                        >
                          {t.due_date}
                          {overdue(t) ? " · 已逾期" : ""}
                        </span>
                      </td>
                      <td data-label="优先级">
                        <Priority value={t.priority} />
                      </td>
                      <td data-label="状态">
                        <Badge tone={tones[t.status]}>{states[t.status]}</Badge>
                        {t.needs_transfer && (
                          <span className="oa-sub tc-late">需要移交</span>
                        )}
                      </td>
                      <td>
                        <button
                          className="oa-text-link"
                          onClick={() => open(t.id)}
                          aria-label={"查看" + t.title}
                        >
                          查看
                          <ArrowUpRight size={15} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {taskPage.controls}
              {!tasks.length && (
                <ListResultState
                  filtered={
                    !!(
                      search ||
                      status ||
                      owner ||
                      priority ||
                      dueFrom ||
                      dueTo ||
                      onlyLate ||
                      onlyTransfer
                    )
                  }
                  clear={() => {
                    setSearch("");
                    setStatus("");
                    setOwner("");
                    setPriority("");
                    setDueFrom("");
                    setDueTo("");
                    setOnlyLate(false);
                    setOnlyTransfer(false);
                  }}
                  empty={
                    view === "review"
                      ? "当前没有需要您验收的任务。"
                      : scope === "history"
                        ? "尚无已结束的任务。"
                        : "当前没有任务。可以新建任务，明确执行人、截止日期与完成标准。"
                  }
                />
              )}
            </div>
          ) : (
            <div className="tc-board" aria-label="任务状态看板">
              {Object.entries(states).map(([key, label]) => (
                <section className={"tc-column " + key} key={key}>
                  <header>
                    <span>
                      <i />
                      {label}
                    </span>
                    <Badge>
                      {tasks.filter((t: any) => t.status === key).length}
                    </Badge>
                  </header>
                  <div>
                    {tasks
                      .filter((t: any) => t.status === key)
                      .map((t: any) => (
                        <button
                          className="tc-card"
                          key={t.id}
                          onClick={() => open(t.id)}
                        >
                          <div className="tc-card-top">
                            <Priority value={t.priority} />
                            {t.needs_transfer && (
                              <Badge tone="red">需要移交</Badge>
                            )}
                          </div>
                          <h3>{t.title}</h3>
                          <p>{t.project_name || t.code}</p>
                          <footer>
                            <span className="oa-inline">
                              <Avatar
                                name={person(t.owner_id).name}
                                color={person(t.owner_id).color}
                              />
                              {person(t.owner_id).name}
                            </span>
                            <span className={overdue(t) ? "tc-late" : ""}>
                              {t.due_date.slice(5)}
                              {overdue(t) ? " · 逾期" : ""}
                            </span>
                          </footer>
                        </button>
                      ))}
                    {!tasks.some((t: any) => t.status === key) && (
                      <div className="tc-column-empty">暂无任务</div>
                    )}
                  </div>
                </section>
              ))}
            </div>
          )}
        </>
      )}
      {edit !== undefined && data && !state.error && (
        <TaskEditor
          state={state}
          task={edit}
          close={() => setEdit(undefined)}
          saved={(id) => {
            setEdit(undefined);
            open(id);
          }}
        />
      )}
      {selected && data && !state.error && (
        <Detail
          key={`${data.user.id}:${data.user.role}:${selected}`}
          id={selected}
          state={state}
          close={close}
        />
      )}
    </ModuleFrame>
  );
}
function Priority({ value }: { value: string }) {
  return (
    <span className={"tc-priority " + value}>
      <i />
      {priorities[value]}
    </span>
  );
}
function TaskEditor({
  state,
  task: initialTask,
  close,
  saved,
}: {
  state: any;
  task: any;
  close: () => void;
  saved: (id: string) => void;
}) {
  const [task] = useState(initialTask);
  const [owner, setOwner] = useState(task?.owner_id || ""),
    [reviewer, setReviewer] = useState(task?.reviewer_id || ""),
    [createId] = useState(() => crypto.randomUUID());
  return (
    <Modal title={task ? "编辑任务" : "新建任务"} wide onClose={close}>
      <Form
        onCancel={close}
        submit={task ? "保存修改" : "创建任务"}
        onSubmit={async (f) => {
          const payload = {
            title: f.get("title"),
            project_name: f.get("project_name"),
            description: f.get("description"),
            owner_id: owner,
            reviewer_id: reviewer,
            start_date: f.get("start_date"),
            due_date: f.get("due_date"),
            priority: f.get("priority"),
            ...(task
              ? { revision: task.revision }
              : {
                  id: createId,
                  checklist: String(f.get("checklist") || "")
                    .split("\n")
                    .map((v) => v.trim())
                    .filter(Boolean),
                }),
          };
          const r = await state.act(
            task ? "/tasks/" + task.id : "/tasks",
            payload,
            task ? "PATCH" : "POST",
            task ? "任务已更新" : "任务已创建",
          );
          saved(task?.id || r.id);
        }}
      >
        <Field label="任务名称" required>
          <input
            name="title"
            required
            maxLength={160}
            defaultValue={task?.title}
            placeholder="例如：完成实验室设备维护"
          />
        </Field>
        <Field label="项目名称">
          <input
            name="project_name"
            maxLength={160}
            defaultValue={task?.project_name || ""}
          />
        </Field>
        <Field label="任务说明与完成标准">
          <textarea
            name="description"
            rows={4}
            maxLength={10000}
            defaultValue={task?.description}
            placeholder="例如：完成设备巡检，提交检查表及异常照片，由验收人核对后结束。"
          />
        </Field>
        <div className="oa-grid">
          <Field label="负责人" required>
            <People
              label="任务负责人"
              users={state.data.users}
              value={owner}
              required
              onChange={(v) => {
                setOwner(v);
                if (v === reviewer) setReviewer("");
              }}
            />
          </Field>
          <Field label="验收人" required>
            <People
              label="任务验收人"
              users={state.data.users.filter((u: any) => u.id !== owner)}
              value={reviewer}
              required
              onChange={setReviewer}
            />
          </Field>
          <Field label="开始日期" required>
            <input
              name="start_date"
              type="date"
              required
              defaultValue={task?.start_date || today()}
            />
          </Field>
          <Field label="截止日期" required>
            <input
              name="due_date"
              type="date"
              required
              defaultValue={task?.due_date}
            />
          </Field>
        </div>
        <Field label="优先级">
          <select name="priority" defaultValue={task?.priority || "normal"}>
            {Object.entries(priorities).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        {!task && (
          <Field label="检查清单">
            <textarea
              name="checklist"
              rows={3}
              placeholder="每行一项，例如：检查设备状态\n完成维护并整理资料"
            />
          </Field>
        )}
      </Form>
    </Modal>
  );
}
function Detail({
  id,
  state,
  close,
}: {
  id: string;
  state: any;
  close: () => void;
}) {
  const [task, setTask] = useState<any>(null),
    [error, setError] = useState(""),
    [edit, setEdit] = useState(false),
    [action, setAction] = useState(""),
    [preview, setPreview] = useState<any>(null),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [tab, setTab] = useState("work"),
    [comment, setComment] = useState("");
  const sequence = useRef(0),
    commentId = useRef(crypto.randomUUID());
  const load = async () => {
    const seq = ++sequence.current;
    try {
      const t = await api(module, "/tasks/" + id);
      if (seq === sequence.current) {
        setTask(t);
        setError("");
      }
    } catch (e) {
      if (seq === sequence.current) {
        setError((e as Error).message);
        if ([401, 403, 404].includes((e as any).status)) {
          setTask(null);
          setEdit(false);
          setAction("");
          setPreview(null);
          setComment("");
        }
      }
    }
  };
  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 30000);
    const reload = () => void load();
    window.addEventListener("focus", reload);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", reload);
      ++sequence.current;
    };
  }, [id]);
  const act = async (
    path: string,
    body: any = {},
    method = "POST",
    message = "已保存",
  ) => {
    try {
      const r = await state.act(path, body, method, message);
      setNotice(message);
      return r;
    } finally {
      await load();
    }
  };
  const person = (uid: string) =>
    state.data.users.find((u: any) => u.id === uid) || { name: "成员" };
  const quick = async (path: string, body: any, method = "POST") => {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      await act(path, body, method);
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const editable = task && ["todo", "doing"].includes(task.status),
    related = task?.permissions;
  return (
    <>
      <Modal title="任务详情" wide onClose={close} busy={busy}>
        {error ? (
          <div role="alert" className="oa-error">
            {error}
            <Button secondary onClick={() => void load()}>
              <RefreshCw size={15} />
              重新加载
            </Button>
          </div>
        ) : !task ? (
          <p>正在加载任务…</p>
        ) : (
          <>
            <RecordActions
              module="task-center"
              path={"/tasks/" + task.id}
              name={task.code}
            />
            <div className="tc-detail-heading">
              <span className="oa-muted">{task.code}</span>
              <div className="oa-actions">
                <Badge tone={tones[task.status]}>{states[task.status]}</Badge>
                <Priority value={task.priority} />
                {overdue(task) && <Badge tone="red">已逾期</Badge>}
                <button
                  className="oa-icon"
                  aria-label="刷新任务详情"
                  onClick={() => void load()}
                >
                  <RefreshCw size={17} />
                </button>
              </div>
            </div>
            <h2 className="tc-detail-title">{task.title}</h2>
            <div className="tc-details-meta">
              {[
                ["创建人", task.creator_id],
                ["负责人", task.owner_id],
                ["验收人", task.reviewer_id],
              ].map(([label, uid]) => (
                <div key={label}>
                  <small>{label}</small>
                  <span className="oa-inline">
                    <Avatar name={person(uid).name} color={person(uid).color} />
                    {person(uid).name}
                  </span>
                </div>
              ))}
              <div>
                <small>执行日期</small>
                <span>
                  {task.start_date} — {task.due_date}
                </span>
              </div>
            </div>
            {task.needs_transfer && (
              <div className="tc-transfer-note">
                <AlertCircle size={17} />
                <span>
                  负责人或验收人已停用或失去任务中心权限，请由任务管理员移交。
                </span>
                {related.transfer && (
                  <Button secondary onClick={() => setAction("transfer")}>
                    移交任务
                  </Button>
                )}
              </div>
            )}
            {(related.manage ||
              related.cancel ||
              (related.execute &&
                ["todo", "doing", "review"].includes(task.status) &&
                (!task.needs_transfer || task.status === "review")) ||
              (related.accept && !task.needs_transfer)) && (
              <DialogActions>
                {related.manage && (
                  <Button secondary onClick={() => setEdit(true)}>
                    编辑任务
                  </Button>
                )}
                {related.execute &&
                  !task.needs_transfer &&
                  task.status === "todo" && (
                    <Button onClick={() => setAction("start")}>开始执行</Button>
                  )}
                {related.execute &&
                  !task.needs_transfer &&
                  task.status === "doing" && (
                    <Button onClick={() => setAction("submit")}>
                      提交验收
                    </Button>
                  )}
                {related.execute && task.status === "review" && (
                  <Button secondary onClick={() => setAction("withdraw")}>
                    撤回验收
                  </Button>
                )}
                {related.accept && !task.needs_transfer && (
                  <>
                    <Button onClick={() => setAction("approve")}>
                      <CheckCircle2 size={16} />
                      验收通过
                    </Button>
                    <Button secondary onClick={() => setAction("reject")}>
                      退回修改
                    </Button>
                  </>
                )}
                {related.cancel && (
                  <Button danger secondary onClick={() => setAction("cancel")}>
                    取消任务
                  </Button>
                )}
              </DialogActions>
            )}
            {notice && (
              <div className="tc-feedback" role="status">
                {notice}
              </div>
            )}
            <div className="oa-tabs tc-detail-tabs">
              {[
                ["work", "任务内容"],
                ["discussion", "讨论 " + task.comments.length],
                ["history", "处理记录"],
              ].map(([v, label]) => (
                <button
                  key={v}
                  className={tab === v ? "active" : ""}
                  onClick={() => setTab(v)}
                >
                  {label}
                </button>
              ))}
            </div>
            {tab === "work" && (
              <>
                <Field label="项目名称">
                  <p className="oa-field-value">{task.project_name || "—"}</p>
                </Field>
                <h3 className="oa-section-title">任务说明与完成标准</h3>
                <div className="tc-description">
                  {task.description || "暂无任务说明"}
                </div>
                <div className="tc-section-heading">
                  <h3>
                    检查清单{" "}
                    <span className="oa-muted">
                      {task.checklist.filter((c: any) => c.done).length} /{" "}
                      {task.checklist.length}
                    </span>
                  </h3>
                  {editable && (related.manage || related.execute) && (
                    <button
                      className="oa-text-link"
                      onClick={() => setAction("checklist")}
                    >
                      <Plus size={15} />
                      添加检查项
                    </button>
                  )}
                </div>
                <div className="tc-checklist">
                  {task.checklist.map((c: any) => (
                    <div key={c.id}>
                      <label className={c.done ? "done" : ""}>
                        <input
                          type="checkbox"
                          checked={!!c.done}
                          disabled={
                            !related.execute || task.status !== "doing" || busy
                          }
                          onChange={(e) =>
                            void quick(
                              "/checklist/" + c.id,
                              {
                                revision: task.revision,
                                done: e.target.checked,
                              },
                              "PATCH",
                            )
                          }
                        />
                        <span>{c.title}</span>
                      </label>
                      {editable && (related.manage || related.execute) && (
                        <div className="oa-actions">
                          <button
                            className="oa-icon"
                            aria-label={"编辑检查项" + c.title}
                            disabled={busy}
                            onClick={() => setAction("check-edit:" + c.id)}
                          >
                            <Pencil size={15} />
                          </button>
                          <button
                            className="oa-icon"
                            aria-label={"移除检查项" + c.title}
                            disabled={busy}
                            onClick={() => setAction("check-delete:" + c.id)}
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                  {!task.checklist.length && (
                    <p className="oa-muted">暂无检查项</p>
                  )}
                </div>
                <div className="tc-section-heading">
                  <h3>
                    附件{" "}
                    <span className="oa-muted">{task.attachments.length}</span>
                  </h3>
                  <div className="oa-actions">
                    {related.manage && (
                      <button
                        className="oa-text-link"
                        onClick={() => setAction("upload:requirement")}
                      >
                        <Paperclip size={15} />
                        上传任务要求
                      </button>
                    )}
                    {related.execute && task.status === "doing" && (
                      <button
                        className="oa-text-link"
                        onClick={() => setAction("upload:result")}
                      >
                        <Paperclip size={15} />
                        上传完成材料
                      </button>
                    )}
                  </div>
                </div>
                {task.attachments.map((a: any) => (
                  <div className="tc-attachment" key={a.id}>
                    <div>
                      <button
                        className="oa-text-link"
                        onClick={() => setPreview(a)}
                      >
                        {a.name}
                      </button>
                      <small>
                        {a.purpose === "result" ? "完成材料" : "任务要求"} ·{" "}
                        {bytes(a.size)} · {person(a.uploaded_by).name}
                      </small>
                    </div>
                    <div className="oa-actions">
                      <Download
                        module={module}
                        path={"/attachments/" + a.id + "/content?download=1"}
                        name={a.name}
                      >
                        下载
                      </Download>
                      {editable &&
                        (a.purpose === "requirement"
                          ? related.manage
                          : related.execute) && (
                          <button
                            className="oa-icon"
                            aria-label={"移除附件" + a.name}
                            onClick={() => setAction("file-delete:" + a.id)}
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                    </div>
                  </div>
                ))}
                {!task.attachments.length && (
                  <p className="oa-muted">暂无附件</p>
                )}
              </>
            )}
            {tab === "discussion" && (
              <>
                <div className="tc-comments">
                  {task.comments.map((c: any) => (
                    <article key={c.id}>
                      <Avatar
                        name={person(c.author_id).name}
                        color={person(c.author_id).color}
                      />
                      <div>
                        <header>
                          <strong>{person(c.author_id).name}</strong>
                          <small>{dateLabel(c.created_at)}</small>
                        </header>
                        <p>{c.body}</p>
                      </div>
                    </article>
                  ))}
                  {!task.comments.length && <Empty>暂无讨论</Empty>}
                </div>
                <Form
                  inlineActions
                  submit="发送"
                  onSubmit={async () => {
                    await act(
                      "/tasks/" + id + "/comments",
                      { id: commentId.current, body: comment },
                      "POST",
                      "讨论已发送",
                    );
                    setComment("");
                    commentId.current = crypto.randomUUID();
                  }}
                >
                  <Field label="讨论内容">
                    <textarea
                      required
                      rows={3}
                      maxLength={5000}
                      value={comment}
                      onChange={(e) => {
                        setComment(e.target.value);
                        commentId.current = crypto.randomUUID();
                      }}
                      placeholder="说明进展或讨论工作事项"
                    />
                  </Field>
                </Form>
              </>
            )}
            {tab === "history" && (
              <div className="tc-history">
                {task.history.map((h: any) => (
                  <article key={h.id}>
                    <i />
                    <div>
                      <strong>{h.action}</strong>
                      <span>
                        {person(h.actor_id).name} · {dateLabel(h.created_at)}
                      </span>
                      {h.note && <p>{h.note}</p>}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </>
        )}
      </Modal>
      {edit && task && (
        <TaskEditor
          state={state}
          task={task}
          close={() => setEdit(false)}
          saved={() => {
            setEdit(false);
            void load();
          }}
        />
      )}
      {action &&
        task &&
        (action.startsWith("upload:") ? (
          <UploadTask
            task={task}
            purpose={action.split(":")[1]}
            act={act}
            close={() => setAction("")}
          />
        ) : (
          <Action
            task={task}
            action={action}
            users={state.data.users}
            close={() => setAction("")}
            act={act}
          />
        ))}
      {preview && (
        <Modal title={preview.name} wide onClose={() => setPreview(null)}>
          <FilePreview
            module={module}
            path={
              "/attachments/" +
              preview.id +
              "/content" +
              (preview.has_preview ? "?preview=1" : "")
            }
            name={preview.name}
            mime={preview.has_preview ? "application/pdf" : preview.mime_type}
          />
        </Modal>
      )}
    </>
  );
}
function Action({
  task: initialTask,
  action,
  users,
  close,
  act,
}: {
  task: any;
  action: string;
  users: any[];
  close: () => void;
  act: (...args: any[]) => Promise<any>;
}) {
  const [task] = useState(initialTask);
  const labels: Record<string, string> = {
    start: "开始执行",
    submit: "提交验收",
    withdraw: "撤回验收",
    approve: "验收通过",
    reject: "退回修改",
    cancel: "取消任务",
    transfer: "移交任务",
    checklist: "添加检查项",
  };
  const title =
    labels[action] ||
    (action.startsWith("check-edit:")
      ? "编辑检查项"
      : action.startsWith("check-delete:")
        ? "移除检查项"
        : "移除附件");
  const [owner, setOwner] = useState(task.owner_id),
    [reviewer, setReviewer] = useState(task.reviewer_id);
  return (
    <Modal title={title} onClose={close}>
      <Form
        submit={title}
        submitDanger={
          ["reject", "cancel"].includes(action) ||
          action.startsWith("check-delete:") ||
          action.startsWith("file-delete:")
        }
        onCancel={close}
        onSubmit={async (f) => {
          if (action === "transfer")
            await act("/tasks/" + task.id + "/transfer", {
              revision: task.revision,
              owner_id: owner,
              reviewer_id: reviewer,
              note: f.get("note"),
            });
          else if (action === "checklist")
            await act("/tasks/" + task.id + "/checklist", {
              revision: task.revision,
              title: f.get("title"),
            });
          else if (action.startsWith("check-edit:"))
            await act(
              "/checklist/" + action.split(":")[1],
              { revision: task.revision, title: f.get("title") },
              "PATCH",
            );
          else if (action.startsWith("check-delete:"))
            await act(
              "/checklist/" + action.split(":")[1],
              { revision: task.revision },
              "DELETE",
            );
          else if (action.startsWith("file-delete:"))
            await act(
              "/attachments/" + action.split(":")[1],
              { revision: task.revision },
              "DELETE",
            );
          else
            await act("/tasks/" + task.id + "/action", {
              revision: task.revision,
              action,
              note: String(f.get("note") || ""),
            });
          close();
        }}
      >
        <p className="tc-confirm-task">{task.title}</p>
        {action === "submit" && task.checklist.some((c: any) => !c.done) && (
          <div className="oa-error">还有未完成的检查项，请完成后提交。</div>
        )}
        {action === "checklist" || action.startsWith("check-edit:") ? (
          <Field label="检查项内容">
            <input
              name="title"
              required
              maxLength={300}
              defaultValue={
                task.checklist.find((c: any) => c.id === action.split(":")[1])
                  ?.title
              }
            />
          </Field>
        ) : action === "transfer" ? (
          <>
            <Field label="负责人" required>
              <People
                label="移交负责人"
                users={users}
                required
                value={owner}
                onChange={(v) => {
                  setOwner(v);
                  if (v === reviewer) setReviewer("");
                }}
              />
            </Field>
            <Field label="验收人" required>
              <People
                label="移交验收人"
                users={users.filter((u) => u.id !== owner)}
                required
                value={reviewer}
                onChange={setReviewer}
              />
            </Field>
            <Field label="移交原因">
              <textarea name="note" required maxLength={2000} />
            </Field>
          </>
        ) : ["reject", "cancel"].includes(action) ? (
          <Field label={action === "reject" ? "退回原因" : "取消原因"}>
            <textarea name="note" required maxLength={2000} />
          </Field>
        ) : ["approve", "submit", "withdraw"].includes(action) ? (
          <Field label="处理说明">
            <textarea name="note" maxLength={2000} />
          </Field>
        ) : (
          <p className="oa-muted">
            {action === "start"
              ? "开始后可以勾选检查项并上传完成材料。"
              : "确认移除该内容。"}
          </p>
        )}
      </Form>
    </Modal>
  );
}
function UploadTask({
  task: initialTask,
  purpose,
  act,
  close,
}: {
  task: any;
  purpose: string;
  act: (...args: any[]) => Promise<any>;
  close: () => void;
}) {
  const [task] = useState(initialTask);
  const requestId = useRef(crypto.randomUUID());
  return (
    <Modal
      title={purpose === "result" ? "上传完成材料" : "上传任务要求"}
      onClose={close}
    >
      <Form
        submit="上传"
        onCancel={close}
        onSubmit={async (f) => {
          f.set("purpose", purpose);
          f.set("revision", String(task.revision));
          f.set("id", requestId.current);
          await act(
            "/tasks/" + task.id + "/attachments",
            f,
            "POST",
            "附件已上传",
          );
          close();
        }}
      >
        <Field label="文件">
          <input name="file" type="file" required accept="*/*" />
        </Field>
      </Form>
    </Modal>
  );
}
