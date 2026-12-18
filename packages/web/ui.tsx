import { publishFormState, removeFormState } from "./app-runtime";
import {
  ArrowUpRight,
  FileText,
  LoaderCircle,
  RefreshCw,
  X,
} from "lucide-react";
import {
  Children,
  createContext,
  isValidElement,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { type ModuleId } from "../contracts/modules";
import { api, mutate, onSessionChange, url } from "./api";
import { AppShell, PageHeading } from "./AppShell";
import { useFormDraft, type DraftOptions } from "./form-draft";
import { TeamLabel } from "./TeamContext";
import { uploadEvent, type UploadEvent } from "./upload";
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
  required,
  optional,
  submitRequired = false,
  hint,
}: {
  label: string;
  children: ReactNode;
  wide?: boolean;
  required?: boolean;
  optional?: boolean;
  submitRequired?: boolean;
  hint?: string;
}) {
  const controls = Children.toArray(children).filter(
    (child) =>
      isValidElement(child) &&
      ["input", "select", "textarea"].includes(String(child.type)) &&
      (child.props as any).type !== "hidden" &&
      !(child.props as any).disabled &&
      !(child.props as any).readOnly,
  );
  const isRequired =
    required ?? controls.some((child) => (child as any).props.required);
  const isOptional =
    optional ?? (controls.length > 0 && !isRequired && !submitRequired);
  const requirement = isRequired
    ? "必填"
    : submitRequired
      ? "提交时必填"
      : isOptional
        ? "选填"
        : "";
  return (
    <label className={"oa-field " + (wide ? "wide" : "")}>
      <span className="oa-field-label">
        <span>{label}</span>
        {requirement && (
          <small className="oa-field-requirement" aria-hidden="true">
            {requirement}
          </small>
        )}
      </span>
      {children}
      {hint && <small className="oa-field-hint">{hint}</small>}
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
type DialogContextValue = {
  footer: HTMLDivElement | null;
  close: () => void;
  busy: boolean;
  setBusy: (formId: string, value: boolean) => void;
  clearDirty: (formId: string) => void;
  markDirty: (formId: string) => void;
  unregister: (formId: string) => void;
};
const DialogContext = createContext<DialogContextValue | null>(null);
const openDialogs: HTMLDialogElement[] = [];
let previousBodyOverflow = "";
function updateDialogLayers() {
  openDialogs.forEach((dialog, index) => {
    dialog.dataset.covered = String(index !== openDialogs.length - 1);
  });
}
export function DialogActions({
  children,
  className = "",
  inline = false,
}: {
  children: ReactNode;
  className?: string;
  inline?: boolean;
}) {
  const dialog = useContext(DialogContext);
  const actions = (
    <fieldset
      disabled={dialog?.busy}
      className={"oa-form-actions " + className}
    >
      {children}
    </fieldset>
  );
  return dialog && !inline
    ? dialog.footer
      ? createPortal(actions, dialog.footer)
      : null
    : actions;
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
  busy: externalBusy = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  subtitle?: string;
  closeOnBackdrop?: boolean;
  bodyClassName?: string;
  closeLabel?: string;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const dirty = useRef(new Set<string>());
  const [footer, setFooter] = useState<HTMLDivElement | null>(null);
  const [busyForms, setBusyForms] = useState<Set<string>>(() => new Set());
  const setBusy = useCallback((formId: string, value: boolean) => {
    setBusyForms((previous) => {
      if (previous.has(formId) === value) return previous;
      const next = new Set(previous);
      if (value) next.add(formId);
      else next.delete(formId);
      return next;
    });
  }, []);
  const markDirty = useCallback((formId: string) => {
    dirty.current.add(formId);
  }, []);
  const clearDirty = useCallback((formId: string) => {
    dirty.current.delete(formId);
  }, []);
  const unregister = useCallback(
    (formId: string) => {
      dirty.current.delete(formId);
      setBusy(formId, false);
    },
    [setBusy],
  );
  const busy = externalBusy || busyForms.size > 0;
  const [confirmClose, setConfirmClose] = useState(false);
  const editingFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (confirmClose)
      ref.current
        ?.querySelector<HTMLButtonElement>(".oa-unsaved button")
        ?.focus();
  }, [confirmClose]);
  const requestClose = useCallback(() => {
    if (busy) return;
    if (dirty.current.size > 0) {
      if (!confirmClose)
        editingFocus.current = document.activeElement as HTMLElement | null;
      setConfirmClose(true);
    } else onClose();
  }, [busy, confirmClose, onClose]);
  const context = useMemo(
    () => ({
      footer,
      close: requestClose,
      busy,
      setBusy,
      clearDirty,
      markDirty,
      unregister,
    }),
    [footer, requestClose, busy, setBusy, clearDirty, markDirty, unregister],
  );
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    if (openDialogs.length === 0)
      previousBodyOverflow = document.body.style.overflow;
    openDialogs.push(dialog);
    updateDialogLayers();
    document.body.style.overflow = "hidden";
    return () => {
      const index = openDialogs.indexOf(dialog);
      if (index !== -1) openDialogs.splice(index, 1);
      dialog.close();
      updateDialogLayers();
      if (openDialogs.length === 0)
        document.body.style.overflow = previousBodyOverflow;
    };
  }, []);
  return (
    <DialogContext.Provider value={context}>
      <dialog
        ref={ref}
        aria-label={title}
        aria-busy={busy}
        className={"oa-modal " + (wide ? "wide" : "")}
        onChangeCapture={(e) => {
          const form = (e.target as HTMLElement).closest("form");
          if (form && form.closest("dialog") === e.currentTarget)
            dirty.current.add(form.id || "unmanaged");
        }}
        onCancel={(e) => {
          e.preventDefault();
          requestClose();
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
              requestClose();
          }
        }}
      >
        <header>
          <div>
            <h2>{title}</h2>
            <TeamLabel />
            {subtitle && <p className="oa-muted">{subtitle}</p>}
          </div>
          <button
            type="button"
            className="oa-icon"
            aria-label={closeLabel}
            disabled={busy}
            onClick={requestClose}
          >
            <X size={20} />
          </button>
        </header>
        {confirmClose ? (
          <div
            className="oa-unsaved"
            role="alertdialog"
            aria-label="未保存的更改"
          >
            <h3>放弃未保存的更改？</h3>
            <p>
              {ref.current?.querySelector(".oa-draft-note")
                ? "尚未提交的内容将退出本次编辑。本机草稿可重新恢复，待上传文件需重新选择。"
                : "本次尚未保存的输入和待上传文件将丢失。"}
            </p>
            <div className="oa-form-actions">
              <Button
                secondary
                onClick={() => {
                  setConfirmClose(false);
                  requestAnimationFrame(() => editingFocus.current?.focus());
                }}
              >
                继续编辑
              </Button>
              <Button danger onClick={onClose}>
                放弃并关闭
              </Button>
            </div>
          </div>
        ) : null}
        <div className={"oa-modal-body " + bodyClassName} hidden={confirmClose}>
          <fieldset className="oa-modal-content" disabled={busy}>
            {children}
          </fieldset>
        </div>
        <div
          className="oa-modal-footer"
          ref={setFooter}
          hidden={confirmClose}
        />
      </dialog>
    </DialogContext.Provider>
  );
}
export function Form({
  onSubmit,
  onSuccess,
  children,
  submit = "保存",
  onCancel,
  secondarySubmit,
  submitDanger = false,
  inlineActions = false,
  draft,
  className = "",
}: {
  onSubmit: (f: FormData, intent?: string) => Promise<unknown>;
  onSuccess?: (result: any) => void;
  children: ReactNode;
  submit?: string;
  onCancel?: () => void;
  secondarySubmit?: { label: string; value: string };
  submitDanger?: boolean;
  inlineActions?: boolean;
  draft?: DraftOptions;
  className?: string;
}) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const recovery = useFormDraft(formRef, draft);
  const [invalid, setInvalid] = useState<
    { element: HTMLElement; label: string; message: string }[]
  >([]);
  const formId = useId();
  const dialog = useContext(DialogContext);
  const errorRef = useRef<HTMLDivElement>(null);
  const submitting = useRef(false);
  const [uploads, setUploads] = useState<UploadEvent[]>([]);
  useEffect(() => {
    const listener = (event: Event) => {
      if (!submitting.current) return;
      const next = (event as CustomEvent<UploadEvent>).detail;
      setUploads((current) => [
        ...current.filter((item) => item.id !== next.id),
        next,
      ]);
    };
    window.addEventListener(uploadEvent, listener);
    return () => window.removeEventListener(uploadEvent, listener);
  }, []);
  const pageDirty = useRef(false);
  useEffect(() => {
    if (recovery.restored) {
      pageDirty.current = true;
      dialog?.markDirty(formId);
      publishFormState(formId, true, submitting.current);
    }
  }, [recovery.restored, formId, dialog?.markDirty]);
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (pageDirty.current || submitting.current) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, []);
  const locked = busy || !!dialog?.busy;
  useEffect(() => {
    dialog?.setBusy(formId, busy);
  }, [busy, formId, dialog?.setBusy]);
  useEffect(
    () => () => {
      dialog?.unregister(formId);
      removeFormState(formId);
    },
    [formId, dialog?.unregister],
  );
  useEffect(() => {
    if (error)
      errorRef.current?.scrollIntoView({
        block: "nearest",
        behavior: "smooth",
      });
  }, [error]);
  return (
    <form
      ref={formRef}
      noValidate
      id={formId}
      className={"oa-form " + className}
      data-submitting={busy ? "true" : undefined}
      onChange={() => {
        pageDirty.current = true;
        recovery.changed();
        publishFormState(formId, true, submitting.current);
      }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (submitting.current || dialog?.busy) return;
        const invalidFields = Array.from(e.currentTarget.elements)
          .filter(
            (el): el is HTMLInputElement =>
              el instanceof HTMLInputElement ||
              el instanceof HTMLSelectElement ||
              el instanceof HTMLTextAreaElement,
          )
          .filter((el) => !el.checkValidity())
          .map((el) => ({
            element: el,
            label:
              el.closest("label")?.querySelector(".oa-field-label > span")
                ?.textContent ||
              el.getAttribute("aria-label") ||
              el.name ||
              "字段",
            message: el.validationMessage,
          }));
        setInvalid(invalidFields);
        if (invalidFields.length) {
          invalidFields[0].element.focus();
          return;
        }
        submitting.current = true;
        publishFormState(formId, pageDirty.current, true);
        setBusy(true);
        setUploads([]);
        setError("");
        try {
          const submitter = (e.nativeEvent as SubmitEvent).submitter;
          const result = await onSubmit(
            new FormData(e.currentTarget),
            submitter?.getAttribute("value") || "submit",
          );
          pageDirty.current = false;
          recovery.clear();
          dialog?.clearDirty(formId);
          submitting.current = false;
          onSuccess?.(result);
        } catch (e) {
          setError((e as Error).message);
        } finally {
          submitting.current = false;
          setBusy(false);
          publishFormState(formId, pageDirty.current, false);
        }
      }}
    >
      <fieldset disabled={locked} className="oa-form-content">
        {recovery.banner}
        {invalid.length > 0 && (
          <div className="oa-error" role="alert">
            <strong>请核对以下 {invalid.length} 项</strong>
            <ul>
              {invalid.map((item, i) => (
                <li key={i}>
                  <button
                    type="button"
                    className="oa-text-link"
                    onClick={() => item.element.focus()}
                  >
                    {item.label}：{item.message}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {children}
        {uploads.length > 0 && (
          <div className="oa-upload-progress" aria-live="polite">
            {uploads.map((file) => (
              <div key={file.id}>
                <strong>{file.name}</strong>
                <progress max={100} value={file.progress} />
                <span>
                  {file.status === "done"
                    ? "已上传"
                    : file.status === "failed"
                      ? "上传失败"
                      : `${file.progress}%`}
                </span>
              </div>
            ))}
          </div>
        )}
        {error && (
          <div ref={errorRef} role="alert" className="oa-error" tabIndex={-1}>
            {error}
          </div>
        )}
      </fieldset>
      <DialogActions inline={inlineActions}>
        {onCancel && (
          <Button
            secondary
            type="button"
            disabled={locked}
            onClick={dialog?.close || onCancel}
          >
            取消
          </Button>
        )}
        {secondarySubmit && (
          <Button
            secondary
            type="submit"
            form={formId}
            disabled={locked}
            value={secondarySubmit.value}
          >
            {secondarySubmit.label}
          </Button>
        )}
        <Button
          type="submit"
          form={formId}
          disabled={locked}
          danger={submitDanger}
          value="submit"
        >
          {busy ? <LoaderCircle size={16} className="spin" /> : null}
          {busy
            ? "正在处理…"
            : uploads.some((file) => file.status === "failed")
              ? "重试未完成上传"
              : submit}
        </Button>
      </DialogActions>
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
  pageIdentity,
}: {
  module: ModuleId;
  state: any;
  children: ReactNode;
  actions?: ReactNode;
  title?: string;
  pageIdentity?: { title: string; role: string };
}) {
  return (
    <AppShell
      module={module}
      user={state.data?.user}
      notice={state.notice}
      pageIdentity={pageIdentity}
    >
      <PageHeading
        title={title || state.data?.module?.name || "工作应用"}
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
            <a className="oa-button" href="/">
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
  return (
    <a className="oa-text-link" href={url(module, path)} download={name}>
      {children || (
        <>
          <DownloadIcon />
          {name}
        </>
      )}
    </a>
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
