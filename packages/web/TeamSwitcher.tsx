import { Check, ChevronDown, Search, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { teamColor, teamRoleNames } from "./team-display";
import { currentTeamId } from "./team-navigation";
type Team = { id: string; code: string; name: string; role: string };
export function TeamSwitcher({
  teams,
  userId,
  pendingInvitations,
  open,
  setOpen,
}: {
  teams: Team[];
  userId?: string;
  pendingInvitations: number;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const [query, setQuery] = useState(""),
    [recent, setRecent] = useState<string[]>([]),
    [error, setError] = useState("");
  const root = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  const current = teams.find((t) => t.id === currentTeamId);
  const globalPage =
    typeof location === "undefined"
      ? ""
      : new URLSearchParams(location.search).get("page") || "";
  useEffect(() => {
    if (!userId) return;
    const key = `oa:recent-teams:${userId}`;
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "[]") as string[];
      const next = currentTeamId
        ? [currentTeamId, ...saved.filter((id) => id !== currentTeamId)].slice(
            0,
            8,
          )
        : saved;
      setRecent(next);
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      setRecent([]);
    }
  }, [userId]);
  useEffect(() => {
    if (!open) return;
    function outside(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  const ordered = teams
    .filter((t) =>
      (t.name + t.code).toLowerCase().includes(query.toLowerCase()),
    )
    .sort((a, b) => {
      const ra = recent.indexOf(a.id),
        rb = recent.indexOf(b.id);
      return (
        (ra < 0 ? 100 : ra) - (rb < 0 ? 100 : rb) ||
        a.name.localeCompare(b.name, "zh-CN")
      );
    });
  function navigate(teamId: string) {
    if (teamId === currentTeamId) {
      setOpen(false);
      trigger.current?.focus();
      return;
    }
    if (document.querySelector('[data-submitting="true"]')) {
      setError("当前操作正在提交，请完成后切换团队");
      return;
    }
    location.href = teamId ? `/t/${teamId}/` : "/";
  }
  return (
    <div className="oa-team-switch" ref={root}>
      <button
        className="oa-switch-trigger oa-team-trigger"
        ref={trigger}
        aria-label={currentTeamId ? "切换团队" : "团队与邀请"}
        aria-expanded={open}
        aria-controls="team-switch-menu"
        onClick={() => {
          setOpen(!open);
          setQuery("");
          setError("");
        }}
      >
        {current ? (
          <span
            className="oa-team-dot"
            style={{ background: teamColor(current.id) }}
          />
        ) : (
          <Users size={18} />
        )}
        <span className="oa-team-current" title={current?.name}>
          {current?.name || "团队与邀请"}
        </span>
        {pendingInvitations > 0 && (
          <span
            className="oa-count"
            aria-label={`${pendingInvitations} 个待处理邀请`}
          >
            {pendingInvitations}
          </span>
        )}
        <ChevronDown size={14} />
      </button>
      {open && (
        <div
          id="team-switch-menu"
          className="oa-team-menu"
          role="region"
          aria-label="团队与邀请"
        >
          {teams.length > 0 && (
            <>
              <label className="oa-search">
                <Search size={16} />
                <input
                  aria-label="搜索团队"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索团队名称或编号"
                  autoFocus
                />
              </label>
              <div className="oa-team-options">
                {ordered.map((t) => (
                  <button
                    key={t.id}
                    data-team-id={t.id}
                    className="oa-team-option"
                    aria-current={t.id === currentTeamId ? "page" : undefined}
                    onClick={() => navigate(t.id)}
                  >
                    <span
                      className="oa-team-avatar"
                      style={{ background: teamColor(t.id) }}
                    >
                      {t.name.slice(0, 1)}
                    </span>
                    <span>
                      <strong>{t.name}</strong>
                      <small>
                        {teamRoleNames[t.role]} · {t.code}
                        {recent.includes(t.id) ? " · 最近访问" : ""}
                      </small>
                    </span>
                    {t.id === currentTeamId && <Check size={16} />}
                  </button>
                ))}
                {!ordered.length && <p className="oa-muted">没有匹配的团队</p>}
              </div>
            </>
          )}
          <nav className="oa-team-links" aria-label="个人团队导航">
            <a
              href="/"
              aria-current={!currentTeamId && !globalPage ? "page" : undefined}
            >
              我的团队
            </a>
            <a
              href="/?page=invitations"
              aria-current={
                !currentTeamId &&
                (globalPage === "invitations" ||
                  globalPage === "invitation" ||
                  (typeof location !== "undefined" &&
                    location.pathname === "/invite"))
                  ? "page"
                  : undefined
              }
            >
              <span>收到的邀请</span>
              {pendingInvitations > 0 && (
                <span className="oa-count">{pendingInvitations}</span>
              )}
            </a>
          </nav>
          {error && (
            <p role="status" className="oa-error">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
