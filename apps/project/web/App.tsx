import { useState, useEffect, useCallback } from "react";
import {
  BrowserRouter,
  Routes,
  Route,
  NavLink,
  Link,
  useLocation,
} from "react-router-dom";
import {
  LayoutDashboard,
  FolderKanban,
  CheckCheck,
  ChartNoAxesCombined,
  Search,
  LoaderCircle,
} from "lucide-react";
import { api } from "./api";
import type { Workspace } from "./types";
import { WorkspaceProvider, useApp } from "./context";
import { Empty } from "./components/ui";
import { ModuleFrame } from "../../../packages/web/ui";
import { AppShell } from "../../../packages/web/AppShell";
import { ModalHost } from "./components/Modals";
import Dashboard from "./pages/Dashboard";
import Projects from "./pages/Projects";
import Tasks from "./pages/Tasks";
import ProjectDetail from "./pages/ProjectDetail";
import Overview from "./pages/Overview";
import Templates from "./pages/Templates";

export default function App() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [error, setError] = useState<any>(null);
  const load = useCallback(async () => {
    try {
      setWorkspace(await api("/workspace"));
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, []);
  const logout = useCallback(() => {
    setWorkspace(null);
    void load();
  }, [load]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!workspace)
    return (
      <ModuleFrame
        module="project"
        state={{ data: null, error, refresh: load }}
      >
        <LoaderCircle />
      </ModuleFrame>
    );
  return (
    <WorkspaceProvider data={workspace} onLogout={logout}>
      <BrowserRouter basename="/project">
        <Shell />
      </BrowserRouter>
    </WorkspaceProvider>
  );
}
function Shell() {
  const { data, open, accessError, refresh } = useApp();
  const location = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        open({ kind: "search" });
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open]);
  if (accessError)
    return (
      <ModuleFrame
        module="project"
        state={{ data: null, error: accessError, refresh }}
      >
        <></>
      </ModuleFrame>
    );
  return (
    <>
      <AppShell
        module="project"
        user={data.user}
        contentClassName="project-content"
        tools={
          <button
            className="oa-icon"
            aria-label="搜索项目、任务、资料"
            onClick={() => open({ kind: "search" })}
          >
            <Search size={18} />
          </button>
        }
        navigation={
          <>
            <NavLink to="/" end>
              <LayoutDashboard size={16} />
              工作台
            </NavLink>
            <NavLink to="/projects">
              <FolderKanban size={16} />
              项目中心
            </NavLink>
            <NavLink to="/tasks">
              <CheckCheck size={16} />
              我的任务
            </NavLink>
            {data.user.role !== "member" && (
              <NavLink to="/overview">
                <ChartNoAxesCombined size={16} />
                项目概览
              </NavLink>
            )}
            {data.user.role === "admin" && (
              <NavLink to="/templates">
                <FolderKanban size={16} />
                模板中心
              </NavLink>
            )}
          </>
        }
      >
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/projects" element={<Projects />} />
          <Route path="/projects/:id" element={<ProjectDetail />} />
          <Route path="/tasks" element={<Tasks />} />
          <Route path="/overview" element={<Overview />} />
          <Route path="/templates" element={<Templates />} />
          <Route
            path="*"
            element={
              <Empty
                title="页面不存在"
                action={<Link to="/">返回工作台</Link>}
              />
            }
          />
        </Routes>
      </AppShell>
      <ModalHost />
    </>
  );
}
