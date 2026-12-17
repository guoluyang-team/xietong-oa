import { useEffect, useMemo, useRef, useState } from "react";
import { hostAppLocation } from "../../../packages/web/app-location";
import { currentTeamId, href, mutate } from "../../../packages/web/api";
import { Button } from "../../../packages/web/ui";

export function AppHost({
  appId,
  extensionId,
  installationId,
}: {
  appId: string;
  extensionId?: string;
  installationId?: string;
}) {
  const frame = useRef<HTMLIFrameElement>(null),
    [opened, setOpened] = useState<any>(null),
    [error, setError] = useState(""),
    [ready, setReady] = useState(false),
    [submitting, setSubmitting] = useState(false);
  const dirty = useRef(false);
  useEffect(() => {
    let active = true,
      initial: any = null;
    async function refresh() {
      try {
        const data = await mutate(
          "platform",
          extensionId
            ? `/app-extensions/${appId}/${extensionId}/installations/${installationId}/open`
            : `/teams/${currentTeamId}/apps/${appId}/open`,
        );
        if (!active) return;
        if (
          initial &&
          (data.generation !== initial.generation ||
            data.installation_id !== initial.installation_id)
        ) {
          setOpened(null);
          setError("应用已更新或重新安装。请重新打开，使用当前版本。");
          return;
        }
        if (!initial) {
          initial = data;
          setOpened(data);
        } else
          frame.current?.contentWindow?.postMessage(
            {
              type: "oa.app.token",
              installation_id: data.installation_id,
              generation: data.generation,
              token: data.token,
            },
            data.origin,
          );
      } catch (e) {
        if (active) {
          setError((e as Error).message);
          setOpened(null);
        }
      }
    }
    const receive = (event: MessageEvent) => {
      if (
        !initial ||
        event.origin !== initial.origin ||
        event.source !== frame.current?.contentWindow
      )
        return;
      if (
        event.data?.installation_id !== initial.installation_id ||
        event.data?.generation !== initial.generation
      )
        return;
      if (event.data.type === "oa.app.location") {
        const next = hostAppLocation(
          {
            appId,
            teamId: initial.team.id,
            apiKey: initial.manifest.runtime.api_key,
            extensionId,
            installationId,
          },
          event.data.location,
        );
        if (
          next &&
          next !== location.pathname + location.search + location.hash
        )
          history.replaceState(history.state, "", next);
      }
      if (
        event.data?.type === "oa.app.form-state" &&
        event.data.installation_id === initial.installation_id &&
        event.data.generation === initial.generation
      ) {
        dirty.current = event.data.dirty === true;
        setSubmitting(event.data.submitting === true);
      }
      if (
        event.data?.type === "oa.app.ready" &&
        event.data.installation_id === initial.installation_id &&
        event.data.generation === initial.generation
      )
        setReady(true);
    };
    const guard = (event: BeforeUnloadEvent) => {
      if (dirty.current) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    const focused = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 60000);
    window.addEventListener("message", receive);
    window.addEventListener("beforeunload", guard);
    document.addEventListener("visibilitychange", focused);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("message", receive);
      window.removeEventListener("beforeunload", guard);
      document.removeEventListener("visibilitychange", focused);
    };
  }, [appId, extensionId, installationId]);
  const src = useMemo(() => {
    if (!opened) return undefined;
    const outerPrefix = extensionId
      ? `/extensions/${appId}/${extensionId}/`
      : `/t/${currentTeamId}/apps/${appId}/`;
    const tail = location.pathname.startsWith(outerPrefix)
      ? location.pathname.slice(outerPrefix.length)
      : "";
    const query = new URLSearchParams(location.search);
    query.delete("installation");
    query.set("access_token", opened.token);
    const innerPrefix = extensionId
      ? `/extensions/${appId}/${extensionId}/t/${opened.team.id}/`
      : `/t/${currentTeamId}/${opened.manifest.runtime.api_key}/`;
    return `${opened.origin}${innerPrefix}${tail}?${query}${location.hash}`;
  }, [opened, appId, extensionId]);
  return (
    <div
      className="oa-app-host"
      data-submitting={submitting ? "true" : undefined}
    >
      {error ? (
        <section className="oa-panel oa-panel-body" role="alert">
          <h2>暂时无法打开应用</h2>
          <p>{error}</p>
          <div className="oa-actions">
            <Button onClick={() => location.reload()}>重新打开</Button>
            <a className="oa-button secondary" href={href()}>
              返回工作台
            </a>
          </div>
        </section>
      ) : (
        <>
          {!ready && <div className="oa-loading">正在打开应用…</div>}
          {opened && (
            <iframe
              ref={frame}
              title={opened.manifest.name}
              sandbox="allow-scripts allow-same-origin allow-forms allow-downloads"
              allow="clipboard-write"
              referrerPolicy="no-referrer"
              src={src}
              style={{ display: ready ? "block" : "none" }}
            />
          )}
        </>
      )}
    </div>
  );
}
