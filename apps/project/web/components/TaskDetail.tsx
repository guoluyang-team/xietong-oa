import {
  AlertTriangle,
  ArrowLeft,
  CalendarDays,
  Check,
  Flag,
  Pencil,
  Send,
  Trash2,
  Upload,
} from "lucide-react";
import { useRef, useState } from "react";
import { DialogActions, Form } from "../../../../packages/web/ui";
import { dateLabel, overdue } from "../api";
import { useApp } from "../context";
import { FileIcon } from "../pages/Files";
import { priorities } from "../types";
import { Comments } from "./Comments";
import {
  Avatar,
  Badge,
  Button,
  Empty,
  Modal,
  Progress,
  StatusBadge,
} from "./ui";
export function TaskDetail({ id }: { id: string }) {
  const { data, open, push, mutate, toast } = useApp();
  const [item, setItem] = useState(""),
    [busy, setBusy] = useState(false);
  const acting = useRef(false);
  const t = data.tasks.find((t) => t.id === id);
  if (!t)
    return (
      <Modal title="任务不可用" onClose={() => open(null)}>
        <Empty title="任务不存在或无权访问" />
      </Modal>
    );
  const p = data.projects.find((p) => p.id === t.project_id)!;
  const readOnly = ["archived", "completed", "cancelled"].includes(p.status);
  const checklist = data.checklist.filter((c) => c.task_id === t.id),
    done = checklist.filter((c) => c.done).length;
  const editable =
    !readOnly && !["done", "cancelled", "review"].includes(t.status);
  const canReview = t.reviewer_id === data.user.id;
  const files = data.files.filter((f) => f.task_id === t.id && !f.deleted_at);
  const runAction = async (operation: () => Promise<unknown>) => {
    if (acting.current) throw new Error("操作正在处理中，请稍后再试");
    acting.current = true;
    setBusy(true);
    try {
      await operation();
    } finally {
      acting.current = false;
      setBusy(false);
    }
  };
  const action = async (status: string) => {
    try {
      await runAction(() =>
        mutate(`/tasks/${t.id}/status`, { status }, "POST", "任务状态已更新"),
      );
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  return (
    <Modal
      title={t.title}
      subtitle={p.name}
      onClose={() => open(null)}
      wide
      busy={busy}
    >
      <div className="task-detail-top">
        <StatusBadge status={t.status} />
        <Badge
          tone={
            t.priority === "urgent"
              ? "red"
              : t.priority === "high"
                ? "amber"
                : "gray"
          }
        >
          <Flag size={12} />
          {priorities[t.priority]}
        </Badge>
        {!!t.blocked && <Badge tone="red">任务受阻</Badge>}
        <div className="spacer" />
        {!readOnly && !["done", "cancelled", "review"].includes(t.status) && (
          <button
            className="text-link"
            disabled={busy}
            onClick={() => push({ kind: "editTask", id: t.id })}
          >
            <Pencil size={14} />
            编辑任务
          </button>
        )}
      </div>
      <div className="detail-columns">
        <div className="detail-main">
          <h3 className="detail-section-title">任务说明</h3>
          <p className="task-description">
            {t.description || "尚未填写任务说明。"}
          </p>
          {!!t.blocked && (
            <div className="risk-box">
              <AlertTriangle size={17} />
              <div>
                <strong>当前阻碍</strong>
                <p>{t.blocked_reason}</p>
              </div>
            </div>
          )}
          <div className="detail-section-heading">
            <h3>检查清单</h3>
            <span>
              {done}/{checklist.length}
            </span>
          </div>
          {checklist.length > 0 && (
            <Progress value={(done / checklist.length) * 100} />
          )}
          <div className="checklist">
            {checklist.map((c) => (
              <div className="checklist-item" key={c.id}>
                <label className={c.done ? "completed" : ""}>
                  <input
                    type="checkbox"
                    checked={!!c.done}
                    disabled={!editable || busy}
                    onChange={async (e) => {
                      const checked = e.target.checked;
                      try {
                        await runAction(() =>
                          mutate(
                            "/checklist/" + c.id,
                            { done: checked },
                            "PATCH",
                            "",
                          ),
                        );
                      } catch (e) {
                        toast((e as Error).message, true);
                      }
                    }}
                  />
                  <span>{c.title}</span>
                </label>
                {editable && (
                  <button
                    className="icon-btn"
                    aria-label={"移除检查项" + c.title}
                    disabled={busy}
                    onClick={async () => {
                      try {
                        await runAction(() =>
                          mutate("/checklist/" + c.id, {}, "DELETE", ""),
                        );
                      } catch (e) {
                        toast((e as Error).message, true);
                      }
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            ))}
          </div>
          {editable && (
            <div className="checklist-compose">
              <Form
                inlineActions
                submit="添加"
                onSubmit={async () => {
                  if (!item.trim()) throw new Error("请填写检查项内容");
                  await runAction(() =>
                    mutate(
                      `/tasks/${t.id}/checklist`,
                      { title: item },
                      "POST",
                      "",
                    ),
                  );
                  setItem("");
                }}
              >
                <input
                  name="title"
                  aria-label="检查项内容（必填）"
                  placeholder="添加检查项（必填）…"
                  value={item}
                  onChange={(e) => setItem(e.target.value)}
                  required
                  maxLength={200}
                />
              </Form>
            </div>
          )}
          <div className="detail-section-heading">
            <h3>
              关联资料 <span className="count">{files.length}</span>
            </h3>
            {!readOnly && (
              <button
                className="text-link"
                disabled={busy}
                onClick={() =>
                  push({ kind: "upload", projectId: p.id, taskId: t.id })
                }
              >
                <Upload size={13} />
                上传
              </button>
            )}
          </div>
          {files.map((f) => (
            <button
              className="attachment-row"
              key={f.id}
              disabled={busy}
              onClick={() => push({ kind: "file", id: f.id })}
            >
              <FileIcon name={f.name} size={17} />
              <span>{f.name}</span>
              <Badge>
                V{data.versions.find((v) => v.file_id === f.id)?.version}
              </Badge>
            </button>
          ))}
          <h3 className="detail-section-title">讨论与进展</h3>
          <Comments projectId={p.id} entityType="task" entityId={t.id} />
        </div>
        <aside className="detail-aside">
          <div className="property">
            <label>负责人</label>
            <div className="person">
              <Avatar user={data.users.find((u) => u.id === t.owner_id)} />
              <span>{data.users.find((u) => u.id === t.owner_id)?.name}</span>
            </div>
          </div>
          <div className="property">
            <label>验收人</label>
            <div className="person">
              <Avatar user={data.users.find((u) => u.id === t.reviewer_id)} />
              <span>
                {data.users.find((u) => u.id === t.reviewer_id)?.name}
              </span>
            </div>
          </div>
          <div className="property">
            <label>协作成员</label>
            <div className="collaborator-list">
              {data.collaborators
                .filter((c) => c.task_id === id)
                .map((c) => (
                  <div className="person" key={c.user_id}>
                    <Avatar
                      user={data.users.find((u) => u.id === c.user_id)}
                      size={26}
                    />
                    {data.users.find((u) => u.id === c.user_id)?.name}
                  </div>
                ))}
              {!data.collaborators.some((c) => c.task_id === id) && (
                <span className="muted">暂无协作人</span>
              )}
            </div>
          </div>
          <div className="property">
            <label>计划时间</label>
            <p>
              <CalendarDays size={14} />
              {dateLabel(t.start_date)} — {dateLabel(t.due_date)}
            </p>
            {overdue(t) && <Badge tone="red">已超过计划日期</Badge>}
          </div>
          {!readOnly && (t.status !== "review" || canReview) && (
            <DialogActions>
              {t.status === "todo" && (
                <Button disabled={busy} onClick={() => void action("doing")}>
                  开始任务 <ArrowLeft size={14} style={{ rotate: "180deg" }} />
                </Button>
              )}
              {t.status === "doing" && (
                <Button disabled={busy} onClick={() => void action("review")}>
                  <Send size={15} />
                  提交验收
                </Button>
              )}
              {t.status === "review" && canReview && (
                <>
                  <Button disabled={busy} onClick={() => void action("done")}>
                    <Check size={16} />
                    验收通过
                  </Button>
                  <Button
                    variant="danger"
                    disabled={busy}
                    onClick={() =>
                      push({ kind: "taskStatus", id: t.id, status: "doing" })
                    }
                  >
                    退回修改
                  </Button>
                </>
              )}
              {["done", "cancelled"].includes(t.status) && (
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void action("todo")}
                >
                  重新打开
                </Button>
              )}
              {editable && (
                <>
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => push({ kind: "blockTask", id: t.id })}
                  >
                    <AlertTriangle size={14} />
                    {t.blocked ? "解除阻碍" : "标记受阻"}
                  </Button>
                  <button
                    className="oa-button danger"
                    disabled={busy}
                    onClick={() =>
                      push({
                        kind: "taskStatus",
                        id: t.id,
                        status: "cancelled",
                      })
                    }
                  >
                    取消任务
                  </button>
                </>
              )}
            </DialogActions>
          )}
        </aside>
      </div>
    </Modal>
  );
}
