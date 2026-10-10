import {
  Button as SharedButton,
  Badge as SharedBadge,
  Modal as SharedModal,
  Field as SharedField,
  Avatar as SharedAvatar,
} from "../../../../packages/web/ui";
import { PageHeading } from "../../../../packages/web/AppShell";
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
  type ButtonHTMLAttributes,
} from "react";
import {
  X,
  LoaderCircle,
  FolderOpen,
  ChevronRight,
  Check,
  Circle,
  Clock3,
  MoreHorizontal,
  MessageSquare,
  Paperclip,
  Flag,
  ArrowUpRight,
} from "lucide-react";
import { Link } from "react-router-dom";
import { useApp } from "../context";
import { dateLabel, overdue, relativeTime, isOpen } from "../api";
import {
  priorities,
  taskStatuses,
  type User,
  type Task,
  type Project,
} from "../types";
export function Button({
  children,
  variant = "primary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
}) {
  return (
    <SharedButton
      secondary={variant === "secondary" || variant === "ghost"}
      danger={variant === "danger"}
      className={className}
      {...props}
    >
      {children}
    </SharedButton>
  );
}
export function Avatar({ user, size = 30 }: { user?: User; size?: number }) {
  return (
    <SharedAvatar
      name={user?.name || "—"}
      color={user?.color || "#778188"}
      size={size}
    />
  );
}

export function AvatarGroup({ ids }: { ids: string[] }) {
  const { data } = useApp();
  return (
    <div className="avatar-group">
      {ids.slice(0, 4).map((id) => (
        <Avatar key={id} user={data.users.find((u) => u.id === id)} size={26} />
      ))}
      {ids.length > 4 && (
        <span className="oa-avatar extra">+{ids.length - 4}</span>
      )}
    </div>
  );
}
export function Badge({
  children,
  tone = "gray",
}: {
  children: ReactNode;
  tone?: string;
}) {
  return (
    <SharedBadge tone={tone === "gray" ? "neutral" : tone}>
      {children}
    </SharedBadge>
  );
}
export const statusTone = (status: string) =>
  ({
    doing: "blue",
    review: "amber",
    done: "green",
    cancelled: "gray",
    todo: "gray",
  })[status] || "gray";
export function StatusBadge({ status }: { status: string }) {
  return (
    <Badge tone={statusTone(status)}>
      <i />
      {taskStatuses[status] || status}
    </Badge>
  );
}
export function ProjectStatusBadge({ project: p }: { project: Project }) {
  return (
    <span
      className="oa-badge"
      style={{ color: p.status_color, background: p.status_color + "14" }}
    >
      <i style={{ background: p.status_color }} />
      {p.status_name}
      {p.archived_at ? " · 已归档" : ""}
    </span>
  );
}
export function Empty({
  title = "暂无内容",
  description = "新的工作会显示在这里。",
  action,
}: {
  title?: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <FolderOpen size={30} />
      </div>
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <PageHeading title={title} description={description} actions={actions} />
  );
}

export function PanelTitle({
  title,
  count,
  action,
}: {
  title: string;
  count?: number;
  action?: ReactNode;
}) {
  return (
    <div className="panel-title">
      <h2>
        {title}
        {count !== undefined && <span className="count">{count}</span>}
      </h2>
      {action}
    </div>
  );
}
export function Progress({ value, color }: { value: number; color?: string }) {
  return (
    <div className="progress">
      <span
        style={{
          width: Math.min(100, Math.max(0, value)) + "%",
          background: color,
        }}
      />
    </div>
  );
}
export function ProjectCard({ project: p }: { project: Project }) {
  const { data } = useApp();
  const tasks = data.tasks.filter(
    (t) => t.project_id === p.id && t.status !== "cancelled",
  );
  const done = tasks.filter((t) => t.status === "done").length;
  const progress = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
  return (
    <Link className="project-card" to={"/projects/" + p.id}>
      <div className="project-card-top">
        <span
          className="project-icon"
          style={{ background: p.color + "13", color: p.color }}
        >
          <FolderOpen size={22} />
        </span>
        <ProjectStatusBadge project={p} />
        <ArrowUpRight className="card-arrow" size={17} />
      </div>
      <div className="project-type">
        {p.category_name}
        <span>·</span>
        {p.code}
      </div>
      <h3>{p.name}</h3>
      <p className="project-description">{p.description}</p>
      <div className="progress-label">
        <span>任务完成情况</span>
        <strong>
          {progress}
          <small>%</small>
        </strong>
      </div>
      <Progress value={progress} color={p.color} />
      <div className="project-card-footer">
        <AvatarGroup
          ids={data.members
            .filter((m) => m.project_id === p.id)
            .map((m) => m.user_id)}
        />
        <span>
          <Clock3 size={13} />
          {dateLabel(p.due_date)} 截止
        </span>
      </div>
    </Link>
  );
}
export function TaskTable({
  tasks,
  showProject = true,
}: {
  tasks: Task[];
  showProject?: boolean;
}) {
  const { data, open } = useApp();
  return tasks.length ? (
    <div className="table-scroll">
      <table className="task-table">
        <thead>
          <tr>
            <th>任务名称</th>
            {showProject && <th className="hide-tablet">所属项目</th>}
            <th>负责人</th>
            <th>截止日期</th>
            <th>状态</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {tasks.map((t) => (
            <tr
              key={t.id}
              onClick={() => open({ kind: "task", id: t.id })}
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter") open({ kind: "task", id: t.id });
              }}
            >
              <td>
                <div className="task-title-cell">
                  <span
                    className={
                      "task-check " + (t.status === "done" ? "checked" : "")
                    }
                  >
                    {t.status === "done" ? <Check size={12} /> : null}
                  </span>
                  <span>
                    {t.title}
                    {!!t.blocked && (
                      <span className="blocked-dot" title="任务受阻" />
                    )}
                  </span>
                  {["high", "urgent"].includes(t.priority) && (
                    <Flag size={13} className={"priority-" + t.priority} />
                  )}
                </div>
              </td>
              {showProject && (
                <td className="muted hide-tablet project-cell">
                  {data.projects.find((p) => p.id === t.project_id)?.name}
                </td>
              )}
              <td>
                <div className="person">
                  <Avatar
                    user={data.users.find((u) => u.id === t.owner_id)}
                    size={25}
                  />
                  <span>
                    {data.users.find((u) => u.id === t.owner_id)?.name}
                  </span>
                </div>
              </td>
              <td className={overdue(t) ? "overdue" : "muted"}>
                {dateLabel(t.due_date)}
                {overdue(t) && <small className="overdue-note">已逾期</small>}
              </td>
              <td>
                <StatusBadge status={t.status} />
              </td>
              <td>
                <ChevronRight size={15} className="muted" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <Empty
      title="暂无符合条件的任务"
      description="可以创建新任务，或调整筛选条件。"
    />
  );
}
export function ActivityList({
  projectId,
  limit = 6,
}: {
  projectId?: string;
  limit?: number;
}) {
  const { data, open } = useApp();
  const list = data.activities
    .filter((a) => !projectId || a.project_id === projectId)
    .slice(0, limit);
  return (
    <div className="activity-list">
      {list.length ? (
        list.map((a) => (
          <div className="activity-item" key={a.id}>
            <Avatar
              user={data.users.find((u) => u.id === a.actor_id)}
              size={29}
            />
            <div>
              <p>
                <strong>
                  {data.users.find((u) => u.id === a.actor_id)?.name}
                </strong>{" "}
                {a.action}
              </p>
              <button
                className="activity-detail text-button"
                onClick={() =>
                  a.entity_type === "task"
                    ? open({ kind: "task", id: a.entity_id })
                    : a.entity_type === "file"
                      ? open({ kind: "file", id: a.entity_id })
                      : open({ kind: "activity", id: a.id })
                }
              >
                {a.detail}
              </button>
              <span>{relativeTime(a.created_at)}</span>
            </div>
          </div>
        ))
      ) : (
        <Empty title="暂无项目动态" description="项目操作会记录在这里。" />
      )}
    </div>
  );
}
export function Modal({
  title,
  subtitle,
  children,
  onClose,
  wide = false,
  closeOnBackdrop = true,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  closeOnBackdrop?: boolean;
}) {
  const { modalDepth } = useApp();
  return (
    <SharedModal
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      wide={wide}
      closeOnBackdrop={closeOnBackdrop}
      bodyClassName="project-dialog"
      closeLabel={modalDepth > 1 ? "返回上一层" : "关闭弹窗"}
    >
      {children}
    </SharedModal>
  );
}

export function FormModal({
  title,
  subtitle,
  children,
  onSubmit,
  onClose,
  submitLabel = "保存",
  wide = false,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  onSubmit: (form: FormData) => Promise<void>;
  onClose: () => void;
  submitLabel?: string;
  wide?: boolean;
}) {
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <Modal
      title={title}
      subtitle={subtitle}
      onClose={() => {
        if (!busy) onClose();
      }}
      wide={wide}
      closeOnBackdrop={false}
    >
      <form
        onSubmit={async (e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          if (submitting.current) return;
          submitting.current = true;
          setBusy(true);
          setError("");
          try {
            await onSubmit(new FormData(e.currentTarget));
          } catch (e) {
            setError((e as Error).message);
          } finally {
            submitting.current = false;
            setBusy(false);
          }
        }}
      >
        <div className="modal-body">
          {children}
          {error && (
            <div className="form-error" role="alert">
              {error}
            </div>
          )}
        </div>
        <div className="modal-footer">
          <Button
            variant="secondary"
            type="button"
            disabled={busy}
            onClick={onClose}
          >
            取消
          </Button>
          <Button disabled={busy} type="submit">
            {busy && <LoaderCircle className="spin" size={16} />}{" "}
            {busy ? "处理中…" : submitLabel}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
export function Field({
  label,
  children,
  hint,
  required = false,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
  required?: boolean;
}) {
  return (
    <SharedField label={label + (required ? " *" : "")}>
      {children}
      {hint && <small>{hint}</small>}
    </SharedField>
  );
}

export function MemberSelect({
  projectId,
  name,
  defaultValue,
  optional = false,
  label = "负责人",
  value,
  onChange,
  exclude,
}: {
  projectId?: string;
  name: string;
  defaultValue?: string | null;
  optional?: boolean;
  label?: string;
  value?: string;
  onChange?: (value: string) => void;
  exclude?: string;
}) {
  const { data } = useApp();
  const users = data.users.filter(
    (u) =>
      u.active &&
      u.id !== exclude &&
      (!projectId ||
        data.members.some(
          (m) => m.project_id === projectId && m.user_id === u.id,
        )),
  );
  return (
    <Field label={label} required={!optional}>
      <select
        name={name}
        value={value}
        onChange={onChange ? (e) => onChange(e.target.value) : undefined}
        defaultValue={value === undefined ? defaultValue || "" : undefined}
        required={!optional}
      >
        <option value="">{optional ? "暂不指定" : `请选择${label}`}</option>
        {users.map((u) => (
          <option key={u.id} value={u.id}>
            {u.name} · {u.title || u.email}
          </option>
        ))}
      </select>
    </Field>
  );
}
export function StatCard({
  label,
  value,
  icon,
  foot,
  tone = "green",
}: {
  label: string;
  value: number | string;
  icon: ReactNode;
  foot: ReactNode;
  tone?: string;
}) {
  return (
    <div className="stat-card">
      <div className="stat-card-top">
        <span>{label}</span>
        <div className={"stat-icon " + tone}>{icon}</div>
      </div>
      <strong>{value}</strong>
      <div className="stat-foot">{foot}</div>
    </div>
  );
}
