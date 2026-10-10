import { AppShell, PageHeading } from "../../../packages/web/AppShell";
import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  ArrowUpRight,
  FolderKanban,
  ListTodo,
  Library,
  Bell,
  Wallet,
  Settings2,
  Users,
  ArrowLeft,
  LogOut,
  Plus,
  Search,
  ShieldCheck,
  ChevronRight,
} from "lucide-react";
import {
  api,
  mutate,
  href,
  native,
  configureServer,
  API_BASE,
  dateLabel,
  onSessionChange,
} from "../../../packages/web/api";
import {
  Button,
  Field,
  Form,
  Modal,
  Avatar,
  Badge,
  Empty,
} from "../../../packages/web/ui";
import {
  modules,
  moduleIds,
  type ModuleId,
} from "../../../packages/contracts/modules";
import { LocalNotifications } from "@capacitor/local-notifications";
import "../../../packages/web/styles.css";
const icons = {
  project: FolderKanban,
  library: Library,
  notices: Bell,
  finance: Wallet,
  "task-center": ListTodo,
};
export default function App() {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState<any>(null),
    [loading, setLoading] = useState(true),
    [toast, setToast] = useState("");
  const page =
    new URLSearchParams(
      native ? location.hash.split("?")[1] : location.search,
    ).get("page") || "home";
  const refreshSequence = useRef(0);
  const refresh = useCallback(async () => {
    const sequence = ++refreshSequence.current;
    try {
      const next = await api("platform", "/bootstrap");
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
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 4500);
    return () => clearTimeout(t);
  }, [toast]);
  async function logout() {
    try {
      await mutate("platform", "/auth/logout");
      if (native) {
        const p = await LocalNotifications.getPending();
        if (p.notifications.length) await LocalNotifications.cancel(p);
      }
      setData(null);
      location.href = href();
    } catch (e) {
      setToast((e as Error).message);
    }
  }
  if (loading) return <div className="oa-loading">正在加载系统…</div>;
  if (!data)
    return (
      <Login
        onLogin={refresh}
        connectionError={error?.status === 401 ? "" : error?.message}
      />
    );
  return (
    <AppShell user={data.user} platform={data} notice={toast}>
      {page === "users" && data.user.role === "admin" ? (
        <AdminUsers toast={setToast} />
      ) : page === "profile" ? (
        <Profile user={data.user} refresh={refresh} toast={setToast} />
      ) : (
        <Home key={data.user.id} data={data} />
      )}
    </AppShell>
  );
}
function Login({
  onLogin,
  connectionError,
}: {
  onLogin: () => Promise<void>;
  connectionError?: string;
}) {
  return (
    <div className="oa-login">
      <section className="oa-login-story">
        <a className="oa-brand" href={href()}>
          <img src="/icon.svg" alt="" />
          <strong>协同办公系统</strong>
        </a>
        <div>
          <div className="oa-eyebrow">CONNECTED WORKPLACE</div>
          <h1>
            汇聚工作，
            <br />
            协同每一步。
          </h1>
        </div>
        <p>项目 · 资料 · 公告 · 财务 · 任务</p>
      </section>
      <section className="oa-login-form">
        <div>
          <div className="oa-eyebrow">WELCOME BACK</div>
          <h1>登录工作平台</h1>
          <Form
            submit="登录"
            onSubmit={async (f) => {
              if (native) configureServer(String(f.get("server")));
              await mutate("platform", "/auth/login", {
                email: f.get("email"),
                password: f.get("password"),
              });
              await onLogin();
            }}
          >
            {native && (
              <Field label="系统服务器地址">
                <input
                  name="server"
                  defaultValue={API_BASE}
                  type="url"
                  placeholder="https://work.example.com"
                  required
                />
              </Field>
            )}
            <Field label="工作邮箱">
              <input
                name="email"
                type="email"
                autoComplete="username"
                placeholder="name@company.com"
                required
              />
            </Field>
            <Field label="密码">
              <input
                name="password"
                type="password"
                autoComplete="current-password"
                placeholder="请输入密码"
                required
              />
            </Field>
            {connectionError && (
              <div className="oa-error" role="alert">
                {connectionError}
              </div>
            )}
          </Form>
        </div>
      </section>
    </div>
  );
}
function Home({ data }: { data: any }) {
  const [notices, setNotices] = useState<any[]>([]),
    [noticeError, setNoticeError] = useState(""),
    [taskCounts, setTaskCounts] = useState<any>(null),
    [taskError, setTaskError] = useState(""),
    [financeCounts, setFinanceCounts] = useState<any>(null),
    [financeError, setFinanceError] = useState("");
  const hasNotices = data.modules.some((m: any) => m.id === "notices");
  useEffect(() => {
    if (hasNotices)
      void api("notices", "/bootstrap")
        .then((d) =>
          setNotices(
            d.notices.filter((n: any) => n.status === "published").slice(0, 4),
          ),
        )
        .catch(() => setNoticeError("通知公告暂时不可用"));
  }, [hasNotices]);
  const hasTaskCenter = data.modules.some((m: any) => m.id === "task-center");
  useEffect(() => {
    if (!hasTaskCenter) return;
    let active = true;
    const refresh = () =>
      void api("task-center", "/summary", { signal: AbortSignal.timeout(4000) })
        .then((result) => {
          if (active) {
            setTaskCounts(result);
            setTaskError("");
          }
        })
        .catch(() => {
          if (active) setTaskError("任务中心暂时不可用");
        });
    refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, 30000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [hasTaskCenter]);
  const financeRole = data.modules.find((m: any) => m.id === "finance")?.role;
  useEffect(() => {
    if (!financeRole) return;
    let active = true;
    const refresh = () =>
      void api("finance", "/summary", { signal: AbortSignal.timeout(4000) })
        .then((d) => {
          if (active) {
            setFinanceCounts(d);
            setFinanceError("");
          }
        })
        .catch(() => {
          if (active) setFinanceError("智慧财务暂时不可用");
        });
    refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, 30000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [financeRole]);
  const now = new Date(),
    date = now.toLocaleDateString("zh-CN", {
      month: "long",
      day: "numeric",
      weekday: "long",
    });
  return (
    <>
      <section className="oa-hero">
        <div className="oa-hero-art" />
        <div className="oa-eyebrow">办公首页</div>
        <h1>
          {data.user.name}，
          {now.getHours() < 12
            ? "上午好"
            : now.getHours() < 18
              ? "下午好"
              : "晚上好"}
        </h1>
        <p>{date}</p>
      </section>
      <div className="oa-page-heading">
        <div>
          <h2 style={{ margin: 0 }}>工作应用</h2>
        </div>
        <span className="oa-muted" style={{ fontSize: 12 }}>
          {data.modules.length} 个应用
        </span>
      </div>
      <div className="oa-cards">
        {data.modules.map((m: any) => {
          const Icon = icons[m.id as ModuleId];
          return (
            <a key={m.id} className="oa-module-card" href={href(m.id)}>
              <div
                className="oa-module-icon"
                style={{ background: m.color + "0f", color: m.color }}
              >
                <Icon size={25} strokeWidth={1.7} />
              </div>
              <h2>{m.name}</h2>
              <p>{m.description}</p>
              <footer>
                <span>进入应用</span>
                <ArrowUpRight size={17} style={{ color: m.color }} />
              </footer>
            </a>
          );
        })}
      </div>
      {hasTaskCenter && (
        <section className="oa-task-summary oa-panel">
          <div className="oa-inline">
            <ListTodo size={19} />
            <strong>我的日常任务</strong>
          </div>
          {taskError ? (
            <span className="oa-muted">{taskError}</span>
          ) : taskCounts ? (
            <div className="oa-actions">
              <a
                href={href("task-center", "?view=execution")}
                className="oa-text-link"
              >
                待执行 <Badge>{taskCounts.execution}</Badge>
              </a>
              <a
                href={href("task-center", "?view=review")}
                className="oa-text-link"
              >
                待验收 <Badge tone="amber">{taskCounts.review}</Badge>
              </a>
            </div>
          ) : (
            <span className="oa-muted">正在加载…</span>
          )}
        </section>
      )}
      {financeRole && (
        <section className="oa-task-summary oa-panel">
          <div className="oa-inline">
            <Wallet size={19} />
            <strong>我的报销待办</strong>
          </div>
          {financeError ? (
            <span className="oa-muted">{financeError}</span>
          ) : financeCounts ? (
            <div className="oa-actions">
              {financeRole === "member" && (
                <>
                  <a
                    className="oa-text-link"
                    href={href("finance", "?view=mine")}
                  >
                    待完善 <Badge>{financeCounts.mine}</Badge>
                  </a>
                  <a
                    className="oa-text-link"
                    href={href("finance", "?view=mine&status=posted")}
                  >
                    待确认到账{" "}
                    <Badge tone="amber">{financeCounts.confirmation}</Badge>
                  </a>
                </>
              )}
              {financeRole === "admin" && (
                <a
                  className="oa-text-link"
                  href={href("finance", "?view=review")}
                >
                  待审核 <Badge>{financeCounts.review}</Badge>
                </a>
              )}
              {financeRole === "accountant" && (
                <a
                  className="oa-text-link"
                  href={href("finance", "?view=posting")}
                >
                  待财务报销 <Badge>{financeCounts.posting}</Badge>
                </a>
              )}
            </div>
          ) : (
            <span className="oa-muted">正在加载…</span>
          )}
        </section>
      )}
      {!data.modules.length && (
        <div className="oa-panel">
          <Empty>尚未分配应用权限，请联系平台管理员</Empty>
        </div>
      )}
      <div className="oa-home-grid">
        {hasNotices && (
          <section className="oa-panel">
            <div className="oa-panel-heading">
              <h3>最新公告</h3>
              <a className="oa-text-link" href={href("notices")}>
                查看全部
                <ChevronRight size={14} />
              </a>
            </div>
            <div className="oa-panel-body">
              {noticeError ? (
                <p className="oa-muted">{noticeError}</p>
              ) : notices.length ? (
                notices.map((n) => (
                  <a
                    key={n.id}
                    className="oa-announcement-row"
                    href={href("notices", "?id=" + n.id)}
                  >
                    <strong>
                      {n.pinned ? <Badge tone="amber">置顶</Badge> : null}{" "}
                      {n.title}
                    </strong>
                    <small>
                      {dateLabel(n.published_at)} ·{" "}
                      {n.read_at ? "已读" : "未读"}
                    </small>
                  </a>
                ))
              ) : (
                <Empty>暂无公告</Empty>
              )}
            </div>
          </section>
        )}
        <section className="oa-panel">
          <div className="oa-panel-heading">
            <h3>我的账号</h3>
            <a
              className="oa-text-link"
              href={href("platform", "?page=profile")}
            >
              账号设置
              <ChevronRight size={14} />
            </a>
          </div>
          <div className="oa-panel-body">
            <div className="oa-home-profile">
              <Avatar name={data.user.name} color={data.user.color} />
              <div>
                <strong>{data.user.name}</strong>
                <div
                  className="oa-muted"
                  style={{ fontSize: 12, marginTop: 3 }}
                >
                  {data.user.title}
                </div>
              </div>
            </div>
            <div
              className="oa-detail-meta"
              style={{ gridTemplateColumns: "1fr", margin: 0 }}
            >
              <div>
                <small>工作邮箱</small>
                {data.user.email}
              </div>
            </div>
          </div>
        </section>
      </div>
    </>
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
        <div>
          <a className="oa-text-link" href={href()}>
            <ArrowLeft size={14} />
            办公首页
          </a>
          <h1 style={{ marginTop: 12 }}>账号设置</h1>
        </div>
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
                    title: f.get("title"),
                    notify_enabled: native
                      ? !!f.get("notify_enabled")
                      : !!user.notify_enabled,
                  },
                  "PATCH",
                );
                if (native) {
                  if (f.get("notify_enabled")) {
                    const permission =
                      await LocalNotifications.requestPermissions();
                    if (permission.display !== "granted")
                      toast("资料已保存，请在系统设置中允许通知");
                  } else {
                    const pending = await LocalNotifications.getPending();
                    if (pending.notifications.length)
                      await LocalNotifications.cancel(pending);
                  }
                }
                await refresh();
                toast("个人资料已更新");
              }}
            >
              <Field label="姓名">
                <input
                  name="name"
                  defaultValue={user.name}
                  maxLength={80}
                  required
                />
              </Field>
              <Field label="岗位">
                <input name="title" defaultValue={user.title} maxLength={100} />
              </Field>
              <Field label="工作邮箱">
                <input value={user.email} disabled />
              </Field>
              <>
                {native && (
                  <label className="oa-check">
                    <input
                      type="checkbox"
                      name="notify_enabled"
                      defaultChecked={!!user.notify_enabled}
                    />
                    手机任务到期提醒
                  </label>
                )}
              </>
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
function AdminUsers({ toast }: { toast: (s: string) => void }) {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState(""),
    [edit, setEdit] = useState<any>(undefined),
    [query, setQuery] = useState("");
  const refresh = () =>
    api("platform", "/admin/users")
      .then(setData)
      .catch((e) => setError(e.message));
  useEffect(() => {
    void refresh();
  }, []);
  return (
    <>
      <div className="oa-page-heading">
        <div>
          <a className="oa-text-link" href={href()}>
            <ArrowLeft size={14} />
            办公首页
          </a>
          <h1 style={{ marginTop: 12 }}>成员与权限</h1>
        </div>
        <Button onClick={() => setEdit(null)}>
          <Plus size={17} />
          添加成员
        </Button>
      </div>
      {error && <div className="oa-error">{error}</div>}
      <div className="oa-toolbar">
        <div className="oa-search">
          <Search size={16} />
          <input
            aria-label="搜索成员"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索姓名或邮箱"
          />
        </div>
      </div>
      <div className="oa-panel oa-table-wrap">
        <table className="oa-table">
          <thead>
            <tr>
              <th>成员</th>
              <th>岗位</th>
              <th>平台角色</th>
              <th>应用权限</th>
              <th>账号状态</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data?.users
              .filter((u: any) =>
                (u.name + u.email).toLowerCase().includes(query.toLowerCase()),
              )
              .map((u: any) => (
                <tr key={u.id}>
                  <td>
                    <div className="oa-inline">
                      <Avatar name={u.name} color={u.color} />
                      <div>
                        <strong>{u.name}</strong>
                        <span className="oa-sub">{u.email}</span>
                      </div>
                    </div>
                  </td>
                  <td>{u.title || "—"}</td>
                  <td>{u.role === "admin" ? "平台管理员" : "成员"}</td>
                  <td>
                    <div className="oa-actions">
                      {data.grants
                        .filter((g: any) => g.user_id === u.id)
                        .map((g: any) => (
                          <Badge key={g.module_id}>
                            {modules[g.module_id as ModuleId].name}
                          </Badge>
                        ))}
                    </div>
                  </td>
                  <td>
                    <Badge tone={u.active ? "green" : "neutral"}>
                      {u.active ? "已启用" : "已停用"}
                    </Badge>
                  </td>
                  <td>
                    <button className="oa-text-link" onClick={() => setEdit(u)}>
                      编辑权限
                    </button>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {edit !== undefined && (
        <UserEditor
          user={edit}
          data={data}
          close={() => setEdit(undefined)}
          save={async () => {
            await refresh();
            setEdit(undefined);
            toast("成员与权限已保存");
          }}
        />
      )}
    </>
  );
}
function UserEditor({
  user,
  data,
  close,
  save,
}: {
  user: any;
  data: any;
  close: () => void;
  save: () => Promise<void>;
}) {
  const [grants, setGrants] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      (data?.grants || [])
        .filter((g: any) => g.user_id === user?.id)
        .map((g: any) => [g.module_id, g.role]),
    ),
  );
  return (
    <Modal title={user ? "编辑成员" : "添加成员"} onClose={close}>
      <Form
        onCancel={close}
        onSubmit={async (f) => {
          await mutate(
            "platform",
            user ? "/admin/users/" + user.id : "/admin/users",
            {
              name: f.get("name"),
              title: f.get("title"),
              role: f.get("role"),
              active: !!f.get("active"),
              grants,
              ...(!user
                ? { email: f.get("email"), password: f.get("password") }
                : {}),
            },
            user ? "PATCH" : "POST",
          );
          await save();
        }}
      >
        <div className="oa-grid">
          <Field label="姓名">
            <input
              name="name"
              defaultValue={user?.name}
              required
              maxLength={80}
            />
          </Field>
          <Field label="岗位">
            <input name="title" defaultValue={user?.title} maxLength={100} />
          </Field>
          {!user && (
            <>
              <Field label="工作邮箱">
                <input name="email" type="email" required />
              </Field>
              <Field label="初始密码">
                <input
                  name="password"
                  type="password"
                  minLength={10}
                  maxLength={128}
                  required
                  autoComplete="new-password"
                />
              </Field>
            </>
          )}
          <Field label="平台角色">
            <select name="role" defaultValue={user?.role || "member"}>
              <option value="member">成员</option>
              <option value="admin">平台管理员</option>
            </select>
          </Field>
          <label className="oa-check">
            <input
              name="active"
              type="checkbox"
              defaultChecked={user ? !!user.active : true}
            />
            启用账号
          </label>
        </div>
        <h3 className="oa-section-title">应用权限</h3>
        {moduleIds.map((key) => (
          <div key={key} className="oa-file-line">
            <label className="oa-inline" style={{ flex: 1 }}>
              <input
                type="checkbox"
                checked={!!grants[key]}
                onChange={(e) =>
                  setGrants((old) => {
                    const n = { ...old };
                    if (e.target.checked) n[key] = "member";
                    else delete n[key];
                    return n;
                  })
                }
              />
              {modules[key].name}
            </label>
            {grants[key] && (
              <select
                style={{ width: 180 }}
                aria-label={modules[key].name + "角色"}
                value={grants[key]}
                onChange={(e) =>
                  setGrants({ ...grants, [key]: e.target.value })
                }
              >
                {Object.entries(modules[key].roles).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            )}
          </div>
        ))}
      </Form>
    </Modal>
  );
}
