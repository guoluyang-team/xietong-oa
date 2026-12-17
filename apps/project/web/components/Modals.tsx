import {
  ArrowRight,
  CheckCheck,
  FileText,
  FolderKanban,
  Plus,
  Search,
} from "lucide-react";
import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { ModalSpec } from "../../../../shared/workflow";
import { useApp } from "../context";
import { TemplateEditor } from "../pages/Templates";
import { FileDetail } from "./FileDetail";
import {
  FolderForm,
  NewProject,
  nullable,
  TaskForm,
  UploadForm,
  val,
} from "./Forms";
import { TaskDetail } from "./TaskDetail";
import {
  Avatar,
  Badge,
  Button,
  Empty,
  Field,
  FormModal,
  MemberSelect,
  Modal,
} from "./ui";
export function ModalHost() {
  const { modals } = useApp();
  return (
    <>
      {modals.map((modal, index) => (
        <ModalEntry
          key={[
            index,
            modal.kind,
            modal.id,
            modal.fileId,
            modal.projectId,
            modal.versionId,
            modal.templateId,
            modal.sourceVersionId,
          ].join(":")}
          spec={modal}
        />
      ))}
    </>
  );
}
function ModalEntry({ spec: m }: { spec: ModalSpec }) {
  const { modalDepth, open, data, mutate } = useApp();
  if (m.kind === "newProject") return <NewProject />;
  if (m.kind === "template")
    return (
      <TemplateEditor
        templateId={m.templateId}
        sourceVersionId={m.sourceVersionId}
      />
    );
  if (m.kind === "newTask" || m.kind === "editTask")
    return (
      <TaskForm projectId={m.projectId} id={m.id} description={m.description} />
    );
  if (m.kind === "task") return <TaskDetail key={m.id} id={m.id} />;
  if (m.kind === "file")
    return <FileDetail key={m.id} id={m.id} versionId={m.versionId} />;
  if (m.kind === "upload")
    return (
      <UploadForm
        projectId={m.projectId}
        folderId={m.folderId}
        fileId={m.fileId}
        taskId={m.taskId}
        single={m.single}
        onUploaded={m.onUploaded}
      />
    );
  if (m.kind === "folder")
    return <FolderForm projectId={m.projectId} id={m.id} />;
  if (m.kind === "search") return <SearchModal />;
  if (m.kind === "members") return <MembersModal projectId={m.projectId} />;
  if (m.kind === "editFile") return <EditFile id={m.id} />;
  if (m.kind === "taskStatus") {
    const t = data.tasks.find((t) => t.id === m.id)!;
    return (
      <FormModal
        title={m.status === "cancelled" ? "取消任务" : "退回任务修改"}
        subtitle={t.title}
        submitLabel="确认"
        onClose={() =>
          modalDepth > 1 || m.returnToBoard
            ? open(null)
            : open({ kind: "task", id: m.id })
        }
        onSubmit={async (f) => {
          await mutate(`/tasks/${m.id}/status`, {
            status: m.status,
            reason: val(f, "reason"),
          });
          modalDepth > 1 || m.returnToBoard
            ? open(null)
            : open({ kind: "task", id: m.id });
        }}
      >
        <Field
          label={m.status === "cancelled" ? "取消原因" : "修改意见"}
          required
        >
          <textarea name="reason" rows={4} required maxLength={3000} />
        </Field>
      </FormModal>
    );
  }
  if (m.kind === "blockTask") {
    const t = data.tasks.find((t) => t.id === m.id)!;
    return (
      <FormModal
        title={t.blocked ? "解除任务阻碍" : "标记任务受阻"}
        subtitle={t.title}
        onClose={() =>
          modalDepth > 1 ? open(null) : open({ kind: "task", id: m.id })
        }
        onSubmit={async (f) => {
          await mutate(`/tasks/${m.id}/block`, {
            blocked: !t.blocked,
            reason: val(f, "reason"),
          });
          modalDepth > 1 ? open(null) : open({ kind: "task", id: m.id });
        }}
      >
        <Field
          label={t.blocked ? "解决情况" : "阻碍原因与需要的协助"}
          required={!t.blocked}
        >
          <textarea
            name="reason"
            rows={4}
            required={!t.blocked}
            maxLength={3000}
          />
        </Field>
      </FormModal>
    );
  }
  if (m.kind === "projectStatus") {
    const p = data.projects.find((p) => p.id === m.projectId)!;
    const version = data.templates
      .flatMap((t) => t.versions)
      .find((v) => v.id === p.template_version_id)!;
    return (
      <FormModal
        title="调整项目状态"
        subtitle={p.name}
        onClose={() => open(null)}
        submitLabel="确认变更"
        onSubmit={async (f) => {
          await mutate(
            `/projects/${p.id}/status`,
            { status_id: val(f, "status_id") },
            "POST",
            "项目状态已更新",
          );
          open(null);
        }}
      >
        <Field label="项目状态" required>
          <select name="status_id" defaultValue={p.status_id} required>
            {version.statuses.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
      </FormModal>
    );
  }
  if (m.kind === "projectArchive") {
    const p = data.projects.find((p) => p.id === m.projectId)!;
    return (
      <FormModal
        title={m.archived ? "归档项目" : "取消归档"}
        subtitle={p.name}
        onClose={() => open(null)}
        onSubmit={async () => {
          await mutate(
            `/projects/${p.id}/archive`,
            { archived: m.archived },
            "POST",
            m.archived ? "项目已归档" : "已取消归档",
          );
          open(null);
        }}
      >
        <p>
          {m.archived
            ? "归档后仍可查看和导出项目资料。"
            : "取消归档后可在项目设置中调整状态。"}
        </p>
      </FormModal>
    );
  }
  if (m.kind === "trashFile") {
    const f = data.files.find((f) => f.id === m.id)!;
    return (
      <FormModal
        title="移入回收站"
        subtitle={f.name}
        submitLabel="移入回收站"
        onClose={() =>
          modalDepth > 1 ? open(null) : open({ kind: "file", id: f.id })
        }
        onSubmit={async () => {
          await mutate(
            `/files/${f.id}/trash`,
            { restore: false },
            "POST",
            "文件已移入回收站",
          );
          open(null);
          if (modalDepth > 1) open(null);
        }}
      >
        <p className="muted">文件及历史版本会保留，可以从回收站恢复。</p>
      </FormModal>
    );
  }
  if (m.kind === "removeMember")
    return (
      <FormModal
        title="移出成员并移交工作"
        subtitle="已完成的工作和历史记录会保留，未完成工作转交接手人。"
        onClose={() => open({ kind: "members", projectId: m.projectId })}
        submitLabel="移交并移出"
        onSubmit={async (f) => {
          await mutate(
            `/projects/${m.projectId}/members/${m.userId}`,
            { replacement_id: val(f, "replacement_id") },
            "DELETE",
            "工作已移交，成员已移出项目",
          );
          open({ kind: "members", projectId: m.projectId });
        }}
      >
        <MemberSelect
          projectId={m.projectId}
          name="replacement_id"
          label="工作接手人"
        />
      </FormModal>
    );
  if (m.kind === "activity") {
    const a = data.activities.find((a) => a.id === m.id);
    return (
      <Modal
        title={a?.action || "项目动态"}
        subtitle={
          data.users.find((u) => u.id === a?.actor_id)?.name +
          " · " +
          a?.created_at
        }
        onClose={() => open(null)}
      >
        <div>
          <p className="pre-wrap">{a?.detail}</p>
        </div>
      </Modal>
    );
  }
  return null;
}
function SearchModal() {
  const { data, open } = useApp();
  const [query, setQuery] = useState("");
  const navigate = useNavigate();
  const q = query.toLowerCase().trim();
  const groups = [
    {
      label: "项目",
      kind: "project",
      icon: FolderKanban,
      items: data.projects
        .filter((p) =>
          [p.name, p.code, p.organization].some((x) =>
            x.toLowerCase().includes(q),
          ),
        )
        .map((p) => ({ id: p.id, title: p.name, subtitle: p.code })),
    },
    {
      label: "任务",
      kind: "task",
      icon: CheckCheck,
      items: data.tasks
        .filter((t) => t.title.toLowerCase().includes(q))
        .map((t) => ({
          id: t.id,
          title: t.title,
          subtitle: data.projects.find((p) => p.id === t.project_id)?.name,
        })),
    },
    {
      label: "资料",
      kind: "file",
      icon: FileText,
      items: data.files
        .filter(
          (f) =>
            !f.deleted_at &&
            [f.name, f.tags].some((x) => x.toLowerCase().includes(q)),
        )
        .map((f) => ({
          id: f.id,
          title: f.name,
          subtitle: f.project_id
            ? data.projects.find((p) => p.id === f.project_id)?.name
            : "公共资料 · " +
              data.folders.find((x) => x.id === f.folder_id)?.name,
        })),
    },
  ];
  return (
    <Modal title="全局搜索" onClose={() => open(null)}>
      <div>
        <div className="search-input search-large">
          <Search size={19} />
          <input
            autoFocus
            placeholder="输入名称、编号或文件标签…"
            aria-label="全局搜索"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="search-results">
          {groups.map((g) => (
            <section key={g.kind}>
              <h3>
                {g.label} <span>{g.items.length}</span>
              </h3>
              {g.items.slice(0, 5).map((i) => (
                <button
                  key={i.id}
                  onClick={() => {
                    if (g.kind === "project") {
                      open(null);
                      navigate("/projects/" + i.id);
                    } else open({ kind: g.kind, id: i.id });
                  }}
                >
                  <g.icon size={18} />
                  <div>
                    <strong>{i.title}</strong>
                    <span>{i.subtitle}</span>
                  </div>
                  <ArrowRight size={15} />
                </button>
              ))}
            </section>
          ))}
          {groups.every((g) => !g.items.length) && (
            <Empty title="没有找到相关内容" description="换个关键词试试。" />
          )}
        </div>
      </div>
    </Modal>
  );
}
function EditFile({ id }: { id: string }) {
  const { data, mutate, open, modalDepth } = useApp();
  const f = data.files.find((f) => f.id === id)!;
  return (
    <FormModal
      title="整理文件"
      onClose={() => (modalDepth > 1 ? open(null) : open({ kind: "file", id }))}
      onSubmit={async (form) => {
        await mutate(
          "/files/" + id,
          {
            name: val(form, "name"),
            folder_id: val(form, "folder_id"),
            task_id: nullable(form, "task_id"),
            tags: val(form, "tags"),
            official: form.get("official") === "on",
          },
          "PATCH",
          "资料信息已保存",
        );
        if (modalDepth > 1) open(null);
        else open({ kind: "file", id });
      }}
    >
      <Field label="文件名称" hint="保留原文件扩展名。">
        <input name="name" defaultValue={f.name} required />
      </Field>
      <Field label="移动到目录" required>
        <select name="folder_id" defaultValue={f.folder_id} required>
          {data.folders
            .filter((x) => x.project_id === f.project_id && x.can_write)
            .map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
        </select>
      </Field>
      <Field label="关联任务">
        <select name="task_id" defaultValue={f.task_id || ""}>
          <option value="">不关联任务</option>
          {data.tasks
            .filter((t) => t.project_id === f.project_id)
            .map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
        </select>
      </Field>
      <Field label="标签" hint="多个标签用逗号分隔。">
        <input name="tags" defaultValue={f.tags} />
      </Field>
      <label className="checkbox-line">
        <input name="official" type="checkbox" defaultChecked={!!f.official} />
        标记为正式成果
      </label>
    </FormModal>
  );
}
function MembersModal({ projectId }: { projectId: string }) {
  const { data, open, mutate, toast } = useApp();
  const p = data.projects.find((p) => p.id === projectId)!;
  const ids = data.members
    .filter((m) => m.project_id === projectId)
    .map((m) => m.user_id);
  const [selected, setSelected] = useState(""),
    [owner, setOwner] = useState(p.owner_id),
    [busy, setBusy] = useState(false);
  const acting = useRef(false);
  return (
    <Modal
      title="项目成员"
      subtitle={p.name}
      onClose={() => open(null)}
      busy={busy}
    >
      <div>
        <div className="members-list modal-members">
          {data.users
            .filter((u) => ids.includes(u.id))
            .map((u) => (
              <div className="member-item" key={u.id}>
                <Avatar user={u} />
                <div>
                  <strong>{u.name}</strong>
                  <span>{u.title}</span>
                </div>
                {u.id === p.owner_id ? (
                  <Badge tone="green">负责人</Badge>
                ) : (
                  <button
                    className="text-link"
                    disabled={busy}
                    onClick={() =>
                      open({ kind: "removeMember", projectId, userId: u.id })
                    }
                  >
                    移交并移出
                  </button>
                )}
              </div>
            ))}
        </div>
        <div className="oa-field">
          <span>添加成员</span>
          <div className="inline-controls">
            <select
              aria-label="选择新成员"
              disabled={busy}
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
            >
              <option value="">请选择成员</option>
              {data.users
                .filter((u) => u.active && !ids.includes(u.id))
                .map((u) => (
                  <option value={u.id} key={u.id}>
                    {u.name}
                  </option>
                ))}
            </select>
            <Button
              disabled={!selected || busy}
              onClick={async () => {
                if (acting.current) return;
                acting.current = true;
                setBusy(true);
                try {
                  await mutate(
                    `/projects/${projectId}/members`,
                    { user_ids: [selected] },
                    "POST",
                    "成员已加入项目",
                  );
                  setSelected("");
                } catch (e) {
                  toast((e as Error).message, true);
                } finally {
                  acting.current = false;
                  setBusy(false);
                }
              }}
            >
              <Plus size={15} />
              添加
            </Button>
          </div>
        </div>
        <div className="oa-field">
          <span>移交项目负责人</span>
          <div className="inline-controls">
            <select
              aria-label="选择项目负责人"
              disabled={busy}
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
            >
              {data.users
                .filter((u) => u.active && ids.includes(u.id))
                .map((u) => (
                  <option value={u.id} key={u.id}>
                    {u.name}
                  </option>
                ))}
            </select>
            <Button
              variant="secondary"
              disabled={owner === p.owner_id || busy}
              onClick={async () => {
                if (acting.current) return;
                acting.current = true;
                setBusy(true);
                try {
                  await mutate(
                    `/projects/${projectId}/owner`,
                    { owner_id: owner },
                    "POST",
                    "项目负责人已移交",
                  );
                  open(null);
                } catch (e) {
                  toast((e as Error).message, true);
                } finally {
                  acting.current = false;
                  setBusy(false);
                }
              }}
            >
              移交
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
