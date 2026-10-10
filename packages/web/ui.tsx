import { AppShell, PageHeading } from "./AppShell";
import {
  useState,
  useEffect,
  useCallback,
  useRef,
  lazy,
  Suspense,
  type ReactNode,
  type FormEvent,
} from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Grid2X2,
  LoaderCircle,
  RefreshCw,
  X,
  LogOut,
  FileText,
} from "lucide-react";
import { api, mutate, href, url, native, onSessionChange } from "./api";
import { modules, type ModuleId } from "../contracts/modules";
import { Filesystem, Directory } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
const PdfPreview = lazy(() => import("./PdfPreview"));
export function Button({
  children,
  secondary = false,
  danger = false,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  secondary?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      {...props}
      className={
        "oa-button " +
        (secondary ? "secondary " : "") +
        (danger ? "danger " : "") +
        (props.className || "")
      }
    >
      {children}
    </button>
  );
}
export function Field({
  label,
  children,
  wide = false,
}: {
  label: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <label className={"oa-field " + (wide ? "wide" : "")}>
      <span>{label}</span>
      {children}
    </label>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="oa-empty">
      <FileText size={28} />
      <p>{children}</p>
    </div>
  );
}
export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: string;
}) {
  return <span className={"oa-badge " + tone}>{children}</span>;
}
export function Avatar({
  name,
  color = "#2563eb",
  size = 32,
}: {
  name: string;
  color?: string;
  size?: number;
}) {
  return (
    <span
      className="oa-avatar"
      style={{ background: color + "16", color, width: size, height: size }}
    >
      {name.slice(-2)}
    </span>
  );
}
export function Modal({
  title,
  children,
  onClose,
  wide = false,
  subtitle,
  closeOnBackdrop = false,
  bodyClassName = "",
  closeLabel = "关闭",
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  subtitle?: string;
  closeOnBackdrop?: boolean;
  bodyClassName?: string;
  closeLabel?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={"oa-modal " + (wide ? "wide" : "")}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (closeOnBackdrop && e.target === e.currentTarget) {
          const r = e.currentTarget.getBoundingClientRect();
          if (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom
          )
            onClose();
        }
      }}
    >
      <header>
        <div>
          <h2>{title}</h2>
          {subtitle && <p className="oa-muted">{subtitle}</p>}
        </div>
        <button className="oa-icon" aria-label={closeLabel} onClick={onClose}>
          <X size={20} />
        </button>
      </header>
      <div className={"oa-modal-body " + bodyClassName}>{children}</div>
    </dialog>
  );
}
export function Form({
  onSubmit,
  children,
  submit = "保存",
  onCancel,
}: {
  onSubmit: (f: FormData) => Promise<unknown>;
  children: ReactNode;
  submit?: string;
  onCancel?: () => void;
}) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setError("");
        try {
          await onSubmit(new FormData(e.currentTarget));
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset disabled={busy}>
        {children}
        {error && (
          <div role="alert" className="oa-error">
            {error}
          </div>
        )}
        <footer className="oa-form-actions">
          {onCancel && (
            <Button secondary type="button" onClick={onCancel}>
              取消
            </Button>
          )}
          <Button type="submit">
            {busy ? <LoaderCircle size={16} className="spin" /> : null}
            {busy ? "正在保存…" : submit}
          </Button>
        </footer>
      </fieldset>
    </form>
  );
}
export function useModule(module: ModuleId) {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState<any>(null),
    [notice, setNotice] = useState("");
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const seq = ++sequence.current;
    try {
      const d = await api(module, "/bootstrap");
      if (seq === sequence.current) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (seq === sequence.current) {
        setError(e);
        if ([401, 403].includes((e as any).status)) setData(null);
      }
      throw e;
    }
  }, [module]);
  useEffect(() => {
    void refresh().catch(() => {});
    const reload = () => void refresh().catch(() => {});
    const t = setInterval(() => {
      if (document.visibilityState === "visible") reload();
    }, 30000);
    window.addEventListener("focus", reload);
    const stopWatchingSession = onSessionChange(reload);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", reload);
      stopWatchingSession();
    };
  }, [refresh]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 4500);
    return () => clearTimeout(t);
  }, [notice]);
  const act = async (
    path: string,
    body: any = {},
    method = "POST",
    message = "已保存",
    headers: Record<string, string> = {},
  ) => {
    const result = await mutate(module, path, body, method, headers);
    try {
      await refresh();
      setNotice(message);
    } catch {
      setNotice(message + "，列表暂时无法刷新，请稍后重新加载");
    }
    return result;
  };
  return { data, error, notice, refresh, act, setNotice };
}
export function ModuleFrame({
  module,
  state,
  children,
  actions,
  title,
}: {
  module: ModuleId;
  state: any;
  children: ReactNode;
  actions?: ReactNode;
  title?: string;
}) {
  return (
    <AppShell module={module} user={state.data?.user} notice={state.notice}>
      <PageHeading
        title={title || modules[module].name}
        actions={state.data && !state.error ? actions : null}
      />
      {state.error ? (
        <div className="oa-service-error" role="alert">
          <h2>
            {state.error.status === 401
              ? "请先登录"
              : state.error.status === 403
                ? "暂无访问权限"
                : "暂时无法加载此应用"}
          </h2>
          <p>{state.error.message}</p>
          {[401, 403].includes(state.error.status) ? (
            <a className="oa-button" href={href()}>
              返回办公首页
            </a>
          ) : (
            <Button onClick={() => void state.refresh().catch(() => {})}>
              <RefreshCw size={16} />
              重新加载
            </Button>
          )}
        </div>
      ) : !state.data ? (
        <div className="oa-loading">
          <LoaderCircle className="spin" />
          正在加载…
        </div>
      ) : (
        children
      )}
    </AppShell>
  );
}

export function People({
  users,
  value,
  onChange,
  required = false,
  label = "成员",
}: {
  users: any[];
  value: string;
  onChange: (v: string) => void;
  required?: boolean;
  label?: string;
}) {
  return (
    <select
      aria-label={label}
      required={required}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">请选择</option>
      {users
        .filter((u) => u.active)
        .map((u) => (
          <option key={u.id} value={u.id}>
            {u.name}
            {u.title ? " · " + u.title : ""}
          </option>
        ))}
    </select>
  );
}
export function PeopleChecks({
  users,
  selected,
  onChange,
}: {
  users: any[];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  return (
    <div className="oa-people-checks">
      {users
        .filter((u) => u.active)
        .map((u) => (
          <label key={u.id}>
            <input
              type="checkbox"
              checked={selected.includes(u.id)}
              onChange={(e) =>
                onChange(
                  e.target.checked
                    ? [...selected, u.id]
                    : selected.filter((id) => id !== u.id),
                )
              }
            />
            <Avatar name={u.name} color={u.color} />
            {u.name}
          </label>
        ))}
    </div>
  );
}
export function Download({
  module,
  path,
  name,
  children,
}: {
  module: string;
  path: string;
  name: string;
  children?: ReactNode;
}) {
  const [error, setError] = useState("");
  return (
    <>
      <a
        className="oa-text-link"
        href={url(module, path)}
        download={name}
        onClick={async (e) => {
          if (!native) return;
          e.preventDefault();
          try {
            const r = await fetch(url(module, path), {
              credentials: "include",
            });
            if (!r.ok) throw new Error("下载失败");
            const blob = await r.blob(),
              data = await new Promise<string>((resolve, reject) => {
                const f = new FileReader();
                f.onload = () => resolve(String(f.result).split(",")[1]);
                f.onerror = reject;
                f.readAsDataURL(blob);
              });
            const f = await Filesystem.writeFile({
              path: "oa-" + Date.now() + "-" + name.replace(/[\\/]/g, "_"),
              data,
              directory: Directory.Cache,
            });
            await Share.share({ title: name, files: [f.uri] });
          } catch (e) {
            setError((e as Error).message);
          }
        }}
      >
        {children || (
          <>
            <DownloadIcon />
            {name}
          </>
        )}
      </a>
      {error && (
        <span role="alert" className="oa-error">
          {error}
        </span>
      )}
    </>
  );
}
function DownloadIcon() {
  return <DownloadGlyph />;
}
function DownloadGlyph() {
  return <ArrowUpRight size={15} />;
}
export function FilePreview({
  module,
  path,
  name,
  mime,
}: {
  module: string;
  path: string;
  name: string;
  mime: string;
}) {
  const [content, setContent] = useState(""),
    [error, setError] = useState(""),
    [object, setObject] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = "";
    setContent("");
    setError("");
    setObject("");
    void fetch(url(module, path), {
      credentials: "include",
      signal: controller.signal,
    })
      .then(async (r) => {
        if (!r.ok) throw new Error("无法预览此文件");
        if (mime === "text/plain")
          setContent((await r.text()).slice(0, 300000));
        else {
          objectUrl = URL.createObjectURL(await r.blob());
          setObject(objectUrl);
        }
      })
      .catch((e) => {
        if (e.name !== "AbortError") setError(e.message);
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [module, path, mime]);
  if (error) return <div className="oa-error">{error}</div>;
  if (mime === "text/plain")
    return <pre className="oa-preview-text">{content || "正在加载…"}</pre>;
  if (
    mime.startsWith("image/") &&
    ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(mime)
  )
    return object ? (
      <img className="oa-preview-image" src={object} alt={name} />
    ) : (
      <p>正在加载…</p>
    );
  if (mime === "application/pdf")
    return object ? (
      <Suspense fallback={<p>正在加载文档…</p>}>
        <PdfPreview url={object} name={name} />
      </Suspense>
    ) : (
      <p>正在加载…</p>
    );
  return <Empty>此格式请下载后查看</Empty>;
}
