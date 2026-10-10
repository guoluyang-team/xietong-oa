import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  AlertTriangle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Maximize2,
  Minimize2,
} from "lucide-react";
import {
  calendarDay,
  calendarMonths,
  dayDate,
  orderTimelineTasks,
  timelineRange,
  timelineTicks,
} from "../../../../shared/timeline";
import { useApp } from "../context";
import { overdue, today } from "../api";
import { taskStatuses, type Project, type Task } from "../types";
import { Avatar, Button, Progress } from "./ui";

type Scale = "fit" | "month" | "week";
const SHORT_DATE = (day: number) => dayDate(day).slice(5).replace("-", "/");

export default function TaskTimeline({
  project,
  tasks,
  filtered,
}: {
  project: Project;
  tasks: Task[];
  filtered: boolean;
}) {
  const { data, open } = useApp();
  const [scale, setScale] = useState<Scale>(() =>
    window.matchMedia("(max-width: 650px)").matches ? "month" : "fit",
  );
  const [expanded, setExpanded] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const expandButton = useRef<HTMLButtonElement>(null);
  const [viewportWidth, setViewportWidth] = useState(960);
  const [focusDay, setFocusDay] = useState<number | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const pendingAnchor = useRef<number | null>(null);
  const dateToday = today();
  const todayDay = calendarDay(dateToday)!;
  const allTasks = useMemo(
    () => data.tasks.filter((task) => task.project_id === project.id),
    [data.tasks, project.id],
  );
  const range = useMemo(
    () => timelineRange([project, ...allTasks], dateToday),
    [project.start_date, project.due_date, allTasks, dateToday],
  );
  const rows = useMemo(() => orderTimelineTasks(tasks), [tasks]);
  // The small-screen label stays fixed while only the date grid scrolls horizontally.
  const labelWidth = viewportWidth < 600 ? 152 : 244;
  const available = Math.max(160, viewportWidth - labelWidth);
  const effectiveRange =
    focusDay === null
      ? range
      : {
          start: Math.min(range.start, focusDay - 7),
          end: Math.max(range.end, focusDay + 7),
          days:
            Math.max(range.end, focusDay + 7) -
            Math.min(range.start, focusDay - 7) +
            1,
        };
  const dayWidth = Math.min(
    250000 / effectiveRange.days,
    scale === "fit"
      ? available / effectiveRange.days
      : scale === "month"
        ? 12
        : 32,
  );
  const gridWidth = effectiveRange.days * dayWidth;
  const months = useMemo(
    () => calendarMonths(effectiveRange.start, effectiveRange.end),
    [effectiveRange.start, effectiveRange.end],
  );
  const ticks = useMemo(
    () => timelineTicks(effectiveRange.start, effectiveRange.end, dayWidth),
    [effectiveRange.start, effectiveRange.end, dayWidth],
  );
  const position = (day: number) => (day - effectiveRange.start) * dayWidth;
  const dateSpanStyle = (start: number, end: number): CSSProperties => ({
    left: position(start),
    width: Math.max(2, (end - start + 1) * dayWidth),
  });
  const countedTasks = tasks.filter((t) => t.status !== "cancelled");
  const completed = countedTasks.filter((t) => t.status === "done").length;

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(() =>
      setViewportWidth(element.clientWidth),
    );
    observer.observe(element);
    setViewportWidth(element.clientWidth);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!expanded) return;
    const previous = document.activeElement as HTMLElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    expandButton.current?.focus();
    const keydown = (event: KeyboardEvent) => {
      const dialogs = document.querySelectorAll('[role="dialog"]');
      if (dialogs[dialogs.length - 1] !== panel.current) return;
      if (event.key === "Escape") {
        event.preventDefault();
        setExpanded(false);
      }
      if (event.key === "Tab") {
        const elements = Array.from(
          panel.current?.querySelectorAll<HTMLElement>(
            'button:not(:disabled),input:not(:disabled),select:not(:disabled),[tabindex="0"]',
          ) || [],
        ).filter((e) => e.offsetParent !== null);
        const first = elements[0],
          last = elements.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", keydown);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener("keydown", keydown);
      previous?.focus();
    };
  }, [expanded]);

  useLayoutEffect(() => {
    if (!scroller.current) return;
    if (scale === "fit") scroller.current.scrollLeft = 0;
    else if (pendingAnchor.current !== null)
      scroller.current.scrollLeft =
        position(pendingAnchor.current) - available / 2;
    pendingAnchor.current = null;
  }, [scale, dayWidth, effectiveRange.start, focusDay]);

  function changeScale(next: Scale) {
    if (next === scale) return;
    pendingAnchor.current =
      effectiveRange.start +
      ((scroller.current?.scrollLeft || 0) + available / 2) / dayWidth;
    if (next === "fit") setFocusDay(null);
    setScale(next);
  }
  function locateToday() {
    if (todayDay < range.start || todayDay > range.end) setFocusDay(todayDay);
    pendingAnchor.current = todayDay;
    if (scale === "fit") setScale("month");
    else if (
      scroller.current &&
      todayDay >= effectiveRange.start &&
      todayDay <= effectiveRange.end
    ) {
      scroller.current.scrollTo({
        left: position(todayDay) - available / 2,
        behavior: "smooth",
      });
      pendingAnchor.current = null;
    }
  }
  return (
    <section
      ref={panel}
      className={"task-timeline panel" + (expanded ? " expanded" : "")}
      role={expanded ? "dialog" : "region"}
      aria-modal={expanded || undefined}
      aria-label="任务排期看板"
    >
      <header className="timeline-toolbar">
        <div className="timeline-title">
          <CalendarDays size={18} />
          <h2 title={expanded ? project.name : undefined}>
            {expanded ? project.name + " · 任务排期" : "任务排期"}
          </h2>
          <span>{tasks.length} 项任务</span>
        </div>
        <div className="timeline-controls">
          <div className="timeline-scale" role="group" aria-label="时间刻度">
            {(
              [
                ["week", "周"],
                ["month", "月"],
                ["fit", "全部"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                aria-pressed={scale === value}
                onClick={() => changeScale(value)}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="timeline-control-divider" />
          <button
            className="icon-btn timeline-navigate"
            aria-label="向前查看时间"
            disabled={scale === "fit"}
            onClick={() =>
              scroller.current?.scrollBy({
                left: -available * 0.8,
                behavior: "smooth",
              })
            }
          >
            <ChevronLeft size={16} />
          </button>
          <Button variant="secondary" onClick={locateToday}>
            <Crosshair size={14} />
            今天
          </Button>
          <button
            className="icon-btn timeline-navigate"
            aria-label="向后查看时间"
            disabled={scale === "fit"}
            onClick={() =>
              scroller.current?.scrollBy({
                left: available * 0.8,
                behavior: "smooth",
              })
            }
          >
            <ChevronRight size={16} />
          </button>
          <button
            ref={expandButton}
            className="icon-btn timeline-expand"
            aria-label={expanded ? "退出展开看板" : "展开看板"}
            title={expanded ? "退出展开看板" : "展开看板"}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        </div>
      </header>
      <div className="timeline-summary">
        <span>
          {project.start_date.replaceAll("-", "/")} —{" "}
          {project.due_date.replaceAll("-", "/")}
        </span>
        <div>
          <Progress
            value={
              countedTasks.length ? (completed / countedTasks.length) * 100 : 0
            }
          />
          <span>
            已完成 {completed}/{countedTasks.length}
          </span>
        </div>
      </div>
      <div
        className="timeline-scroll"
        ref={scroller}
        role="region"
        aria-label="任务时间轴，可横向滚动"
        tabIndex={0}
        style={
          {
            "--timeline-label-width": `${labelWidth}px`,
            "--timeline-grid-width": `${gridWidth}px`,
          } as CSSProperties
        }
      >
        <div
          className="timeline-canvas"
          style={{ width: labelWidth + gridWidth }}
        >
          <div className="timeline-axis">
            <div className="timeline-axis-label">
              <span>任务名称</span>
              <span className="muted">{tasks.length}</span>
            </div>
            <div className="timeline-axis-grid">
              <div className="timeline-months">
                {months.map((m) => (
                  <div key={m.start} style={dateSpanStyle(m.start, m.end)}>
                    {m.label}
                  </div>
                ))}
              </div>
              <div className="timeline-ticks">
                {ticks.map((tick) => (
                  <div
                    className={tick.weekend ? "weekend" : ""}
                    key={tick.start}
                    style={dateSpanStyle(tick.start, tick.end)}
                  >
                    {tick.label}
                  </div>
                ))}
              </div>
              {todayDay >= effectiveRange.start &&
                todayDay <= effectiveRange.end && (
                  <span
                    className="timeline-today-label"
                    style={{ left: position(todayDay) + dayWidth / 2 }}
                  >
                    今天
                  </span>
                )}
            </div>
          </div>
          <div className="timeline-rows">
            {rows.map(({ task, interval }) => {
              const owner = data.users.find((u) => u.id === task.owner_id);
              const label = `${task.title}，${task.start_date} 至 ${task.due_date}，${taskStatuses[task.status]}，${owner?.name}${task.blocked ? "，受阻" : ""}`;
              const width = (interval.end - interval.start + 1) * dayWidth;
              return (
                <div className="timeline-task-row" key={task.id}>
                  <button
                    className="timeline-row-label"
                    aria-label={"查看任务：" + task.title}
                    title={label}
                    onClick={() => open({ kind: "task", id: task.id })}
                  >
                    <strong>{task.title}</strong>
                    <span className="timeline-row-meta">
                      <Avatar user={owner} size={18} />
                      <span>{owner?.name}</span>
                      <i className={"column-dot " + task.status} />
                      <span>{taskStatuses[task.status]}</span>
                      {!!task.blocked && (
                        <AlertTriangle size={12} aria-label="受阻" />
                      )}
                    </span>
                  </button>
                  <div className="timeline-row-grid">
                    <div className="timeline-grid-lines" aria-hidden="true">
                      {ticks.map((tick) => (
                        <span
                          key={tick.start}
                          className={tick.weekend ? "weekend" : ""}
                          style={dateSpanStyle(tick.start, tick.end)}
                        />
                      ))}
                    </div>
                    <button
                      className={`timeline-task ${task.status} ${width < 90 ? "compact" : ""} ${width < 38 ? "tiny" : ""}`}
                      style={dateSpanStyle(interval.start, interval.end)}
                      title={label}
                      aria-label={label}
                      onClick={() => open({ kind: "task", id: task.id })}
                    >
                      <span className="timeline-task-title">
                        {!!task.blocked && <AlertTriangle size={12} />}
                        <strong>{task.title}</strong>
                      </span>
                      <span className="timeline-task-dates">
                        {SHORT_DATE(interval.start)} —{" "}
                        {SHORT_DATE(interval.end)}
                        {overdue(task) && <em>逾期</em>}
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
            {!tasks.length && (
              <div className="timeline-empty">
                {filtered ? "暂无符合条件的任务" : "暂无任务"}
              </div>
            )}
            {todayDay >= effectiveRange.start &&
              todayDay <= effectiveRange.end && (
                <div
                  className="timeline-today-line"
                  aria-hidden="true"
                  style={{
                    left: labelWidth + position(todayDay) + dayWidth / 2,
                  }}
                />
              )}
          </div>
        </div>
      </div>
      <footer className="timeline-footer">
        <div className="timeline-legend">
          {Object.entries(taskStatuses)
            .filter(
              ([status]) =>
                status !== "cancelled" ||
                tasks.some((t) => t.status === "cancelled"),
            )
            .map(([status, label]) => (
              <span key={status}>
                <i className={"column-dot " + status} />
                {label}
              </span>
            ))}
        </div>
      </footer>
    </section>
  );
}
