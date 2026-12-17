import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, currentTeamId } from "./api";
/** View preferences never contain business records and are isolated by account and team. */
export function useRememberedView(
  module: string,
  userId: string | undefined,
  value: Record<string, unknown>,
  restore: (value: any) => void,
  defaults: Record<string, unknown> = {},
) {
  const key = userId ? `oa:view:2:${userId}:${currentTeamId}:${module}` : "";
  const loaded = useRef(""),
    skip = useRef(false),
    restoreRef = useRef(restore);
  restoreRef.current = restore;
  useLayoutEffect(() => {
    if (!key || loaded.current === key) return;
    loaded.current = key;
    skip.current = true;
    try {
      const raw = localStorage.getItem(key);
      restoreRef.current(raw ? JSON.parse(raw) : defaults);
    } catch {
      // An unavailable browser store must not block the list.
    }
  }, [key]);
  const snapshot = JSON.stringify(value);
  useEffect(() => {
    if (!key) return;
    if (skip.current) {
      skip.current = false;
      return;
    }
    try {
      localStorage.setItem(key, snapshot);
    } catch {
      /* Preferences are optional when storage is unavailable. */
    }
  }, [key, snapshot]);
}
export function usePagedList(
  module: string,
  path: string,
  query: Record<string, string | number>,
  refreshToken: unknown,
) {
  const params = new URLSearchParams(
    Object.entries(query).map(([k, v]) => [k, String(v)]),
  ).toString();
  const identityKey = JSON.stringify((refreshToken as any)?.user);
  const [result, setResult] = useState<any>(null),
    [attempt, setAttempt] = useState(0);
  const enabled = !!(refreshToken as any)?.user;
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    const request = {
      module,
      path,
      params,
      identityKey,
      refreshToken,
      attempt,
    };
    const timer = setTimeout(() => {
      void api(module, path + "?" + params)
        .then((data) => {
          if (current) setResult({ ...request, data, error: "" });
        })
        .catch((e) => {
          if (current)
            setResult({
              ...request,
              data: null,
              error:
                e instanceof TypeError
                  ? "无法连接服务器，请检查网络后重试"
                  : e.message,
            });
        });
    }, 150);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [module, path, params, identityKey, refreshToken, attempt, enabled]);
  const settled =
    result?.module === module &&
    result.path === path &&
    result.params === params &&
    result.identityKey === identityKey &&
    result.refreshToken === refreshToken &&
    result.attempt === attempt;
  return {
    result: settled ? result.data : null,
    error: settled ? result.error : "",
    loading: enabled && !settled,
    retry: () => setAttempt((value) => value + 1),
  };
}

/** Save only scroll offsets, after data has populated each list. */
export function useListScroll(module: string, userId?: string) {
  useEffect(() => {
    if (!userId) return;
    const key = `oa:scroll:1:${userId}:${currentTeamId}:${module}:${location.pathname}`;
    let positions: Record<string, number> = {};
    try {
      positions = JSON.parse(localStorage.getItem(key) || "{}");
    } catch {
      /* Ignore an unreadable preference. */
    }
    const restored = new WeakSet<Element>();
    const lists = () =>
      Array.from(
        document.querySelectorAll<HTMLElement>(
          "main .oa-table-wrap,main .table-scroll,main .oa-data-table",
        ),
      ).filter((el) => !el.closest("dialog"));
    const restore = () => {
      lists().forEach((el, i) => {
        const saved = positions[String(i)];
        if (restored.has(el) || saved === undefined) return;
        if (saved > 0 && el.scrollHeight <= el.clientHeight) return;
        restored.add(el);
        el.scrollTop = saved;
      });
    };
    const observer = new MutationObserver(restore);
    observer.observe(document.getElementById("main-content") || document.body, {
      childList: true,
      subtree: true,
    });
    restore();
    const scrolled = (e: Event) => {
      const el = e.target;
      if (!(el instanceof HTMLElement)) return;
      const index = lists().indexOf(el);
      if (index < 0) return;
      positions[String(index)] = el.scrollTop;
      try {
        localStorage.setItem(key, JSON.stringify(positions));
      } catch {
        /* Optional preference. */
      }
    };
    document.addEventListener("scroll", scrolled, true);
    return () => {
      observer.disconnect();
      document.removeEventListener("scroll", scrolled, true);
    };
  }, [module, userId]);
}
