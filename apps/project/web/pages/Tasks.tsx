import {
  AlertTriangle,
  CalendarDays,
  Circle,
  Columns3,
  GanttChart,
  List,
  MessageSquare,
  Paperclip,
  Plus,
  Search,
} from "lucide-react";
import { useState } from "react";
import { useRememberedView } from "../../../../packages/web/list-state";
import { canTransitionTask } from "../../../../shared/workflow";
import { dateLabel, overdue } from "../api";
import TaskTimeline from "../components/TaskTimeline";
import { Avatar, Badge, Button, PageHeader, TaskTable } from "../components/ui";
import { useApp } from "../context";
import { priorities, taskStatuses, type Task } from "../types";
export default function Tasks({ projectId }: { projectId?: string }) {
  const { data, open } = useApp();
  const initialFilter = new URLSearchParams(location.search).get("filter");
  const [view, setView] = useState(projectId ? "timeline" : "list"),
    [filter, setFilter] = useState(projectId ? "all" : "mine"),
    [query, setQuery] = useState(""),
    [project, setProject] = useState("all");
  useRememberedView(
    "project-tasks-" + (projectId || "all"),
    data.user.id,
    { view, filter, query, project },
    (v) => {
      setView(v.view || (projectId ? "timeline" : "list"));
      setFilter(initialFilter || v.filter || (projectId ? "all" : "mine"));
      setQuery(v.query || "");
      setProject(v.project || "all");
    },
  );
  const all = data.tasks.filter(
    (t) =>
      (!projectId || t.project_id === projectId) &&
      (project === "all" || t.project_id === project),
  );
  const tasks = all.filter(
    (t) =>
      (filter === "all" ||
        (filter === "mine" &&
          (t.owner_id === data.user.id ||
            data.collaborators.some(
              (c) => c.task_id === t.id && c.user_id === data.user.id,
            ))) ||
        (filter === "review" &&
          t.reviewer_id === data.user.id &&
          t.status === "review") ||
        (filter === "late" && overdue(t)) ||
        (filter === "transfer" &&
          !["done", "cancelled"].includes(t.status) &&
          [t.owner_id, t.reviewer_id].some(
            (id) => id && !data.users.some((u) => u.id === id && u.active),
          ))) &&
      t.title.toLowerCase().includes(query.toLowerCase()),
  );
  const readOnly =
    !!projectId &&
    ["archived", "cancelled", "completed"].includes(
      data.projects.find((p) => p.id === projectId)?.status || "",
    );
  const currentProject = data.projects.find((p) => p.id === projectId);
  return (
    <>
      {!projectId && (
        <PageHeader
          title="我的任务"
          actions={
            <Button onClick={() => open({ kind: "newTask" })}>
              <Plus size={17} />
              新建任务
            </Button>
          }
        />
      )}
      <div className={"toolbar " + (projectId ? "project-task-toolbar" : "")}>
        <div className="segmented">
          {[
            ["all", "全部任务"],
            ["mine", "我参与的"],
            ["review", "待我验收"],
            ["late", "已逾期"],
            ["transfer", "需要移交"],
          ].map(([v, l]) => (
            <button
              className={filter === v ? "active" : ""}
              key={v}
              onClick={() => setFilter(v)}
            >
              {l}
            </button>
          ))}
        </div>
        <div className="toolbar-right">
          <div className="search-input">
            <Search size={15} />
            <input
              aria-label="搜索任务"
              placeholder="搜索任务…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {!projectId && (
            <select
              aria-label="所属项目"
              value={project}
              onChange={(e) => setProject(e.target.value)}
            >
              <option value="all">全部项目</option>
              {data.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <div
            className="view-switch task-view-switch"
            role="group"
            aria-label="任务视图"
          >
            {projectId && (
              <button
                aria-label="任务排期"
                aria-pressed={view === "timeline"}
                className={view === "timeline" ? "active" : ""}
                onClick={() => setView("timeline")}
              >
                <GanttChart size={16} />
                排期
              </button>
            )}
            <button
              aria-label="任务看板"
              aria-pressed={view === "board"}
              className={view === "board" ? "active" : ""}
              onClick={() => setView("board")}
            >
              <Columns3 size={16} />
              {projectId ? "状态" : "看板"}
            </button>
            <button
              aria-label="任务列表"
              aria-pressed={view === "list"}
              className={view === "list" ? "active" : ""}
              onClick={() => setView("list")}
            >
              <List size={16} />
              列表
            </button>
          </div>
          {projectId && !readOnly && (
            <Button
              onClick={() =>
                open({
                  kind: "newTask",
                  projectId,
                })
              }
            >
              <Plus size={16} />
              新建任务
            </Button>
          )}
        </div>
      </div>
      {view === "timeline" && currentProject ? (
        <TaskTimeline
          project={currentProject}
          tasks={tasks}
          filtered={!!query || filter !== "all"}
        />
      ) : view === "list" ? (
        <section className="panel">
          <TaskTable tasks={tasks} showProject={!projectId} />
        </section>
      ) : (
        <TaskBoard tasks={tasks} projectId={projectId} readOnly={readOnly} />
      )}
    </>
  );
}
export function TaskBoard({
  tasks,
  projectId,
  readOnly,
}: {
  tasks: Task[];
  projectId?: string;
  readOnly?: boolean;
}) {
  const { data, open, mutate, toast } = useApp();
  const [dragover, setDragover] = useState("");
  return (
    <div className="kanban" role="region" aria-label="任务看板" tabIndex={0}>
      {Object.entries(taskStatuses)
        .filter(
          ([status]) =>
            status !== "cancelled" ||
            tasks.some((t) => t.status === "cancelled"),
        )
        .map(([status, label]) => (
          <section
            key={status}
            aria-label={label + "任务"}
            className={
              "kanban-column " + (dragover === status ? "dragover" : "")
            }
            onDragOver={(e) => {
              if (!readOnly) {
                e.preventDefault();
                setDragover(status);
              }
            }}
            onDragLeave={() => setDragover("")}
            onDrop={async (e) => {
              e.preventDefault();
              setDragover("");
              if (readOnly) return;
              const id = e.dataTransfer.getData("text/plain");
              const t = tasks.find((t) => t.id === id);
              if (t && t.status !== status) {
                if (
                  ["archived", "cancelled", "completed"].includes(
                    data.projects.find((p) => p.id === t.project_id)?.status ||
                      "",
                  )
                )
                  return;
                if (!canTransitionTask(t.status, status)) {
                  toast("请按未开始、进行中、待验收、已完成的顺序操作", true);
                  return;
                }
                if (
                  t.status === "review" &&
                  ["done", "doing"].includes(status) &&
                  t.reviewer_id !== data.user.id
                ) {
                  toast("仅指定验收人可验收或退回任务", true);
                  return;
                }
                if (
                  status === "cancelled" ||
                  (t.status === "review" && status === "doing")
                ) {
                  open({
                    kind: "taskStatus",
                    id: t.id,
                    status,
                    returnToBoard: true,
                  });
                  return;
                }
                try {
                  await mutate(
                    `/tasks/${id}/status`,
                    { status },
                    "POST",
                    "任务状态已更新",
                  );
                } catch (e) {
                  toast((e as Error).message, true);
                }
              }
            }}
          >
            <div className="kanban-heading">
              <span className={"column-dot " + status} />
              <h3>{label}</h3>
              <span className="count">
                {tasks.filter((t) => t.status === status).length}
              </span>
              {!readOnly && status === "todo" && (
                <button
                  className="icon-btn"
                  aria-label={"添加" + label + "任务"}
                  onClick={() => open({ kind: "newTask", projectId })}
                >
                  <Plus size={16} />
                </button>
              )}
            </div>
            <div className="kanban-cards">
              {tasks
                .filter((t) => t.status === status)
                .map((t) => (
                  <button
                    className="task-card"
                    key={t.id}
                    draggable={
                      !readOnly &&
                      !["archived", "cancelled", "completed"].includes(
                        data.projects.find((p) => p.id === t.project_id)
                          ?.status || "",
                      )
                    }
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", t.id);
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    onDragEnd={() => setDragover("")}
                    onClick={() => open({ kind: "task", id: t.id })}
                  >
                    {!projectId && (
                      <span className="task-project-name">
                        {data.projects.find((p) => p.id === t.project_id)?.name}
                      </span>
                    )}
                    <div className="task-card-tags">
                      <Badge
                        tone={
                          t.priority === "urgent"
                            ? "red"
                            : t.priority === "high"
                              ? "amber"
                              : "gray"
                        }
                      >
                        {priorities[t.priority]}
                      </Badge>
                      {!!t.blocked && (
                        <Badge tone="red">
                          <AlertTriangle size={11} />
                          受阻
                        </Badge>
                      )}
                    </div>
                    <h4>{t.title}</h4>
                    {t.description && <p>{t.description}</p>}
                    <div className="task-card-meta">
                      <span className={overdue(t) ? "overdue" : ""}>
                        <CalendarDays size={13} />
                        {dateLabel(t.due_date)}
                      </span>
                      <div>
                        {data.comments.some((c) => c.entity_id === t.id) && (
                          <span>
                            <MessageSquare size={12} />
                            {
                              data.comments.filter((c) => c.entity_id === t.id)
                                .length
                            }
                          </span>
                        )}
                        {data.files.some(
                          (f) => f.task_id === t.id && !f.deleted_at,
                        ) && <Paperclip size={13} />}
                        <Avatar
                          user={data.users.find((u) => u.id === t.owner_id)}
                          size={25}
                        />
                      </div>
                    </div>
                  </button>
                ))}
              {tasks.every((t) => t.status !== status) && (
                <div className="kanban-empty">
                  <Circle size={23} />
                  <span>暂无{label}任务</span>
                </div>
              )}
            </div>
          </section>
        ))}
    </div>
  );
}
