import {
  ArrowLeft,
  ArrowUpRight,
  FolderOpen,
  LockKeyhole,
  Plus,
  Users,
} from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { RecordActions } from "../../../../packages/web/RecordActions";
import { Form } from "../../../../packages/web/ui";
import { dateLabel, isOpen, overdue } from "../api";
import {
  ActivityList,
  Avatar,
  AvatarGroup,
  Badge,
  Button,
  Empty,
  Field,
  PanelTitle,
  Progress,
  ProjectStatusBadge,
  TaskTable,
} from "../components/ui";
import { useApp } from "../context";
import { type Project } from "../types";
import Files from "./Files";
import ProjectChat from "./ProjectChat";
import Tasks from "./Tasks";
export default function ProjectDetail() {
  const { id } = useParams();
  const { data, open } = useApp();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") || "overview";
  const p = data.projects.find((p) => p.id === id);
  if (!p)
    return (
      <Empty
        title="项目不存在或没有访问权限"
        action={<Link to="/projects">返回项目中心</Link>}
      />
    );
  const readOnly = ["archived", "completed", "cancelled"].includes(p.status);
  const canManage = data.user.role !== "member" || p.owner_id === data.user.id;
  const tabs = [
    ["overview", "概览"],
    ["tasks", "任务看板"],
    ["files", "项目资料"],
    ["chat", "项目聊天"],
    ["settings", "项目设置"],
  ];
  return (
    <>
      <Link to="/projects" className="back-link">
        <ArrowLeft size={14} />
        返回项目中心
      </Link>
      <div className="project-detail-heading">
        <div
          className="project-heading-icon"
          style={{ background: p.color + "14", color: p.color }}
        >
          <FolderOpen size={28} />
        </div>
        <div className="project-heading-info">
          <div className="eyebrow">
            {p.code}
            <span>·</span>
            {p.category_name}
          </div>
          <h1>
            {p.name}
            <ProjectStatusBadge project={p} />
          </h1>
          <p>
            {p.organization || "内部协作项目"}
            <span>·</span>
            {dateLabel(p.start_date)} — {dateLabel(p.due_date)}
          </p>
        </div>
        <div className="project-heading-actions">
          <AvatarGroup
            ids={data.members
              .filter((m) => m.project_id === p.id)
              .map((m) => m.user_id)}
          />
          {canManage && !readOnly && (
            <Button
              variant="secondary"
              onClick={() => open({ kind: "members", projectId: p.id })}
            >
              <Users size={15} />
              成员
            </Button>
          )}
          {!readOnly && tab !== "tasks" && (
            <Button onClick={() => open({ kind: "newTask", projectId: p.id })}>
              <Plus size={16} />
              新建任务
            </Button>
          )}
        </div>
      </div>
      <RecordActions
        module="project"
        path={"/projects/" + p.id + "/export"}
        name={p.name}
      />
      {!data.users.some((u) => u.id === p.owner_id && u.active) &&
        !readOnly && (
          <div className="info-banner">
            项目负责人已无访问权限，请由项目管理员在项目设置中重新指定负责人。
          </div>
        )}
      {readOnly && (
        <div className="info-banner">
          <LockKeyhole size={17} />
          {p.status === "archived"
            ? "此项目已归档，资料与任务已锁定。"
            : "此项目已结束，当前为只读状态。"}
          {canManage && (
            <button
              onClick={() =>
                open({
                  kind: p.archived_at ? "projectArchive" : "projectStatus",
                  projectId: p.id,
                  archived: false,
                })
              }
            >
              {p.archived_at ? "取消归档" : "调整状态"}
            </button>
          )}
        </div>
      )}
      <div className="tab-row project-tabs">
        {tabs.map(([v, l]) => (
          <button
            className={v === tab ? "active" : ""}
            onClick={() => setParams({ tab: v })}
            key={v}
          >
            {l}
            {v === "tasks" && (
              <span>
                {
                  data.tasks.filter((t) => t.project_id === p.id && isOpen(t))
                    .length
                }
              </span>
            )}
          </button>
        ))}
      </div>
      <div className="project-tab-content">
        {tab === "overview" ? (
          <Overview p={p} />
        ) : tab === "tasks" ? (
          <Tasks key={p.id} projectId={p.id} />
        ) : tab === "files" ? (
          <Files projectId={p.id} />
        ) : tab === "chat" ? (
          <ProjectChat key={p.id} project={p} readOnly={readOnly} />
        ) : tab === "settings" ? (
          <ProjectSettings p={p} canManage={canManage} readOnly={readOnly} />
        ) : (
          <Empty title="页面不存在" />
        )}
      </div>
    </>
  );
}
function Overview({ p }: { p: Project }) {
  const { data } = useApp();
  const tasks = data.tasks.filter(
      (t) => t.project_id === p.id && t.status !== "cancelled",
    ),
    done = tasks.filter((t) => t.status === "done").length;
  return (
    <div className="project-overview-grid">
      <div>
        <section className="panel project-summary">
          <PanelTitle title="项目目标" />
          <p className="project-objective">
            {p.description || "尚未补充项目目标，可以在项目设置中填写。"}
          </p>
          <div className="project-summary-stats">
            <div>
              <strong>
                {tasks.length ? Math.round((done / tasks.length) * 100) : 0}
                <small>%</small>
              </strong>
              <span>任务完成率</span>
              <Progress
                value={tasks.length ? (done / tasks.length) * 100 : 0}
              />
            </div>
            <div>
              <strong>
                {done}
                <small> / {tasks.length}</small>
              </strong>
              <span>已完成任务</span>
            </div>
            <div>
              <strong
                className={tasks.filter(overdue).length ? "amber-text" : ""}
              >
                {tasks.filter(overdue).length}
              </strong>
              <span>逾期任务</span>
            </div>
          </div>
        </section>
        <section className="panel">
          <PanelTitle
            title="近期任务"
            action={
              <Link className="text-link" to="?tab=tasks">
                全部任务 <ArrowUpRight size={14} />
              </Link>
            }
          />
          <TaskTable
            tasks={tasks.filter(isOpen).slice(0, 5)}
            showProject={false}
          />
        </section>
        <section className="panel">
          <PanelTitle title="项目动态" />
          <ActivityList projectId={p.id} />
        </section>
      </div>
      <aside>
        <section className="panel">
          <PanelTitle
            title="项目成员"
            count={data.members.filter((m) => m.project_id === p.id).length}
          />
          <div className="members-list">
            {data.members
              .filter((m) => m.project_id === p.id)
              .map((m) => {
                const u = data.users.find((u) => u.id === m.user_id);
                return (
                  <div className="member-item" key={m.user_id}>
                    <Avatar user={u} size={35} />
                    <div>
                      <strong>{u?.name}</strong>
                      <span>{u?.title}</span>
                    </div>
                    {m.user_id === p.owner_id && (
                      <Badge tone="green">负责人</Badge>
                    )}
                  </div>
                );
              })}
          </div>
        </section>
      </aside>
    </div>
  );
}
function ProjectSettings({
  p,
  canManage,
  readOnly,
}: {
  p: Project;
  canManage: boolean;
  readOnly: boolean;
}) {
  const { data, mutate, open } = useApp();
  return (
    <div className="settings-columns">
      <section className="panel">
        <PanelTitle title="基本信息" />
        <div className="settings-form">
          {canManage && !readOnly ? (
            <Form
              submit="保存项目设置"
              onSubmit={async (f) => {
                await mutate(
                  `/projects/${p.id}`,
                  Object.fromEntries(f),
                  "PATCH",
                  "项目信息已更新",
                );
              }}
            >
              <Field label="项目名称" required>
                <input
                  name="name"
                  defaultValue={p.name}
                  required
                  maxLength={160}
                />
              </Field>
              <Field label="项目目标与工作范围">
                <textarea
                  name="description"
                  defaultValue={p.description}
                  rows={4}
                />
              </Field>
              <Field label="客户 / 主管单位">
                <input name="organization" defaultValue={p.organization} />
              </Field>
              <div className="form-grid">
                <Field label="开始日期" required>
                  <input
                    type="date"
                    name="start_date"
                    defaultValue={p.start_date}
                    required
                  />
                </Field>
                <Field label="计划结束日期" required>
                  <input
                    type="date"
                    name="due_date"
                    defaultValue={p.due_date}
                    required
                  />
                </Field>
              </div>
            </Form>
          ) : (
            <>
              <Field label="项目名称" optional={false}>
                <p className="oa-field-value">{p.name}</p>
              </Field>
              <Field label="项目目标与工作范围" optional={false}>
                <p className="oa-field-value">{p.description || "—"}</p>
              </Field>
              <Field label="客户 / 主管单位" optional={false}>
                <p className="oa-field-value">{p.organization || "—"}</p>
              </Field>
              <div className="form-grid">
                <Field label="开始日期" optional={false}>
                  <p className="oa-field-value">{p.start_date}</p>
                </Field>
                <Field label="计划结束日期" optional={false}>
                  <p className="oa-field-value">{p.due_date}</p>
                </Field>
              </div>
            </>
          )}
        </div>
      </section>
      <div>
        <section className="panel">
          <PanelTitle title="项目成员" />
          <div className="settings-card-body">
            <p>管理项目参与者、移交工作和负责人。</p>
            {canManage && !readOnly && (
              <Button
                variant="secondary"
                onClick={() => open({ kind: "members", projectId: p.id })}
              >
                <Users size={16} />
                管理成员
              </Button>
            )}
          </div>
        </section>
        <section className="panel">
          <PanelTitle title="项目状态" />
          <div className="settings-card-body">
            <ProjectStatusBadge project={p} />
            {canManage && (
              <div className="lifecycle-actions">
                {!p.archived_at && (
                  <Button
                    variant="secondary"
                    onClick={() =>
                      open({ kind: "projectStatus", projectId: p.id })
                    }
                  >
                    调整状态
                  </Button>
                )}
                {p.status_kind === "completed" && (
                  <Button
                    variant="secondary"
                    onClick={() =>
                      open({
                        kind: "projectArchive",
                        projectId: p.id,
                        archived: !p.archived_at,
                      })
                    }
                  >
                    {p.archived_at ? "取消归档" : "归档项目"}
                  </Button>
                )}
              </div>
            )}
          </div>
        </section>
        <section className="panel">
          <PanelTitle title="项目模板" />
          <div className="settings-card-body">
            <strong>
              {p.category_name} · V{p.template_version}
            </strong>
            {data.user.role === "admin" && (
              <p>
                <Link
                  className="text-link"
                  to={`/templates?category=${p.template_id}&version=${p.template_version_id}`}
                >
                  查看模板版本
                </Link>
              </p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
