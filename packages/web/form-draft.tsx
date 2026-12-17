import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
export const FormIdentity = createContext<{
  userId: string;
  teamId: string;
  module: string;
} | null>(null);
export type DraftOptions = {
  key: string;
  revision?: string | number;
  extra?: unknown;
  restoreExtra?: (v: any) => void;
  serverId?: string;
  openSaved?: (id: string) => void;
};
type SavedDraft = {
  at: number;
  revision?: string | number;
  fields: Record<string, string[]>;
  extra?: unknown;
  serverId?: string;
};
export function useFormDraft(
  form: RefObject<HTMLFormElement | null>,
  options?: DraftOptions,
) {
  const identity = useContext(FormIdentity),
    key =
      options && identity
        ? `oa:draft:1:${identity.userId}:${identity.teamId}:${identity.module}:${options.key}`
        : "";
  const [restored, setRestored] = useState(false);
  const [pending, setPending] = useState<SavedDraft | null>(null),
    [message, setMessage] = useState("");
  const dirty = useRef(false),
    latest = useRef(options),
    timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  latest.current = options;
  const save = () => {
    const config = latest.current;
    if (!key || !form.current || !config || !dirty.current) return;
    const fields: Record<string, string[]> = {};
    for (const el of Array.from(form.current.elements)) {
      if (
        !(
          el instanceof HTMLInputElement ||
          el instanceof HTMLTextAreaElement ||
          el instanceof HTMLSelectElement
        ) ||
        !el.name ||
        ["file", "password"].includes(el.type)
      )
        continue;
      if (
        el instanceof HTMLInputElement &&
        ["checkbox", "radio"].includes(el.type) &&
        !el.checked
      )
        continue;
      const values =
        el instanceof HTMLSelectElement && el.multiple
          ? Array.from(el.selectedOptions).map((o) => o.value)
          : [el.value];
      (fields[el.name] ??= []).push(...values);
    }
    const draft: SavedDraft = {
      at: Date.now(),
      revision: config.revision,
      fields,
      extra: config.extra,
      serverId: config.serverId,
    };
    try {
      localStorage.setItem(key, JSON.stringify(draft));
      setMessage("已暂存到此浏览器，尚未保存到系统");
    } catch {
      setMessage("此浏览器无法暂存，请点击“保存草稿”保存到系统");
    }
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    if (!key) return;
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const d = JSON.parse(raw) as SavedDraft;
        if (
          Date.now() - d.at > 7 * 86400000 ||
          d.revision !== latest.current?.revision
        )
          localStorage.removeItem(key);
        else setPending(d);
      }
    } catch {
      setMessage("本机草稿无法读取");
    }
    const flush = () => saveRef.current();
    window.addEventListener("beforeunload", flush);
    return () => {
      clearTimeout(timer.current);
      flush();
      window.removeEventListener("beforeunload", flush);
    };
  }, [key]);
  useEffect(() => {
    if (dirty.current) {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => saveRef.current(), 500);
    }
  }, [options?.extra, options?.serverId]);
  const changed = () => {
    if (!key) return;
    dirty.current = true;
    setPending(null);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => saveRef.current(), 500);
  };
  const clear = () => {
    dirty.current = false;
    setRestored(false);
    clearTimeout(timer.current);
    if (key)
      try {
        localStorage.removeItem(key);
      } catch {
        setMessage("本机草稿清理失败");
      }
    setPending(null);
    setMessage("");
  };
  const restore = () => {
    if (!pending || !form.current) return;
    if (pending.serverId && latest.current?.openSaved) {
      const id = pending.serverId;
      clear();
      latest.current.openSaved(id);
      return;
    }
    latest.current?.restoreExtra?.(pending.extra);
    requestAnimationFrame(() => {
      if (!form.current) return;
      for (const el of Array.from(form.current.elements)) {
        if (
          !(
            el instanceof HTMLInputElement ||
            el instanceof HTMLTextAreaElement ||
            el instanceof HTMLSelectElement
          ) ||
          !el.name ||
          el.type === "file" ||
          el.type === "password"
        )
          continue;
        const values = pending.fields[el.name] || [];
        if (
          el instanceof HTMLInputElement &&
          ["checkbox", "radio"].includes(el.type)
        )
          el.checked = values.includes(el.value);
        else el.value = values[0] || "";
      }
      dirty.current = true;
      setRestored(true);
      setPending(null);
      setMessage("已恢复此浏览器的输入；未上传文件请重新选择");
      form.current.dispatchEvent(new Event("change", { bubbles: true }));
    });
  };
  return {
    changed,
    clear,
    restored,
    banner: key ? (
      <div className="oa-draft-note" aria-live="polite">
        {pending ? (
          <>
            <span>
              有 {new Date(pending.at).toLocaleString("zh-CN")} 保存的本机草稿。
            </span>
            <button type="button" className="oa-text-link" onClick={restore}>
              {pending.serverId ? "打开已保存单据" : "恢复草稿"}
            </button>
            <button type="button" className="oa-text-link" onClick={clear}>
              丢弃
            </button>
          </>
        ) : (
          <span>
            {message ||
              "输入仅在此浏览器暂存7天。点击“保存草稿”才会保存到系统；未上传文件不暂存。"}
          </span>
        )}
      </div>
    ) : null,
  };
}
