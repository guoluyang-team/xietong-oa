import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Grid2X2,
  ChevronDown,
  Check,
  Users,
  LogOut,
  FolderKanban,
  Library,
  Bell,
  Wallet,
  ListTodo,
} from "lucide-react";
import { api, href, mutate, native, onSessionChange } from "./api";
import { modules, type ModuleId } from "../contracts/modules";
import { LocalNotifications } from "@capacitor/local-notifications";

const icons = {
  project: FolderKanban,
  library: Library,
  notices: Bell,
  finance: Wallet,
  "task-center": ListTodo,
};

/** Every application owns its content; the platform owns the navigation and identity. */
export function AppShell({
  module,
  user,
  platform,
  children,
  navigation,
  tools,
  notice,
  contentClassName = "",
}: {
  module?: ModuleId;
  user?: any;
  platform?: any;
  children: ReactNode;
  navigation?: ReactNode;
  tools?: ReactNode;
  notice?: ReactNode;
  contentClassName?: string;
}) {
  const [directory, setDirectory] = useState<any>(platform || null);
  const [menu, setMenu] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const switcher = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (platform) {
      setDirectory(platform);
      return;
    }
    let alive = true;
    let sequence = 0;
    const refresh = () => {
      const current = ++sequence;
      void api("platform", "/bootstrap")
        .then((d) => {
          if (alive && current === sequence) {
            setDirectory(d);
            setError("");
          }
        })
        .catch((e) => {
          if (alive && current === sequence) {
            setDirectory(null);
            setError(
              e.status === 401
                ? "登录已失效，请返回首页登录"
                : "应用列表暂时无法加载",
            );
          }
        });
    };
    refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, 30000);
    window.addEventListener("focus", refresh);
    const stopWatchingSession = onSessionChange(refresh);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      stopWatchingSession();
    };
  }, [platform]);
  useEffect(() => {
    if (!menu) return;
    const outside = (e: PointerEvent) => {
      if (!switcher.current?.contains(e.target as Node)) setMenu(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenu(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [menu]);
  const person = directory?.user || user;
  const role = module
    ? (modules[module].roles as Record<string, string>)[
        directory?.modules.find((m: any) => m.id === module)?.role || user?.role
      ]
    : person?.role === "admin"
      ? "平台管理员"
      : "成员";
  return (
    <div className="oa-app">
      <a className="oa-skip-link" href="#main-content">
        跳至页面内容
      </a>
      <header className="oa-masthead">
        <a href={href()} className="oa-brand">
          <img src="/icon.svg" alt="" />
          <strong>协同办公系统</strong>
        </a>
        <span className="oa-divider" />
        <div className="oa-app-switcher" ref={switcher}>
          <button
            ref={trigger}
            className="oa-switch-trigger"
            aria-label="切换应用"
            aria-expanded={menu}
            aria-controls="application-menu"
            onClick={() => setMenu(!menu)}
          >
            <Grid2X2 size={17} />
            <span>{module ? modules[module].name : "办公首页"}</span>
            <ChevronDown size={14} />
          </button>
          {menu && (
            <nav
              id="application-menu"
              className="oa-app-menu"
              aria-label="工作应用"
            >
              <a href={href()} aria-current={!module ? "page" : undefined}>
                <Grid2X2 size={18} />
                <span>办公首页</span>
                {!module && <Check size={15} />}
              </a>
              {directory?.modules.map((m: any) => {
                const Icon = icons[m.id as ModuleId];
                return (
                  <a
                    key={m.id}
                    href={href(m.id)}
                    aria-current={module === m.id ? "page" : undefined}
                  >
                    <Icon size={18} style={{ color: m.color }} />
                    <span>{m.name}</span>
                    {module === m.id && <Check size={15} />}
                  </a>
                );
              })}
              {directory?.user.role === "admin" && (
                <a
                  className="oa-menu-admin"
                  href={href("platform", "?page=users")}
                >
                  <Users size={18} />
                  <span>成员与权限</span>
                </a>
              )}
              {error && <p role="status">{error}</p>}
            </nav>
          )}
        </div>
        <div className="oa-header-end">
          {tools && <div className="oa-shell-tools">{tools}</div>}
          {(directory
            ? directory.user.role === "admin"
            : user?.platform_role === "admin") && (
            <a
              className="oa-return oa-admin-link"
              href={href("platform", "?page=users")}
            >
              <Users size={17} />
              <span>成员与权限</span>
            </a>
          )}
          {person && (
            <a
              className="oa-person"
              href={href("platform", "?page=profile")}
              aria-label={person.name + "，账号设置"}
            >
              <span
                className="oa-avatar"
                style={{ background: person.color + "16", color: person.color }}
              >
                {person.name.slice(-2)}
              </span>
              <span className="oa-person-info">
                <strong>{person.name}</strong>
                <small>{role}</small>
              </span>
            </a>
          )}
          {person && (
            <button
              className="oa-icon"
              aria-label="退出登录"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await mutate("platform", "/auth/logout");
                  if (native) {
                    const pending = await LocalNotifications.getPending();
                    await LocalNotifications.cancel(pending).catch(() => {});
                  }
                  location.href = href();
                } catch (e) {
                  setError((e as Error).message);
                  setMenu(true);
                  setBusy(false);
                }
              }}
            >
              <LogOut size={17} />
            </button>
          )}
        </div>
      </header>
      {navigation && (
        <div className="oa-subnav">
          <nav aria-label={module ? modules[module].name + "导航" : "平台导航"}>
            {navigation}
          </nav>
        </div>
      )}
      <main id="main-content" className={"oa-main " + contentClassName}>
        {children}
      </main>
      {notice && (
        <div className="oa-toast" role="status">
          {notice}
        </div>
      )}
    </div>
  );
}

export function PageHeading({
  title,
  description,
  actions,
  breadcrumb,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  breadcrumb?: ReactNode;
}) {
  return (
    <div className="oa-page-heading">
      <div>
        {breadcrumb && <div className="oa-breadcrumb">{breadcrumb}</div>}
        <h1>{title}</h1>
        {description && <p className="oa-page-description">{description}</p>}
      </div>
      {actions && <div className="oa-actions">{actions}</div>}
    </div>
  );
}

export function SectionNav({
  items,
  value,
  onChange,
  label = "页面导航",
}: {
  items: { id: string; label: string; count?: number }[];
  value: string;
  onChange: (id: string) => void;
  label?: string;
}) {
  return (
    <nav className="oa-section-nav" aria-label={label}>
      {items.map((item) => (
        <button
          key={item.id}
          aria-current={value === item.id ? "page" : undefined}
          onClick={() => onChange(item.id)}
        >
          {item.label}
          {item.count !== undefined && (
            <span className="oa-count">{item.count}</span>
          )}
        </button>
      ))}
    </nav>
  );
}
