import { useState } from "react";
import { Send, MessageSquare } from "lucide-react";
import { useApp } from "../context";
import { relativeTime } from "../api";
import { Avatar, Button } from "./ui";
export function Comments({
  projectId,
  entityType,
  entityId,
  versionId,
}: {
  projectId: string;
  entityType: "task" | "file";
  entityId: string;
  versionId?: string;
}) {
  const { data, mutate, toast } = useApp();
  const [body, setBody] = useState(""),
    [busy, setBusy] = useState(false);
  const comments = data.comments.filter(
    (c) =>
      c.entity_type === entityType &&
      c.entity_id === entityId &&
      (!versionId || !c.version_id || c.version_id === versionId),
  );
  const readOnly = ["archived", "completed", "cancelled"].includes(
    data.projects.find((p) => p.id === projectId)?.status || "",
  );
  return (
    <div className="comments">
      <div className="comment-list">
        {comments.map((c) => (
          <div className="comment" key={c.id}>
            <Avatar
              user={data.users.find((u) => u.id === c.author_id)}
              size={28}
            />
            <div>
              <div className="comment-header">
                <strong>
                  {data.users.find((u) => u.id === c.author_id)?.name}
                </strong>
                <time>{relativeTime(c.created_at)}</time>
              </div>
              <p>{c.body}</p>
              {c.version_id && (
                <small>
                  关联 V
                  {data.versions.find((v) => v.id === c.version_id)?.version}
                </small>
              )}
            </div>
          </div>
        ))}
        {!comments.length && (
          <p className="muted small comment-empty">
            <MessageSquare size={15} />
            还没有讨论，分享你的进展或问题。
          </p>
        )}
      </div>
      {!readOnly && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!body.trim()) return;
            setBusy(true);
            try {
              await mutate(
                `/projects/${projectId}/comments`,
                {
                  entity_type: entityType,
                  entity_id: entityId,
                  body,
                  version_id: versionId || null,
                },
                "POST",
                "评论已发布",
              );
              setBody("");
            } catch (e) {
              toast((e as Error).message, true);
            } finally {
              setBusy(false);
            }
          }}
        >
          <textarea
            aria-label="评论内容"
            placeholder="记录进展，或与团队讨论…"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={3}
            required
            maxLength={10000}
          />
          <div className="comment-compose-footer">
            <Button type="submit" disabled={busy || !body.trim()}>
              <Send size={13} />
              {busy ? "发送中" : "发布"}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
