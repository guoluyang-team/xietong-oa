import { useCallback, useEffect, useState } from "react";
import {
  platformBootstrap,
  onSessionChange,
  currentTeamId,
} from "../../../packages/web/api";
import { AppShell, PageHeading } from "../../../packages/web/AppShell";
import "../../../packages/web/styles.css";
import { TeamSettings } from "./TeamSettings";
import { Applications } from "./Applications";

const marketplace =
  location.pathname.replace(/\/$/, "") === `/t/${currentTeamId}/marketplace`;

export default function App() {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const marketChanged = useCallback(async () => {
    setData(await platformBootstrap());
  }, []);
  useEffect(() => {
    document.title =
      (marketplace ? "应用市场" : "团队管理") + " · 协同办公系统";
  }, []);
  useEffect(() => {
    let alive = true,
      sequence = 0;
    const refresh = async () => {
      const current = ++sequence;
      try {
        const next = await platformBootstrap();
        if (alive && current === sequence) {
          setData(next);
          setError("");
        }
      } catch (e) {
        if (alive && current === sequence) {
          setData(null);
          setError((e as Error).message);
        }
      }
    };
    void refresh();
    const stop = onSessionChange(refresh);
    window.addEventListener("focus", refresh);
    return () => {
      alive = false;
      stop();
      window.removeEventListener("focus", refresh);
    };
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 4500);
    return () => clearTimeout(timer);
  }, [notice]);
  if (!data)
    return (
      <main className="oa-main">
        <div className={error ? "oa-error" : "oa-loading"}>
          {error || "正在加载团队…"}
        </div>
        {error && (
          <a className="oa-button" href="/">
            返回首页
          </a>
        )}
      </main>
    );
  return (
    <AppShell
      module={marketplace ? "marketplace" : "team"}
      user={data.user}
      notice={notice}
    >
      {marketplace ? (
        <>
          <PageHeading title="应用市场" />
          <Applications
            onChange={marketChanged}
            toast={setNotice}
            onPermissions={(id) => {
              location.href = `/t/${currentTeamId}/team/?section=permissions&application=${encodeURIComponent(id)}`;
            }}
          />
        </>
      ) : (
        <TeamSettings
          key={data.user.id + data.team.role}
          user={data.user}
          toast={setNotice}
        />
      )}
    </AppShell>
  );
}
