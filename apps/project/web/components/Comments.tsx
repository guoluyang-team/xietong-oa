import { MessageSquare } from "lucide-react";
import { useState } from "react";
import { Form } from "../../../../packages/web/ui";
import { relativeTime } from "../api";
import { useApp } from "../context";
import { Avatar, Field } from "./ui";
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
  const { data, mutate } = useApp();
  const [body, setBody] = useState("");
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
        <Form
          inlineActions
          submit="发布"
          onSubmit={async () => {
            if (!body.trim()) throw new Error("请填写评论内容");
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
          }}
        >
          <Field label="评论内容" required>
            <textarea
              name="body"
              placeholder="记录进展，或与团队讨论…"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={3}
              required
              maxLength={10000}
            />
          </Field>
        </Form>
      )}
    </div>
  );
}
