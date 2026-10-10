import { useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowUpRight,
  ArrowRight,
  Plus,
  FolderKanban,
  CheckCheck,
  Clock3,
  AlertCircle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { useApp } from "../context";
import { dateLabel, isOpen, overdue, today } from "../api";
import {
  Button,
  PageHeader,
  StatCard,
  PanelTitle,
  ProjectCard,
  TaskTable,
  ActivityList,
  Empty,
  Badge,
} from "../components/ui";
export default function Dashboard() {
  const { data, open } = useApp();
  const [taskFilter, setTaskFilter] = useState("todo");
  const activeProjectIds = new Set(
    data.projects
      .filter((p) => !["archived", "completed", "cancelled"].includes(p.status))
      .map((p) => p.id),
  );
  const activeTasks = data.tasks.filter((t) =>
    activeProjectIds.has(t.project_id),
  );
  const mine = activeTasks.filter(
    (t) =>
      t.owner_id === data.user.id ||
      t.reviewer_id === data.user.id ||
      data.collaborators.some(
        (c) => c.task_id === t.id && c.user_id === data.user.id,
      ),
  );
  const pending = mine.filter(isOpen);
  const reviews = activeTasks.filter(
    (t) => t.status === "review" && t.reviewer_id === data.user.id,
  );
  const projects = data.projects.filter((p) => p.status === "active");
  const tasks = (
    taskFilter === "review"
      ? reviews
      : taskFilter === "late"
        ? mine.filter(overdue)
        : pending
  )
    .sort((a, b) => (a.due_date || "9999").localeCompare(b.due_date || "9999"))
    .slice(0, 5);
  return (
    <>
      <PageHeader
        eyebrow="DASHBOARD / OVERVIEW"
        title="工作台"
        actions={
          <>
            <span className="today-label">
              <CalendarDays size={15} />
              {new Date().toLocaleDateString("zh-CN", {
                month: "long",
                day: "numeric",
                weekday: "long",
              })}
            </span>
            <Button onClick={() => open({ kind: "newProject" })}>
              <Plus size={17} />
              新建项目
            </Button>
          </>
        }
      />
      <div className="stats-grid">
        <StatCard
          label="进行中的项目"
          value={projects.length}
          icon={<FolderKanban size={20} />}
          foot={
            <>
              <Link to="/projects">
                查看项目 <ArrowUpRight size={13} />
              </Link>
            </>
          }
        />
        <StatCard
          label="我的待办任务"
          value={pending.length}
          icon={<CheckCheck size={20} />}
          tone="blue"
          foot={
            <>
              <span>
                {pending.filter((t) => t.due_date === today()).length}{" "}
                项今天到期
              </span>
              <Link to="/tasks">
                去处理 <ArrowUpRight size={13} />
              </Link>
            </>
          }
        />
        <StatCard
          label="等待我的验收"
          value={reviews.length}
          icon={<Clock3 size={20} />}
          tone="amber"
          foot={
            <>
              <span>待确认的任务验收</span>
              <span className="tiny-dot amber" />
            </>
          }
        />
        <StatCard
          label="需要关注"
          value={mine.filter(overdue).length}
          icon={<AlertCircle size={20} />}
          tone="red"
          foot={
            <>
              <span>
                {mine.filter((t) => t.blocked && isOpen(t)).length} 项受阻 ·{" "}
                {mine.filter(overdue).length} 项逾期
              </span>
              <span className="tiny-dot red" />
            </>
          }
        />
      </div>
      <div className="dashboard-grid">
        <div className="dashboard-main">
          <section>
            <PanelTitle
              title="项目概览"
              count={projects.length}
              action={
                <Link className="text-link" to="/projects">
                  全部项目 <ArrowRight size={14} />
                </Link>
              }
            />
            <div className="project-grid dashboard-projects">
              {projects.slice(0, 3).map((p) => (
                <ProjectCard key={p.id} project={p} />
              ))}
            </div>
            {!projects.length && (
              <Empty
                title="开始你的第一个项目"
                action={
                  <Button onClick={() => open({ kind: "newProject" })}>
                    新建项目
                  </Button>
                }
              />
            )}
          </section>
          <section className="panel task-panel">
            <PanelTitle
              title="我的任务"
              action={
                <Button
                  variant="ghost"
                  onClick={() => open({ kind: "newTask" })}
                >
                  <Plus size={14} />
                  新建任务
                </Button>
              }
            />
            <div className="tab-row compact">
              <button
                className={taskFilter === "todo" ? "active" : ""}
                onClick={() => setTaskFilter("todo")}
              >
                待处理 <span>{pending.length}</span>
              </button>
              <button
                className={taskFilter === "review" ? "active" : ""}
                onClick={() => setTaskFilter("review")}
              >
                待验收 <span>{reviews.length}</span>
              </button>
              <button
                className={taskFilter === "late" ? "active" : ""}
                onClick={() => setTaskFilter("late")}
              >
                已逾期 <span>{mine.filter(overdue).length}</span>
              </button>
            </div>
            <TaskTable tasks={tasks} showProject={false} />
            <Link className="panel-bottom-link" to="/tasks">
              查看全部任务 <ChevronRight size={14} />
            </Link>
          </section>
          <section className="panel">
            <PanelTitle
              title="项目动态"
              action={<span className="muted small">最近更新</span>}
            />
            <ActivityList limit={4} />
          </section>
        </div>
        <aside className="dashboard-aside">
          <Calendar />
        </aside>
      </div>
    </>
  );
}
function Calendar() {
  const { data } = useApp();
  const [offset, setOffset] = useState(0);
  const date = new Date();
  date.setDate(1);
  date.setMonth(date.getMonth() + offset);
  const year = date.getFullYear(),
    month = date.getMonth(),
    start = (date.getDay() + 6) % 7;
  const count = new Date(year, month + 1, 0).getDate();
  const [selected, setSelected] = useState(today());
  const cells = Array.from(
    { length: Math.ceil((start + count) / 7) * 7 },
    (_, i) => i - start + 1,
  );
  const events = data.tasks.filter(
    (t) => t.due_date && t.status !== "done" && t.status !== "cancelled",
  );
  return (
    <section className="panel calendar">
      <div className="calendar-header">
        <strong>
          {year} 年 {month + 1} 月
        </strong>
        <div>
          <button
            className="icon-btn"
            aria-label="上个月"
            onClick={() => setOffset(offset - 1)}
          >
            <ChevronLeft size={15} />
          </button>
          <button
            className="icon-btn"
            aria-label="下个月"
            onClick={() => setOffset(offset + 1)}
          >
            <ChevronRight size={15} />
          </button>
        </div>
      </div>
      <div className="calendar-grid">
        {"一二三四五六日".split("").map((d) => (
          <span className="weekday" key={d}>
            {d}
          </span>
        ))}
        {cells.map((n, i) => {
          const key = `${year}-${String(month + 1).padStart(2, "0")}-${String(n).padStart(2, "0")}`;
          return n > 0 && n <= count ? (
            <button
              key={i}
              className={
                (selected === key ? "selected " : "") +
                (key === today() ? "is-today " : "")
              }
              onClick={() => setSelected(key)}
            >
              {n}
              {events.some((t) => t.due_date === key) && <i />}
            </button>
          ) : (
            <span key={i} />
          );
        })}
      </div>
      <div className="calendar-footer">
        <span className="tiny-dot green" />
        {dateLabel(selected)} ·{" "}
        {events.filter((t) => t.due_date === selected).length} 个任务
      </div>
    </section>
  );
}
