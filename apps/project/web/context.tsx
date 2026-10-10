import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
  type ReactNode,
} from "react";
import type { Workspace } from "./types";
import { api } from "./api";
import { isNative, syncNativeReminders, clearNativeReminders } from "./native";
import { App as NativeApp } from "@capacitor/app";
import { onSessionChange } from "../../../packages/web/api";
import { LocalNotifications } from "@capacitor/local-notifications";
import { updateModalStack, type ModalSpec } from "../../../shared/workflow";
interface Context {
  data: Workspace;
  accessError: any;
  refresh: () => Promise<void>;
  mutate: (
    path: string,
    body?: any,
    method?: string,
    message?: string,
  ) => Promise<any>;
  modal: ModalSpec | null;
  modalDepth: number;
  push: (spec: ModalSpec) => void;
  open: (spec: ModalSpec | null) => void;
  toast: (message: string, error?: boolean) => void;
  logout: () => Promise<void>;
}
const AppContext = createContext<Context>(null!);
export const useApp = () => useContext(AppContext);
export function WorkspaceProvider({
  data: initial,
  children,
  onLogout,
}: {
  data: Workspace;
  children: ReactNode;
  onLogout: () => void;
}) {
  const [data, setData] = useState(initial);
  const [accessError, setAccessError] = useState<any>(null);
  const [modals, setModals] = useState<ModalSpec[]>([]);
  const modal = modals.at(-1) || null;
  const open = useCallback(
    (spec: ModalSpec | null) =>
      setModals((stack) => updateModalStack(stack, spec)),
    [],
  );
  const push = useCallback(
    (spec: ModalSpec) =>
      setModals((stack) => updateModalStack(stack, spec, true)),
    [],
  );
  const refreshSequence = useRef(0);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(
    null,
  );
  const toast = useCallback(
    (text: string, error = false) => setNotice({ text, error }),
    [],
  );
  const refresh = useCallback(async () => {
    const sequence = ++refreshSequence.current;
    try {
      const next = await api<Workspace>("/workspace");
      if (sequence === refreshSequence.current) {
        setData(next);
        setAccessError(null);
      }
    } catch (e) {
      if (sequence !== refreshSequence.current) return;
      if ([401, 403].includes((e as any).status)) {
        setAccessError(e);
        setModals([]);
      } else throw e;
    }
  }, [onLogout]);
  useEffect(() => {
    setModals([]);
  }, [data.user.id, data.user.role]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 4500);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    const reload = () => void refresh().catch(() => {});
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") reload();
    }, 30000);
    window.addEventListener("focus", reload);
    const stopWatchingSession = onSessionChange(reload);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", reload);
      stopWatchingSession();
    };
  }, [refresh]);
  useEffect(() => {
    if (!isNative) return;
    void syncNativeReminders(data).catch(console.error);
  }, [data]);
  useEffect(() => {
    if (!isNative) return;
    const resume = NativeApp.addListener("appStateChange", (state) => {
      if (state.isActive) void refresh().catch(() => {});
    });
    const notification = LocalNotifications.addListener(
      "localNotificationActionPerformed",
      (event) => {
        const taskId = event.notification.extra?.taskId;
        if (taskId) open({ kind: "task", id: taskId });
      },
    );
    return () => {
      void resume.then((h) => h.remove());
      void notification.then((h) => h.remove());
    };
  }, [refresh]);
  const mutate = async (
    path: string,
    body: any = {},
    method = "POST",
    message = "已保存",
  ) => {
    const value = await api(path, {
      method,
      body: body instanceof FormData ? body : JSON.stringify(body),
    });
    await refresh();
    if (message) toast(message);
    return value;
  };
  const logout = async () => {
    await api("/auth/logout", { method: "POST" });
    await clearNativeReminders().catch(console.error);
    onLogout();
  };
  return (
    <AppContext.Provider
      value={{
        data,
        accessError,
        refresh,
        mutate,
        modal,
        modalDepth: modals.length,
        open,
        push,
        toast,
        logout,
      }}
    >
      {children}
      {notice && (
        <div
          className={"oa-toast " + (notice.error ? "oa-toast-error" : "")}
          role="status"
        >
          <span>{notice.error ? "!" : "✓"}</span>
          {notice.text}
        </div>
      )}
    </AppContext.Provider>
  );
}
