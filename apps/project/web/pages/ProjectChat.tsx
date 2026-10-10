import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowDown,
  ArrowUpRight,
  FileText,
  FolderOpen,
  MessageSquare,
  Paperclip,
  Search,
  Send,
  Upload,
  X,
} from "lucide-react";
import { api } from "../api";
import { useApp } from "../context";
import { Avatar, Button, Empty, Modal } from "../components/ui";
import type { Project } from "../types";

type Message = {
  id: string;
  sequence: number;
  author_id: string;
  body: string;
  created_at: string;
  attachment: { id?: string; name?: string; unavailable?: boolean } | null;
};
type Page = { messages: Message[]; hasMore: boolean };

export default function ProjectChat({
  project,
  readOnly,
}: {
  project: Project;
  readOnly: boolean;
}) {
  const { data, open, refresh } = useApp();
  const [messages, setMessages] = useState<Message[]>([]);
  const [body, setBody] = useState("");
  const [attachmentId, setAttachmentId] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [older, setOlder] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [sending, setSending] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [sendError, setSendError] = useState("");
  const [newMessages, setNewMessages] = useState(false);
  const [accessLost, setAccessLost] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const latest = useRef(0);
  const initialized = useRef(false);
  const alive = useRef(true);
  const atBottom = useRef(true);
  const scroll = useRef<{
    bottom?: boolean;
    height?: number;
    top?: number;
  } | null>(null);
  const retry = useRef<() => void>(() => {});
  const sendLock = useRef(false);
  const pending = useRef<{
    id: string;
    body: string;
    attachment_id: string | null;
  } | null>(null);
  const refreshRef = useRef(refresh);
  const requestedFiles = useRef(new Set<string>());
  refreshRef.current = refresh;
  const path = `/projects/${project.id}/chat`;
  const files = data.files.filter(
    (f) => f.project_id === project.id && !f.deleted_at,
  );
  const selected = files.find((f) => f.id === attachmentId);
  const locked = readOnly || accessLost;

  useEffect(() => {
    const missing = messages
      .flatMap((m) => (m.attachment?.id ? [m.attachment.id] : []))
      .filter(
        (id) =>
          !data.files.some((f) => f.id === id) &&
          !requestedFiles.current.has(id),
      );
    if (missing.length) {
      missing.forEach((id) => requestedFiles.current.add(id));
      void refreshRef.current().catch(() => {});
    }
  }, [messages, data.files]);

  function merge(incoming: Message[]) {
    if (!incoming.length) return;
    setMessages((current) => {
      const map = new Map(current.map((m) => [m.id, m]));
      for (const message of incoming) map.set(message.id, message);
      return [...map.values()].sort((a, b) => a.sequence - b.sequence);
    });
  }

  useEffect(() => {
    alive.current = true;
    const controller = new AbortController();
    let fetching = false;
    async function sync() {
      if (fetching || controller.signal.aborted || document.hidden) return;
      fetching = true;
      try {
        let more = true;
        while (more && !controller.signal.aborted) {
          const initial = !initialized.current;
          const page = await api<Page>(
            path + (initialized.current ? `?after=${latest.current}` : ""),
            { signal: controller.signal },
          );
          if (controller.signal.aborted) return;
          if (initial) setHasMore(page.hasMore);
          if (page.messages.length) {
            if (initial || atBottom.current) scroll.current = { bottom: true };
            else if (page.messages.some((m) => m.author_id !== data.user.id))
              setNewMessages(true);
          }
          merge(page.messages);
          if (page.messages.length)
            latest.current = page.messages.at(-1)!.sequence;
          initialized.current = true;
          // The initial page is the latest 50; subsequent pages catch up from the cursor.
          more = !initial && page.hasMore;
        }
        setLoadError("");
        setAccessLost(false);
      } catch (error) {
        if (controller.signal.aborted) return;
        const e = error as Error & { status?: number };
        if ([401, 403, 404].includes(e.status || 0)) {
          setAccessLost(true);
          setMessages([]);
          initialized.current = false;
          latest.current = 0;
          void refreshRef.current().catch(() => {});
        }
        setLoadError(e.message);
      } finally {
        fetching = false;
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    retry.current = () => void sync();
    void sync();
    const timer = window.setInterval(() => void sync(), 4000);
    document.addEventListener("visibilitychange", sync);
    return () => {
      alive.current = false;
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [path, data.user.id]);

  useLayoutEffect(() => {
    const element = log.current;
    if (!element || !scroll.current) return;
    if (scroll.current.bottom) {
      element.scrollTop = element.scrollHeight;
      atBottom.current = true;
      setNewMessages(false);
    } else if (scroll.current.height !== undefined) {
      element.scrollTop =
        (scroll.current.top || 0) +
        element.scrollHeight -
        scroll.current.height;
    }
    scroll.current = null;
  }, [messages]);

  useEffect(() => {
    const element = log.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      if (atBottom.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  async function loadOlder() {
    if (older || !messages.length) return;
    setOlder(true);
    try {
      const page = await api<Page>(`${path}?before=${messages[0].sequence}`);
      if (!alive.current) return;
      scroll.current = {
        height: log.current?.scrollHeight,
        top: log.current?.scrollTop,
      };
      merge(page.messages);
      setHasMore(page.hasMore);
      setLoadError("");
    } catch (error) {
      if (alive.current) setLoadError((error as Error).message);
    } finally {
      if (alive.current) setOlder(false);
    }
  }

  async function send() {
    if (
      loading ||
      sendLock.current ||
      locked ||
      (attachmentId && !selected) ||
      (!body.trim() && !attachmentId)
    )
      return;
    sendLock.current = true;
    setSending(true);
    setSendError("");
    const payload = { body: body.trim(), attachment_id: attachmentId };
    if (
      !pending.current ||
      pending.current.body !== payload.body ||
      pending.current.attachment_id !== attachmentId
    )
      pending.current = { id: crypto.randomUUID(), ...payload };
    try {
      const message = await api<Message>(path, {
        method: "POST",
        body: JSON.stringify(pending.current),
      });
      if (!alive.current) return;
      scroll.current = { bottom: true };
      merge([message]);
      setBody("");
      setAttachmentId(null);
      pending.current = null;
      // Do not advance the polling cursor here: other members may have sent intervening messages.
      retry.current();
    } catch (error) {
      if (alive.current) setSendError((error as Error).message);
    } finally {
      sendLock.current = false;
      if (alive.current) {
        setSending(false);
        requestAnimationFrame(() => input.current?.focus());
      }
    }
  }

  return (
    <section className="project-chat panel" aria-label="项目聊天">
      <header className="chat-header">
        <div>
          <MessageSquare size={19} />
          <h2>项目聊天</h2>
          <span>
            {data.members.filter((m) => m.project_id === project.id).length}{" "}
            位成员
          </span>
        </div>
        <Link className="text-link" to="?tab=files">
          项目资料 <ArrowUpRight size={15} />
        </Link>
      </header>
      {loadError && (
        <div className="chat-error" role="alert">
          <span>{loadError}</span>
          <button className="text-button" onClick={() => retry.current()}>
            重试
          </button>
        </div>
      )}
      <div
        className="chat-history"
        ref={log}
        role="log"
        aria-label="聊天消息"
        aria-live="polite"
        aria-relevant="additions"
        tabIndex={0}
        onScroll={() => {
          const e = log.current!;
          atBottom.current = e.scrollHeight - e.scrollTop - e.clientHeight < 70;
          if (atBottom.current) setNewMessages(false);
        }}
      >
        {hasMore && (
          <button
            className="chat-load-older text-button"
            disabled={older}
            onClick={loadOlder}
          >
            {older ? "加载中…" : "查看更早的消息"}
          </button>
        )}
        {loading ? (
          <div className="chat-empty muted">正在加载消息…</div>
        ) : !messages.length && !loadError ? (
          <div className="chat-empty">
            <MessageSquare size={30} />
            <strong>暂无消息</strong>
          </div>
        ) : null}
        {messages.map((m, index) => {
          const author = data.users.find((u) => u.id === m.author_id);
          const own = m.author_id === data.user.id;
          const date = m.created_at.slice(0, 10);
          const file = m.attachment?.id
            ? files.find((f) => f.id === m.attachment?.id)
            : undefined;
          return (
            <Fragment key={m.id}>
              {(index === 0 ||
                date !== messages[index - 1].created_at.slice(0, 10)) && (
                <div className="chat-date">
                  <span>{date.replaceAll("-", "/")}</span>
                </div>
              )}
              <article className={`chat-message ${own ? "own" : ""}`}>
                <Avatar user={author} size={32} />
                <div className="chat-message-content">
                  <div className="chat-message-meta">
                    <strong>{own ? "我" : author?.name || "原项目成员"}</strong>
                    <time dateTime={m.created_at.replace(" ", "T") + "+08:00"}>
                      {m.created_at.slice(11, 16)}
                    </time>
                  </div>
                  <div className="chat-bubble">
                    {m.body && <p>{m.body}</p>}
                    {m.attachment &&
                      (file ? (
                        <button
                          type="button"
                          className="chat-file"
                          onClick={() => open({ kind: "file", id: file.id })}
                        >
                          <FileText size={23} />
                          <span>
                            <strong>{file.name}</strong>
                            <small>项目资料</small>
                          </span>
                          <ArrowUpRight size={16} />
                        </button>
                      ) : (
                        <div className="chat-file unavailable">
                          <FileText size={21} />
                          <span>文件已移除或无权访问</span>
                        </div>
                      ))}
                  </div>
                </div>
              </article>
            </Fragment>
          );
        })}
      </div>
      {newMessages && (
        <button
          className="chat-new-messages"
          onClick={() => {
            if (log.current) log.current.scrollTop = log.current.scrollHeight;
            atBottom.current = true;
            setNewMessages(false);
          }}
        >
          <ArrowDown size={14} />
          有新消息
        </button>
      )}
      {locked ? (
        <div className="chat-readonly">
          {accessLost ? "当前无法访问项目聊天" : "项目已结束，聊天记录可查看"}
        </div>
      ) : (
        <form
          className="chat-composer"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          {attachmentId && (
            <div className="chat-attachment-draft">
              <FileText size={17} />
              <span>{selected?.name || "所选资料已不可用，请重新选择"}</span>
              <button
                type="button"
                className="icon-button"
                aria-label="移除待发送资料"
                disabled={sending}
                onClick={() => setAttachmentId(null)}
              >
                <X size={15} />
              </button>
            </div>
          )}
          <textarea
            ref={input}
            aria-label="聊天内容"
            placeholder="发送消息…"
            value={body}
            maxLength={10000}
            rows={2}
            disabled={sending}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                e.keyCode !== 229 &&
                window.matchMedia("(pointer: fine)").matches
              ) {
                e.preventDefault();
                void send();
              }
            }}
          />
          {sendError && (
            <div className="chat-send-error" role="alert">
              {sendError}
            </div>
          )}
          <div className="chat-composer-actions">
            <Button
              variant="ghost"
              type="button"
              disabled={sending}
              onClick={() => {
                setSearch("");
                setPicker(true);
              }}
            >
              <Paperclip size={17} />
              分享资料
            </Button>
            <span className="chat-keyboard-hint">
              Enter 发送 · Shift + Enter 换行
            </span>
            <Button
              type="submit"
              disabled={
                sending ||
                loading ||
                (!body.trim() && !attachmentId) ||
                (!!attachmentId && !selected)
              }
            >
              <Send size={15} />
              {sending ? "发送中…" : "发送"}
            </Button>
          </div>
        </form>
      )}
      {picker && (
        <Modal title="分享项目资料" onClose={() => setPicker(false)}>
          <div className="chat-file-picker">
            <div className="chat-file-picker-toolbar">
              <label className="chat-file-search">
                <Search size={17} />
                <input
                  aria-label="搜索项目资料"
                  placeholder="搜索文件名称"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </label>
              <Button
                variant="secondary"
                onClick={() => {
                  setPicker(false);
                  open({
                    kind: "upload",
                    projectId: project.id,
                    folderId: data.folders.find(
                      (f) =>
                        f.project_id === project.id &&
                        f.can_write &&
                        !f.restricted,
                    )?.id,
                    single: true,
                    onUploaded: (ids: string[]) => {
                      if (alive.current && ids[0]) setAttachmentId(ids[0]);
                    },
                  });
                }}
              >
                <Upload size={16} />
                上传资料
              </Button>
            </div>
            <div className="chat-file-options">
              {files
                .filter((f) =>
                  f.name.toLowerCase().includes(search.trim().toLowerCase()),
                )
                .map((f) => (
                  <button
                    className="chat-file-option"
                    key={f.id}
                    onClick={() => {
                      setAttachmentId(f.id);
                      setPicker(false);
                      input.current?.focus();
                    }}
                  >
                    <FileText size={23} />
                    <span>
                      <strong>{f.name}</strong>
                      <small>
                        <FolderOpen size={12} />
                        {data.folders.find(
                          (folder) => folder.id === f.folder_id,
                        )?.restricted
                          ? "受限 · "
                          : ""}
                        {
                          data.folders.find(
                            (folder) => folder.id === f.folder_id,
                          )?.name
                        }
                      </small>
                    </span>
                    <ArrowUpRight size={16} />
                  </button>
                ))}
            </div>
            {!files.filter((f) =>
              f.name.toLowerCase().includes(search.trim().toLowerCase()),
            ).length && (
              <Empty title={search ? "未找到相关资料" : "暂无项目资料"} />
            )}
          </div>
        </Modal>
      )}
    </section>
  );
}
