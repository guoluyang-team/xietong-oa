import { Camera, UploadCloud } from "lucide-react";
import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { today } from "../api";
import { useApp } from "../context";
import { priorities } from "../types";
import { Avatar, Button, Field, FormModal, MemberSelect } from "./ui";
const val = (f: FormData, key: string) => String(f.get(key) || "");
const nullable = (f: FormData, key: string) => val(f, key) || null;
const nextMonth = () => {
  const d = new Date();
  d.setDate(d.getDate() + 30);
  return d.toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
};
export function NewProject() {
  const { data, open, mutate } = useApp();
  const navigate = useNavigate();
  const [categoryId, setCategoryId] = useState(data.templates[0]?.id || "");
  const category = data.templates.find((t) => t.id === categoryId);
  const [versionId, setVersionId] = useState(category?.versions[0]?.id || "");
  const version = category?.versions.find((v) => v.id === versionId);
  const [owner, setOwner] = useState(data.user.id),
    [reviewer, setReviewer] = useState("");
  return (
    <FormModal
      title="创建新项目"
      wide
      onClose={() => open(null)}
      submitLabel="创建项目"
      onSubmit={async (f) => {
        if (!version) throw new Error("请先在模板中心创建项目类别与模板版本");
        const result = await mutate(
          "/projects",
          {
            name: val(f, "name"),
            template_version_id: version.id,
            description: val(f, "description"),
            organization: val(f, "organization"),
            owner_id: owner,
            ...(version.tasks.length ? { reviewer_id: reviewer } : {}),
            member_ids: f.getAll("member_ids"),
            start_date: val(f, "start_date"),
            due_date: val(f, "due_date"),
          },
          "POST",
          "项目已创建",
        );
        open(null);
        navigate("/projects/" + result.id);
      }}
    >
      {!data.templates.length && (
        <div className="info-box">
          {data.user.role === "admin" ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                open(null);
                navigate("/templates");
              }}
            >
              前往模板中心
            </Button>
          ) : (
            "请联系管理员创建项目模板。"
          )}
        </div>
      )}
      <div className="form-grid">
        <Field label="项目类别" required>
          <select
            required
            value={categoryId}
            onChange={(e) => {
              setCategoryId(e.target.value);
              setVersionId(
                data.templates.find((t) => t.id === e.target.value)?.versions[0]
                  ?.id || "",
              );
            }}
          >
            <option value="">请选择项目类别</option>
            {data.templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="模板版本" required>
          <select
            required
            value={versionId}
            onChange={(e) => setVersionId(e.target.value)}
          >
            <option value="">请选择模板版本</option>
            {category?.versions.map((v, i) => (
              <option key={v.id} value={v.id}>
                V{v.version_number}
                {i === 0 ? " · 最新版本" : ""}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {version && (
        <div className="project-template-preview">
          <div>
            <strong>
              {category?.name} · V{version.version_number}
            </strong>
            <span>{version.tasks.length} 项预置任务</span>
          </div>
          <div className="template-status-pills">
            {version.statuses.map((s) => (
              <span
                key={s.id}
                className="oa-badge"
                style={{ color: "var(--text)", background: s.color + "14" }}
              >
                <i style={{ background: s.color }} />
                {s.name}
              </span>
            ))}
          </div>
          {version.tasks.length > 0 && (
            <details>
              <summary>查看预置任务</summary>
              <ol>
                {version.tasks.map((t) => (
                  <li key={t.id}>{t.title}</li>
                ))}
              </ol>
            </details>
          )}
        </div>
      )}
      <Field label="项目名称" required>
        <input
          name="name"
          required
          maxLength={160}
          placeholder="输入项目名称"
        />
      </Field>
      <Field label="项目目标与工作范围">
        <textarea name="description" rows={3} maxLength={10000} />
      </Field>
      <Field label="客户 / 主管单位">
        <input name="organization" maxLength={160} />
      </Field>
      <div className="form-grid">
        <MemberSelect
          name="owner_id"
          value={owner}
          onChange={(v) => {
            setOwner(v);
            if (v === reviewer) setReviewer("");
          }}
        />
        {!!version?.tasks.length && (
          <MemberSelect
            name="reviewer_id"
            label="初始任务验收人"
            value={reviewer}
            onChange={setReviewer}
            exclude={owner}
          />
        )}
        <Field label="开始日期" required>
          <input
            name="start_date"
            type="date"
            defaultValue={today()}
            required
          />
        </Field>
        <Field label="计划结束日期" required>
          <input
            name="due_date"
            type="date"
            defaultValue={nextMonth()}
            required
          />
        </Field>
      </div>
      <div className="oa-field">
        <span className="oa-field-label">
          参与成员<small className="oa-field-requirement">选填</small>
        </span>
        <div className="member-checkboxes">
          {data.users
            .filter((u) => u.active)
            .map((u) => (
              <label key={u.id}>
                <input
                  type="checkbox"
                  name="member_ids"
                  value={u.id}
                  defaultChecked={u.id === data.user.id}
                />
                <Avatar user={u} size={25} />
                {u.name}
              </label>
            ))}
        </div>
      </div>
    </FormModal>
  );
}
export function TaskForm({
  projectId,
  id,
  description,
}: {
  projectId?: string;
  id?: string;
  description?: string;
}) {
  const { data, open, mutate, modalDepth } = useApp();
  const task = data.tasks.find((t) => t.id === id);
  const projects = data.projects.filter(
    (p) => !["archived", "completed", "cancelled"].includes(p.status),
  );
  const [pid, setPid] = useState(
    task?.project_id || projectId || projects[0]?.id || "",
  );
  const [owner, setOwner] = useState(task?.owner_id || "");
  const [reviewer, setReviewer] = useState(task?.reviewer_id || "");
  const [start, setStart] = useState(task?.start_date || today());
  const [due, setDue] = useState(task?.due_date || "");
  const datesChanged =
    task && (start !== task.start_date || due !== task.due_date);
  return (
    <FormModal
      title={task ? "编辑任务" : "新建任务"}
      wide
      onClose={() => open(null)}
      submitLabel={task ? "保存任务" : "创建任务"}
      onSubmit={async (f) => {
        if (!pid) throw new Error("请先创建一个可执行的项目");
        const body = {
          title: val(f, "title"),
          description: val(f, "description"),
          owner_id: val(f, "owner_id"),
          reviewer_id: val(f, "reviewer_id"),
          collaborator_ids: f.getAll("collaborator_ids"),
          priority: val(f, "priority"),
          start_date: val(f, "start_date"),
          due_date: val(f, "due_date"),
          ...(task ? { reason: val(f, "reason") } : {}),
        };
        if (
          !body.owner_id ||
          !body.reviewer_id ||
          !body.start_date ||
          !body.due_date
        )
          throw new Error("请指定负责人、验收人、开始日期和截止日期");
        if (body.owner_id === body.reviewer_id)
          throw new Error("负责人和验收人必须是不同的人");
        if (body.due_date < body.start_date)
          throw new Error("截止日期不能早于开始日期");
        const result = await mutate(
          task ? "/tasks/" + task.id : `/projects/${pid}/tasks`,
          body,
          task ? "PATCH" : "POST",
          task ? "任务已更新" : "任务已创建",
        );
        if (modalDepth > 1) open(null);
        else open({ kind: "task", id: task?.id || result.id });
      }}
    >
      <Field label="所属项目" required={!task && !projectId}>
        {task || projectId ? (
          <p className="oa-field-value">
            {data.projects.find((p) => p.id === pid)?.name || "—"}
          </p>
        ) : (
          <select
            value={pid}
            required
            onChange={(e) => {
              setPid(e.target.value);
              setOwner("");
              setReviewer("");
            }}
          >
            <option value="">请选择所属项目</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="任务名称" required>
        <input
          name="title"
          defaultValue={task?.title}
          placeholder="例如：完成样机精度测试"
          required
          maxLength={200}
        />
      </Field>
      <Field label="任务说明与完成标准">
        <textarea
          name="description"
          defaultValue={task?.description || description || ""}
          rows={4}
          placeholder="描述工作范围、输入资料和完成标准…"
          maxLength={20000}
        />
      </Field>
      <div className="form-grid" key={pid}>
        <MemberSelect
          name="owner_id"
          projectId={pid}
          value={owner}
          onChange={(value) => {
            setOwner(value);
            if (value === reviewer) setReviewer("");
          }}
        />
        <MemberSelect
          name="reviewer_id"
          label="验收人"
          projectId={pid}
          value={reviewer}
          onChange={setReviewer}
          exclude={owner}
        />
        <Field label="开始日期" required>
          <input
            name="start_date"
            type="date"
            value={start}
            required
            onChange={(e) => setStart(e.target.value)}
          />
        </Field>
        <Field label="截止日期" required>
          <input
            name="due_date"
            type="date"
            value={due}
            min={start}
            required
            onChange={(e) => setDue(e.target.value)}
          />
        </Field>
        <Field label="优先级">
          <select name="priority" defaultValue={task?.priority || "medium"}>
            {Object.entries(priorities).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <details
        className="form-advanced"
        open={
          data.collaborators.some((c) => c.task_id === id) ? true : undefined
        }
      >
        <summary>协作成员</summary>
        <div className="oa-field">
          <span className="oa-field-label">
            协作人<small className="oa-field-requirement">选填</small>
          </span>
          <div className="member-checkboxes" key={"members" + pid}>
            {data.users
              .filter(
                (u) =>
                  u.active &&
                  data.members.some(
                    (m) => m.project_id === pid && m.user_id === u.id,
                  ),
              )
              .map((u) => (
                <label key={u.id}>
                  <input
                    type="checkbox"
                    name="collaborator_ids"
                    value={u.id}
                    defaultChecked={data.collaborators.some(
                      (c) => c.task_id === id && c.user_id === u.id,
                    )}
                  />
                  <Avatar user={u} size={23} />
                  {u.name}
                </label>
              ))}
          </div>
        </div>
      </details>
      {datesChanged && (
        <Field label="计划日期调整原因" required>
          <input name="reason" required placeholder="请说明计划调整的原因" />
        </Field>
      )}
    </FormModal>
  );
}
export function UploadForm({
  projectId,
  folderId,
  fileId,
  taskId,
  single = false,
  onUploaded,
}: {
  projectId?: string;
  folderId?: string;
  fileId?: string;
  taskId?: string;
  single?: boolean;
  onUploaded?: (ids: string[]) => void;
}) {
  const { data, open, mutate, toast, modalDepth } = useApp();
  const file = data.files.find((f) => f.id === fileId);
  const projects = data.projects.filter(
    (p) => !["archived", "completed", "cancelled"].includes(p.status),
  );
  const [pid, setPid] = useState(
    file?.project_id || projectId || projects[0]?.id || "",
  );
  const [selected, setSelected] = useState<File[]>([]),
    [progress, setProgress] = useState("");
  const [uploaded, setUploaded] = useState<Set<string>>(new Set());
  const uploadedIds = useRef<string[]>([]);
  const folders = data.folders.filter(
    (f) => f.project_id === pid && f.can_write,
  );
  return (
    <FormModal
      title={file ? "上传新版本" : "上传项目资料"}
      onClose={() => open(null)}
      submitLabel={file ? "保存新版本" : "上传资料"}
      onSubmit={async (f) => {
        if (!selected.length) throw new Error("请选择要上传的文件");
        if (!pid || !val(f, "folder_id"))
          throw new Error("请选择有维护权限的资料目录");
        let done = 0;
        for (const source of selected) {
          const key = source.name + ":" + source.size;
          if (uploaded.has(key)) continue;
          if (source.size > 50 * 1024 * 1024)
            throw new Error(source.name + " 超过 50 MB");
          setProgress(
            `正在上传 ${++done} / ${selected.length}：${source.name}`,
          );
          const form = new FormData();
          form.append("file", source);
          form.append("folder_id", val(f, "folder_id"));
          form.append("note", val(f, "note"));
          if (fileId) form.append("file_id", fileId);
          if (val(f, "task_id")) form.append("task_id", val(f, "task_id"));
          const result = await mutate(
            `/projects/${pid}/files`,
            form,
            "POST",
            "",
          );
          uploadedIds.current.push(result.id);
          uploaded.add(key);
          setUploaded(new Set(uploaded));
        }
        toast(file ? "新版本已保存" : "资料已上传");
        onUploaded?.(uploadedIds.current);
        if (modalDepth > 1) open(null);
        else open(file ? { kind: "file", id: file.id } : null);
      }}
    >
      <Field label="所属项目" required={!file && !projectId}>
        {file || projectId ? (
          <p className="oa-field-value">
            {data.projects.find((p) => p.id === pid)?.name || "—"}
          </p>
        ) : (
          <select value={pid} required onChange={(e) => setPid(e.target.value)}>
            <option value="">请选择所属项目</option>
            {projects.map((p) => (
              <option value={p.id} key={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <div className="form-grid" key={pid}>
        <Field label="资料目录" required>
          <select
            name="folder_id"
            defaultValue={file?.folder_id || folderId || folders[0]?.id || ""}
            required
          >
            {folders
              .filter((f) => !file || file.folder_id === f.id)
              .map((f) => (
                <option value={f.id} key={f.id}>
                  {f.restricted ? "🔒 " : ""}
                  {f.name}
                </option>
              ))}
          </select>
        </Field>
        {
          <Field label="关联任务">
            <select name="task_id" defaultValue={taskId || file?.task_id || ""}>
              <option value="">暂不关联</option>
              {data.tasks
                .filter((t) => t.project_id === pid)
                .map((t) => (
                  <option value={t.id} key={t.id}>
                    {t.title}
                  </option>
                ))}
            </select>
          </Field>
        }
      </div>
      <label
        className="upload-dropzone"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const input =
            e.currentTarget.querySelector<HTMLInputElement>(
              'input[type="file"]',
            );
          if (!input || input.matches(":disabled")) return;
          input.files = e.dataTransfer.files;
          input.dispatchEvent(new Event("change", { bubbles: true }));
        }}
      >
        <UploadCloud size={35} />
        <strong>上传文件（必填）</strong>
        <span>点击选择，或将文件拖到这里</span>
        <span>
          {file
            ? "选择同格式的新版本文件"
            : single
              ? "单个文件最大 50 MB"
              : "单个文件最大 50 MB，单次最多 20 个文件"}
        </span>
        <input
          aria-label="选择上传文件"
          type="file"
          required={!selected.length}
          multiple={!file && !single}
          onChange={(e) => {
            setSelected(
              Array.from(e.target.files || []).slice(
                0,
                file || single ? 1 : 20,
              ),
            );
            setUploaded(new Set());
            uploadedIds.current = [];
          }}
        />
      </label>
      {!file && (
        <label className="oa-button secondary camera-upload">
          <Camera size={16} />
          拍摄现场照片
          <input
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(e) => {
              setSelected(Array.from(e.target.files || []));
              setUploaded(new Set());
              uploadedIds.current = [];
            }}
          />
        </label>
      )}
      {selected.length > 0 && (
        <div className="selected-files">
          {selected.map((f, i) => (
            <div key={i}>
              <span>{f.name}</span>
              <small>
                {uploaded.has(f.name + ":" + f.size)
                  ? "已上传"
                  : (f.size / 1024).toFixed(1) + " KB"}
              </small>
            </div>
          ))}
        </div>
      )}
      <Field label="版本说明">
        <textarea
          name="note"
          rows={2}
          placeholder="这次上传有哪些新增或修改？"
          maxLength={500}
        />
      </Field>
      {progress && (
        <p className="small green-text" role="status">
          {progress}
        </p>
      )}
    </FormModal>
  );
}
export function FolderForm({
  projectId,
  id,
}: {
  projectId: string;
  id?: string;
}) {
  const { data, open, mutate } = useApp();
  const folder = data.folders.find((f) => f.id === id);
  const [restricted, setRestricted] = useState(!!folder?.restricted);
  const p = data.projects.find((p) => p.id === projectId)!;
  const manage = p.owner_id === data.user.id || data.user.role !== "member";
  return (
    <FormModal
      title={folder ? "目录与访问权限" : "新建资料目录"}
      onClose={() => open(null)}
      onSubmit={async (f) => {
        await mutate(
          folder ? `/folders/${folder.id}` : `/projects/${projectId}/folders`,
          { name: val(f, "name"), restricted, user_ids: f.getAll("user_ids") },
          folder ? "PATCH" : "POST",
          "目录已保存",
        );
        open(null);
      }}
    >
      <Field label="目录名称" required>
        <input
          name="name"
          defaultValue={folder?.name}
          required
          maxLength={120}
        />
      </Field>
      {manage && (
        <label className="checkbox-line">
          <input
            type="checkbox"
            checked={restricted}
            onChange={(e) => setRestricted(e.target.checked)}
          />
          <div>
            <strong>限制目录访问</strong>
            <p>仅指定成员、项目负责人、项目管理员和项目管理者可访问</p>
          </div>
        </label>
      )}
      {restricted && (
        <div className="member-checkboxes">
          {data.users
            .filter(
              (u) =>
                u.active &&
                data.members.some(
                  (m) => m.project_id === projectId && m.user_id === u.id,
                ),
            )
            .map((u) => (
              <label key={u.id}>
                <input
                  name="user_ids"
                  type="checkbox"
                  value={u.id}
                  defaultChecked={data.folderMembers.some(
                    (m) => m.folder_id === id && m.user_id === u.id,
                  )}
                />
                <Avatar user={u} size={25} />
                {u.name}
              </label>
            ))}
        </div>
      )}
    </FormModal>
  );
}
export { nullable, val };
