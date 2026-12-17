import { Check, ChevronDown, Grid2X2, LogOut, Settings } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { teamModule, type ModuleId } from "../contracts/modules";
import {
  currentTeamId,
  href,
  mutate,
  onSessionChange,
  platformBootstrap,
} from "./api";
import { moduleIcon } from "./ModuleIcon";
import { FormIdentity } from "./form-draft";
import { useListScroll } from "./list-state";
import { VisibleTeamProvider } from "./TeamContext";
import { TeamSwitcher } from "./TeamSwitcher";
import { appRuntime } from "./app-runtime";
import { ApplicationMenu } from "./ApplicationMenu";

/** Every application owns its content; the platform owns the navigation and identity. */
export function AppShell({
  module,
  user,
  platform,
  children,
  navigation,
  tools,
  notice,
  pageIdentity,
  contentClassName = "",
}: {
  module?: ModuleId;
  user?: any;
  platform?: any;
  children: ReactNode;
  navigation?: ReactNode;
  tools?: ReactNode;
  notice?: ReactNode;
  pageIdentity?: { title: string; role: string };
  contentClassName?: string;
}) {
  const [storedDirectory, setDirectory] = useState<any>(platform || null);
  const directory =
    storedDirectory?.user?.id === (platform?.user?.id || user?.id)
      ? storedDirectory
      : null;
  const [menu, setMenu] = useState<"teams" | "applications" | "account" | null>(
    null,
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const switcher = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const accountMenu = useRef<HTMLDivElement>(null);
  const accountTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (platform) {
      setDirectory(platform);
      return;
    }
    let alive = true;
    let sequence = 0;
    const refresh = () => {
      const current = ++sequence;
      void platformBootstrap()
        .then((d) => {
          if (alive && current === sequence) {
            setDirectory(d);
            setError("");
          }
        })
        .catch((e) => {
          if (alive && current === sequence) {
            if (e.status === 401 || e.status === 403) setDirectory(null);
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
    const stopWatchingSession = onSessionChange(() => {
      setDirectory(null);
      refresh();
    });
    window.addEventListener("online", refresh);
    window.addEventListener("oa-applications-change", refresh);
    window.addEventListener("oa-team-change", refresh);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("oa-applications-change", refresh);
      window.removeEventListener("oa-team-change", refresh);
      stopWatchingSession();
    };
  }, [platform, user?.id]);
  useEffect(() => {
    if (!menu || menu === "teams") return;
    const outside = (e: PointerEvent) => {
      if (
        !switcher.current?.contains(e.target as Node) &&
        !accountMenu.current?.contains(e.target as Node)
      )
        setMenu(null);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenu(null);
        (menu === "account" ? accountTrigger : trigger).current?.focus();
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
  const operator = person?.account_type === "operator";
  const applications = directory?.modules || [];
  useListScroll(module || "platform", person?.id);
  const activeModule =
    directory?.modules.find((m: any) => m.id === module) ||
    (module === "team" ? teamModule : null);
  const title =
    pageIdentity?.title ||
    activeModule?.name ||
    (module ? "工作应用" : "办公首页");
  const role =
    pageIdentity?.role ||
    (module
      ? (activeModule?.roles || {})[
          directory?.modules.find((m: any) => m.id === module)?.role ||
            user?.role
        ]
      : (
          {
            owner: "团队所有者",
            admin: "团队管理员",
            member: "团队成员",
          } as Record<string, string>
        )[directory?.team?.role] || (operator ? "系统运维" : "个人账号"));
  if (appRuntime())
    return (
      <FormIdentity.Provider
        value={
          person && currentTeamId
            ? {
                userId: person.id,
                teamId: currentTeamId,
                module: module || "app",
              }
            : null
        }
      >
        <VisibleTeamProvider team={directory?.team || null}>
          <div className="oa-app oa-embedded-app">
            {navigation && (
              <div className="oa-subnav">
                <nav aria-label={title + "导航"}>{navigation}</nav>
                {tools}
              </div>
            )}
            <main id="main-content" className={"oa-main " + contentClassName}>
              {error && (
                <div className="oa-error" role="alert">
                  {error}
                </div>
              )}
              {children}
            </main>
            {notice && (
              <div className="oa-toast" role="status">
                {notice}
              </div>
            )}
          </div>
        </VisibleTeamProvider>
      </FormIdentity.Provider>
    );
  return (
    <FormIdentity.Provider
      value={
        person && currentTeamId
          ? {
              userId: person.id,
              teamId: currentTeamId,
              module: module || "platform",
            }
          : null
      }
    >
      <VisibleTeamProvider team={directory?.team || null}>
        <div className="oa-app">
          <a className="oa-skip-link" href="#main-content">
            跳至页面内容
          </a>
          <header className="oa-masthead">
            <a href={operator ? "/" : href()} className="oa-brand">
              <img src="/icon.svg" alt="" />
              <strong>协同办公系统</strong>
            </a>
            {operator && (
              <>
                <span className="oa-divider" />
                <div className="oa-app-switcher" ref={switcher}>
                  <button
                    ref={trigger}
                    className="oa-switch-trigger"
                    aria-label="切换运维应用"
                    aria-expanded={menu === "applications"}
                    aria-controls="application-menu"
                    onClick={() =>
                      setMenu(menu === "applications" ? null : "applications")
                    }
                  >
                    <Grid2X2 size={17} />
                    <span>
                      {directory?.product_entries?.find(
                        (e: any) =>
                          typeof location !== "undefined" &&
                          location.pathname.startsWith(e.path),
                      )?.name ||
                        pageIdentity?.title ||
                        "运维工作台"}
                    </span>
                    <ChevronDown size={14} />
                  </button>
                  {menu === "applications" && (
                    <nav
                      id="application-menu"
                      className="oa-app-menu"
                      aria-label="运维应用"
                    >
                      <a href="/">
                        <Grid2X2 size={18} />
                        <span>运维工作台</span>
                      </a>
                      {directory?.product_entries?.map((entry: any) => {
                        const Icon = moduleIcon(entry.icon || "");
                        return (
                          <a
                            key={entry.id}
                            href={entry.path}
                            aria-current={
                              typeof location !== "undefined" &&
                              location.pathname.startsWith(entry.path)
                                ? "page"
                                : undefined
                            }
                          >
                            <Icon size={18} style={{ color: entry.color }} />
                            <span>{entry.name}</span>
                          </a>
                        );
                      })}
                    </nav>
                  )}
                </div>
              </>
            )}
            {currentTeamId && !operator && (
              <>
                <span className="oa-divider" />
                {module ? (
                  <div className="oa-app-switcher" ref={switcher}>
                    <button
                      ref={trigger}
                      className="oa-switch-trigger"
                      aria-label="切换应用"
                      aria-expanded={menu === "applications"}
                      aria-controls="application-menu"
                      onClick={() =>
                        setMenu(menu === "applications" ? null : "applications")
                      }
                    >
                      <Grid2X2 size={17} />
                      <span>{title}</span>
                      <ChevronDown size={14} />
                    </button>
                    {menu === "applications" && (
                      <nav
                        id="application-menu"
                        className="oa-app-menu"
                        aria-label="工作应用"
                      >
                        <a
                          href={href()}
                          aria-current={!module ? "page" : undefined}
                        >
                          <Grid2X2 size={18} />
                          <span>办公首页</span>
                          {!module && <Check size={15} />}
                        </a>
                        <ApplicationMenu
                          applications={applications}
                          groups={directory?.home_layout?.groups}
                          active={module}
                        />
                      </nav>
                    )}
                  </div>
                ) : (
                  <span className="oa-current-page">办公首页</span>
                )}
              </>
            )}
            <div className="oa-header-end">
              {tools && <div className="oa-shell-tools">{tools}</div>}
              {person && !operator && (
                <TeamSwitcher
                  teams={directory?.teams || []}
                  userId={person.id}
                  pendingInvitations={directory?.pending_invitations || 0}
                  open={menu === "teams"}
                  setOpen={(open) => setMenu(open ? "teams" : null)}
                />
              )}
              {person && (
                <div className="oa-account-menu" ref={accountMenu}>
                  <button
                    ref={accountTrigger}
                    className="oa-person oa-account-trigger"
                    aria-label={person.name + "，账号菜单"}
                    aria-expanded={menu === "account"}
                    aria-controls="account-menu"
                    onClick={() =>
                      setMenu(menu === "account" ? null : "account")
                    }
                  >
                    <span
                      className="oa-avatar"
                      style={{
                        background: person.color + "16",
                        color: person.color,
                      }}
                    >
                      {person.name.slice(-2)}
                    </span>
                    <span className="oa-account-name">{person.name}</span>
                    <ChevronDown size={14} />
                  </button>
                  {menu === "account" && (
                    <div id="account-menu" className="oa-app-menu">
                      <div className="oa-account-summary">
                        <strong>{person.name}</strong>
                        <span>{role}</span>
                      </div>
                      <nav aria-label="账号菜单">
                        <a href="/?page=profile">
                          <Settings size={17} />
                          <span>账号设置</span>
                        </a>
                        <button
                          className="oa-account-logout"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              await mutate("platform", "/auth/logout");
                              location.href = "/";
                            } catch (e) {
                              setError((e as Error).message);
                              setBusy(false);
                            }
                          }}
                        >
                          <LogOut size={17} />
                          退出登录
                        </button>
                      </nav>
                    </div>
                  )}
                </div>
              )}
            </div>
          </header>
          {navigation && (
            <div className="oa-subnav">
              <nav aria-label={title + "导航"}>{navigation}</nav>
            </div>
          )}
          <main id="main-content" className={"oa-main " + contentClassName}>
            {error && (
              <div className="oa-error" role="alert">
                {error}
              </div>
            )}
            {children}
          </main>
          {notice && (
            <div className="oa-toast" role="status">
              {notice}
            </div>
          )}
        </div>
      </VisibleTeamProvider>
    </FormIdentity.Provider>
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
