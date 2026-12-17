import { useCallback, useEffect, useRef, useState } from "react";
import {
  currentTeamId,
  mutate,
  onSessionChange,
  platformBootstrap,
} from "../../../packages/web/api";
import { AppShell } from "../../../packages/web/AppShell";
import "../../../packages/web/styles.css";
import { Empty, Field, Form } from "../../../packages/web/ui";
import { Login, ResetPassword } from "./AccountAccess";
import { OperationsHome, OperationsPage } from "./Operations";
import { IncomingInvitations, Invitation, MyTeams, VerifyEmail } from "./Teams";
import { AppHost } from "./AppHost";
import { ExtensionHost } from "./ExtensionHost";
import { Home } from "./Home";
import { layoutApplications } from "../../../packages/contracts/application-layout";
export default function App() {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState<any>(null),
    [loading, setLoading] = useState(true),
    [toast, setToast] = useState("");
  const page = new URLSearchParams(location.search).get("page") || "home";
  const refreshSequence = useRef(0);
  const refresh = useCallback(async () => {
    const sequence = ++refreshSequence.current;
    try {
      const next = await platformBootstrap();
      if (sequence !== refreshSequence.current) return;
      setData(next);
      setError(null);
    } catch (e) {
      if (sequence !== refreshSequence.current) return;
      setError(e);
      if ([401, 403].includes((e as any).status)) setData(null);
    } finally {
      if (sequence === refreshSequence.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
    const focus = () => void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 30000);
    window.addEventListener("focus", focus);
    const stopWatchingSession = onSessionChange(focus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", focus);
      stopWatchingSession();
    };
  }, [refresh]);
  useEffect(() => {
    const entry = data?.product_entries?.find(
      (e: any) => location.pathname === e.path,
    );
    document.title = entry
      ? entry.name + " · 协同办公系统"
      : data?.user?.account_type === "operator"
        ? "运维工作台 · 协同办公系统"
        : "协同办公系统";
  }, [data]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 4500);
    return () => clearTimeout(t);
  }, [toast]);
  if (location.pathname === "/verify-email") return <VerifyEmail />;
  if (location.pathname === "/reset-password") return <ResetPassword />;
  if (loading) return <div className="oa-loading">正在加载系统…</div>;
  if (!data && error?.status === 403 && currentTeamId)
    return (
      <div className="oa-main">
        <section className="oa-panel oa-panel-body">
          <h1>无法访问此团队</h1>
          <p>{error.message}</p>
          <a className="oa-button" href="/">
            返回首页
          </a>
        </section>
      </div>
    );
  if (!data)
    return (
      <Login
        onLogin={refresh}
        connectionError={error?.status === 401 ? "" : error?.message}
      />
    );
  const operator = data.user.account_type === "operator";
  const hostedApp = location.pathname.match(
    /^\/t\/[a-f0-9-]{36}\/apps\/([a-z0-9.-]+)\//,
  )?.[1];
  const extensionPath = location.pathname.startsWith("/extensions/");
  const operationPath =
    location.pathname.startsWith("/operations/") || extensionPath;
  const operationEntry = data.product_entries?.find(
    (entry: any) =>
      entry.scope === "system" &&
      (location.pathname === entry.path ||
        (extensionPath &&
          location.pathname.startsWith(
            entry.path.endsWith("/") ? entry.path : entry.path + "/",
          ))),
  );
  return (
    <AppShell
      module={hostedApp}
      pageIdentity={
        !currentTeamId
          ? {
              title: operationPath
                ? operationEntry?.name || "访问受限"
                : page === "invitations"
                  ? "收到的邀请"
                  : page === "profile"
                    ? "账号设置"
                    : operator
                      ? "运维工作台"
                      : "我的团队",
              role: operator ? "系统运维" : "个人账号",
            }
          : undefined
      }
      user={data.user}
      platform={data}
      notice={toast}
      contentClassName={
        hostedApp ? "oa-host-main" : page === "home" ? "oa-home" : ""
      }
    >
      {hostedApp ? (
        <AppHost appId={hostedApp} />
      ) : operationPath ? (
        operator && operationEntry ? (
          extensionPath ? (
            <ExtensionHost entry={operationEntry} />
          ) : (
            <OperationsPage entry={operationEntry} />
          )
        ) : (
          <div className="oa-panel oa-panel-body">
            <Empty>没有访问此页面的权限</Empty>
            <a className="oa-button" href="/">
              返回首页
            </a>
          </div>
        )
      ) : page === "profile" ? (
        <Profile user={data.user} refresh={refresh} toast={setToast} />
      ) : operator ? (
        <OperationsHome entries={data.product_entries} />
      ) : location.pathname === "/invite" || page === "invitation" ? (
        <Invitation />
      ) : page === "invitations" ? (
        <IncomingInvitations />
      ) : currentTeamId ? (
        <Home
          key={data.user.id}
          data={data}
          refresh={refresh}
          toast={setToast}
          onLayoutSaved={(layout) => {
            ++refreshSequence.current;
            setData((current: any) => ({
              ...current,
              modules: layoutApplications(current.modules, layout.groups),
              home_layout: layout,
            }));
          }}
        />
      ) : (
        <MyTeams data={data} toast={setToast} />
      )}
    </AppShell>
  );
}
function Profile({
  user,
  refresh,
  toast,
}: {
  user: any;
  refresh: () => Promise<void>;
  toast: (s: string) => void;
}) {
  return (
    <>
      <div className="oa-page-heading">
        <h1>账号设置</h1>
      </div>
      <div className="oa-home-grid" style={{ marginTop: 0 }}>
        <section className="oa-panel">
          <div className="oa-panel-heading">
            <h3>个人资料</h3>
          </div>
          <div className="oa-panel-body">
            <Form
              onSubmit={async (f) => {
                await mutate(
                  "platform",
                  "/auth/profile",
                  {
                    name: f.get("name"),
                  },
                  "PATCH",
                );
                await refresh();
                toast("个人资料已更新");
              }}
            >
              <Field label="姓名" required>
                <input
                  name="name"
                  defaultValue={user.name}
                  maxLength={80}
                  required
                />
              </Field>

              <Field label="工作邮箱">
                <span className="oa-field-value">{user.email}</span>
              </Field>
            </Form>
          </div>
        </section>
        <section className="oa-panel">
          <div className="oa-panel-heading">
            <h3>修改密码</h3>
          </div>
          <div className="oa-panel-body">
            <Form
              onSubmit={async (f) => {
                if (f.get("password") !== f.get("confirm"))
                  throw new Error("两次输入的新密码不一致");
                await mutate("platform", "/auth/password", {
                  current: f.get("current"),
                  password: f.get("password"),
                });
                toast("密码已修改，其他设备需重新登录");
              }}
            >
              <Field label="当前密码">
                <input
                  name="current"
                  type="password"
                  autoComplete="current-password"
                  required
                />
              </Field>
              <Field label="新密码">
                <input
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  minLength={10}
                  maxLength={128}
                  required
                  placeholder="至少 10 位"
                />
              </Field>
              <Field label="确认新密码">
                <input
                  name="confirm"
                  type="password"
                  autoComplete="new-password"
                  minLength={10}
                  required
                />
              </Field>
            </Form>
          </div>
        </section>
      </div>
    </>
  );
}
