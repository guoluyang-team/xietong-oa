import { ArrowUpRight, LayoutGrid, List, Plus, Search } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useRememberedView } from "../../../../packages/web/list-state";
import { dateLabel } from "../api";
import {
  Avatar,
  Button,
  Empty,
  PageHeader,
  ProjectCard,
  ProjectStatusBadge,
} from "../components/ui";
import { useApp } from "../context";
export default function Projects() {
  const { data, open } = useApp();
  const [query, setQuery] = useState(""),
    [type, setType] = useState("all"),
    [state, setState] = useState("active"),
    [view, setView] = useState("grid");
  useRememberedView(
    "project-projects",
    data.user.id,
    { query, type, state, view },
    (v) => {
      setQuery(v.query || "");
      setType(v.type || "all");
      setState(v.state || "active");
      setView(v.view || "grid");
    },
  );
  const projects = data.projects.filter(
    (p) =>
      (state === "all" ||
        (state === "active" &&
          !["archived", "completed", "cancelled"].includes(p.status)) ||
        p.status === state) &&
      (type === "all" || p.template_id === type) &&
      [p.name, p.code, p.organization].some((v) =>
        v.toLowerCase().includes(query.toLowerCase()),
      ),
  );
  return (
    <>
      <PageHeader
        title="项目中心"
        actions={
          <Button onClick={() => open({ kind: "newProject" })}>
            <Plus size={17} />
            新建项目
          </Button>
        }
      />
      <div className="toolbar">
        <div className="segmented">
          <button
            className={state === "active" ? "active" : ""}
            onClick={() => setState("active")}
          >
            进行中
          </button>
          <button
            className={state === "completed" ? "active" : ""}
            onClick={() => setState("completed")}
          >
            已完成
          </button>
          <button
            className={state === "archived" ? "active" : ""}
            onClick={() => setState("archived")}
          >
            已归档
          </button>
          <button
            className={state === "all" ? "active" : ""}
            onClick={() => setState("all")}
          >
            全部
          </button>
        </div>
        <div className="toolbar-right">
          <div className="search-input">
            <Search size={16} />
            <input
              aria-label="搜索项目"
              placeholder="搜索项目名称、编号…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <select
            aria-label="项目类别"
            value={type}
            onChange={(e) => setType(e.target.value)}
          >
            <option value="all">全部项目类别</option>
            {data.templates.map((t) => (
              <option value={t.id} key={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <div className="view-switch">
            <button
              aria-label="卡片视图"
              className={view === "grid" ? "active" : ""}
              onClick={() => setView("grid")}
            >
              <LayoutGrid size={17} />
            </button>
            <button
              aria-label="列表视图"
              className={view === "list" ? "active" : ""}
              onClick={() => setView("list")}
            >
              <List size={18} />
            </button>
          </div>
        </div>
      </div>
      <div className="list-caption">
        共 {projects.length} 个项目<span>集中目标 · 连接团队 · 推进任务</span>
      </div>
      {!projects.length ? (
        <div className="panel">
          <Empty
            title="还没有符合条件的项目"
            description="调整筛选，或者从一个新项目开始。"
            action={
              <Button onClick={() => open({ kind: "newProject" })}>
                <Plus size={16} />
                新建项目
              </Button>
            }
          />
        </div>
      ) : view === "grid" ? (
        <div className="project-grid">
          {projects.map((p) => (
            <ProjectCard key={p.id} project={p} />
          ))}
        </div>
      ) : (
        <div className="panel table-scroll">
          <table>
            <thead>
              <tr>
                <th>项目名称</th>
                <th>类别</th>
                <th>负责人</th>
                <th>计划截止</th>
                <th>状态</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {projects.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Link className="strong-link" to={"/projects/" + p.id}>
                      {p.name}
                    </Link>
                    <small className="table-sub">{p.code}</small>
                  </td>
                  <td>{p.category_name}</td>
                  <td>
                    <div className="person">
                      <Avatar
                        user={data.users.find((u) => u.id === p.owner_id)}
                      />
                      {data.users.find((u) => u.id === p.owner_id)?.name}
                    </div>
                  </td>
                  <td>{dateLabel(p.due_date)}</td>
                  <td>
                    <ProjectStatusBadge project={p} />
                  </td>
                  <td>
                    <Link aria-label={"打开" + p.name} to={"/projects/" + p.id}>
                      <ArrowUpRight size={17} />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
