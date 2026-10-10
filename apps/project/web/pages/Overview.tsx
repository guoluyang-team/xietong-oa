import { Link } from "react-router-dom";
import {
  FolderKanban,
  CheckCheck,
  AlertTriangle,
  ArrowUpRight,
} from "lucide-react";
import { useApp } from "../context";
import { dateLabel, isOpen, overdue, today } from "../api";
import {
  PageHeader,
  StatCard,
  PanelTitle,
  Progress,
  Avatar,
  ProjectStatusBadge,
  Empty,
} from "../components/ui";
export default function Overview() {
  const { data } = useApp();
  if (data.user.role === "member")
    return (
      <Empty
        title="项目概览仅向管理者开放"
        description="你可以在项目中心查看自己参与的项目。"
      />
    );
  const active = data.projects.filter((p) => p.status === "active");
  const delayed = active.filter((p) => p.due_date < today());
  return (
    <>
      <PageHeader eyebrow="PROJECT OVERVIEW" title="项目概览" />
      <div className="stats-grid">
        <StatCard
          label="在执行项目"
          value={active.length}
          icon={<FolderKanban size={20} />}
          foot={<span>{data.projects.length} 个项目累计</span>}
        />
        <StatCard
          label="已完成任务"
          value={data.tasks.filter((t) => t.status === "done").length}
          icon={<CheckCheck size={20} />}
          tone="blue"
          foot={<span>累计 {data.tasks.length} 项工作记录</span>}
        />
        <StatCard
          label="逾期项目"
          value={delayed.length}
          icon={<AlertTriangle size={20} />}
          tone="amber"
          foot={<span>在执行项目共 {active.length} 个</span>}
        />
      </div>
      <div className="overview-grid">
        <section className="panel">
          <PanelTitle title="项目运行概况" />
          <div className="project-summary-list">
            {data.projects.map((p) => {
              const tasks = data.tasks.filter(
                  (t) => t.project_id === p.id && t.status !== "cancelled",
                ),
                done = tasks.filter((t) => t.status === "done").length;
              return (
                <Link
                  to={"/projects/" + p.id}
                  className="project-summary-row"
                  key={p.id}
                >
                  <div>
                    <strong>{p.name}</strong>
                    <span>
                      {p.category_name} ·{" "}
                      {data.users.find((u) => u.id === p.owner_id)?.name}
                    </span>
                  </div>
                  <div className="project-summary-progress">
                    <Progress
                      value={tasks.length ? (done / tasks.length) * 100 : 0}
                      color={p.color}
                    />
                    <span>
                      {done}/{tasks.length} 任务
                    </span>
                  </div>
                  <ProjectStatusBadge project={p} />
                  <ArrowUpRight size={16} />
                </Link>
              );
            })}
          </div>
        </section>
        <section className="panel">
          <PanelTitle title="项目类别分布" />
          <div className="type-distribution">
            {data.templates.map((template) => {
              const k = template.id,
                v = template.name;
              const count = data.projects.filter(
                (p) => p.template_id === k,
              ).length;
              return (
                <div key={k}>
                  <div>
                    <span>
                      <i style={{ background: template.versions[0].color }} />
                      {v}
                    </span>
                    <strong>
                      {count}
                      <small> 个</small>
                    </strong>
                  </div>
                  <Progress
                    value={
                      data.projects.length
                        ? (count / data.projects.length) * 100
                        : 0
                    }
                    color={template.versions[0].color}
                  />
                </div>
              );
            })}
          </div>
        </section>
        <section className="panel">
          <PanelTitle
            title="成员任务分布"
            action={<span className="muted small">仅用于工作协调</span>}
          />
          <div className="workload-list">
            {data.users
              .filter((u) => u.active)
              .map((u) => {
                const tasks = data.tasks.filter(
                  (t) => t.owner_id === u.id && isOpen(t),
                );
                const late = tasks.filter(overdue).length;
                const max = Math.max(
                  1,
                  ...data.users.map(
                    (u) =>
                      data.tasks.filter((t) => t.owner_id === u.id && isOpen(t))
                        .length,
                  ),
                );
                return (
                  <div className="workload-row" key={u.id}>
                    <div className="person">
                      <Avatar user={u} />
                      <span>{u.name}</span>
                    </div>
                    <div>
                      <div className="workload-bar">
                        <span
                          style={{
                            width: (tasks.length / max) * 100 + "%",
                            background: u.color,
                          }}
                        />
                      </div>
                    </div>
                    <strong>{tasks.length} 项</strong>
                    <span className={late ? "overdue" : "muted"}>
                      {late ? `${late} 项逾期` : "按计划推进"}
                    </span>
                  </div>
                );
              })}
          </div>
        </section>
      </div>
    </>
  );
}
