import {
  ArrowDown,
  ArrowUp,
  CheckCheck,
  Copy,
  FolderKanban,
  LockKeyhole,
  Plus,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Button,
  Empty,
  Field,
  FormModal,
  PageHeader,
  PanelTitle,
} from "../components/ui";
import { useApp } from "../context";
import { priorities, statusKinds, type TemplateStatus } from "../types";
const colors = [
  "#2563eb",
  "#0d9488",
  "#7c3aed",
  "#d97706",
  "#dc2626",
  "#475569",
];
export default function Templates() {
  const { data, open } = useApp();
  const [params, setParams] = useSearchParams();
  const selected =
    data.templates.find((t) => t.id === params.get("category")) ||
    data.templates[0];
  const version =
    selected?.versions.find((v) => v.id === params.get("version")) ||
    selected?.versions[0];
  const [query, setQuery] = useState("");
  if (data.user.role !== "admin")
    return (
      <Empty
        title="模板中心仅向项目管理员开放"
        description="项目成员可以在新建项目时选择模板。"
      />
    );
  return (
    <>
      <PageHeader
        title="模板中心"
        actions={
          <Button onClick={() => open({ kind: "template" })}>
            <Plus size={16} />
            新建项目类别
          </Button>
        }
      />
      <div className="template-center-layout">
        <section className="template-category-list panel">
          <div className="template-category-search">
            <input
              aria-label="搜索项目类别"
              placeholder="搜索项目类别…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {data.templates
            .filter((t) => t.name.includes(query.trim()))
            .map((t) => (
              <button
                key={t.id}
                className={
                  "template-category-item " +
                  (t.id === selected?.id ? "selected" : "")
                }
                aria-pressed={t.id === selected?.id}
                onClick={() =>
                  setParams({ category: t.id, version: t.versions[0].id })
                }
              >
                <span
                  className="template-category-icon"
                  style={{
                    background: t.versions[0].color + "12",
                    color: t.versions[0].color,
                  }}
                >
                  <FolderKanban size={21} />
                </span>
                <span>
                  <strong>{t.name}</strong>
                  <small>
                    {t.versions.length} 个版本 · {t.versions[0].tasks.length}{" "}
                    项预置任务
                  </small>
                </span>
                <b>V{t.versions[0].version_number}</b>
              </button>
            ))}
          {!!data.templates.length &&
            !data.templates.some((t) => t.name.includes(query.trim())) && (
              <p className="muted template-no-match">没有匹配的项目类别</p>
            )}
        </section>
        {selected && version ? (
          <section className="template-version-detail panel">
            <header className="template-version-header">
              <div>
                <span className="eyebrow">项目模板</span>
                <h2>{selected.name}</h2>
                <p>{version.description || ""}</p>
              </div>
              <Button
                variant="secondary"
                onClick={() =>
                  open({
                    kind: "template",
                    templateId: selected.id,
                    sourceVersionId: version.id,
                  })
                }
              >
                <Copy size={15} />
                创建新版
              </Button>
            </header>
            <div className="template-version-toolbar">
              <Field label="查看版本" optional={false}>
                <select
                  aria-label="查看模板版本"
                  value={version.id}
                  onChange={(e) =>
                    setParams({
                      category: selected.id,
                      version: e.target.value,
                    })
                  }
                >
                  {selected.versions.map((v, i) => (
                    <option key={v.id} value={v.id}>
                      V{v.version_number}
                      {i === 0 ? " · 最新版本" : ""}
                    </option>
                  ))}
                </select>
              </Field>
              <span className="template-locked">
                <LockKeyhole size={14} />
                版本已锁定
              </span>
              <time>{version.created_at.slice(0, 10)}</time>
            </div>
            {version.notes && (
              <p className="template-version-notes">{version.notes}</p>
            )}
            <section className="template-definition">
              <PanelTitle title="项目状态" count={version.statuses.length} />
              <div className="template-status-list">
                {version.statuses.map((s, i) => (
                  <div key={s.id}>
                    <span className="template-position">{i + 1}</span>
                    <span
                      className="oa-badge"
                      style={{
                        color: "var(--text)",
                        background: s.color + "14",
                      }}
                    >
                      <i style={{ background: s.color }} />
                      {s.name}
                    </span>
                    <small>
                      {statusKinds[s.kind]}
                      {i === 0 ? " · 初始状态" : ""}
                    </small>
                  </div>
                ))}
              </div>
            </section>
            <section className="template-definition">
              <PanelTitle title="预置任务" count={version.tasks.length} />
              <div className="template-preset-list">
                {version.tasks.map((t, i) => (
                  <div key={t.id}>
                    <span className="template-position">{i + 1}</span>
                    <div>
                      <strong>{t.title}</strong>
                      {t.description && <p>{t.description}</p>}
                    </div>
                    <span className="muted small">
                      {priorities[t.priority]}
                    </span>
                  </div>
                ))}
                {!version.tasks.length && (
                  <p className="muted">无预置任务，可在项目中添加任务。</p>
                )}
              </div>
            </section>
            <footer className="template-version-footer">
              <span>
                创建人：
                {data.users.find((u) => u.id === version.created_by)?.name}
              </span>
              <span>
                {
                  data.projects.filter(
                    (p) => p.template_version_id === version.id,
                  ).length
                }{" "}
                个项目使用此版本
              </span>
            </footer>
          </section>
        ) : (
          <section className="panel">
            <Empty
              title="创建第一个项目类别"
              description="配置预置任务和项目状态，保存为第一个模板版本。"
              action={
                <Button onClick={() => open({ kind: "template" })}>
                  <Plus size={16} />
                  新建项目类别
                </Button>
              }
            />
          </section>
        )}
      </div>
    </>
  );
}
function reorder<T>(items: T[], index: number, step: number) {
  const result = [...items];
  [result[index], result[index + step]] = [result[index + step], result[index]];
  return result;
}
type StatusDraft = {
  key: string;
  name: string;
  kind: TemplateStatus["kind"];
  color: string;
};
type TaskDraft = {
  key: string;
  title: string;
  description: string;
  priority: string;
};
export function TemplateEditor({
  templateId,
  sourceVersionId,
}: {
  templateId?: string;
  sourceVersionId?: string;
}) {
  const { data, open, mutate } = useApp(),
    navigate = useNavigate();
  const category = data.templates.find((t) => t.id === templateId);
  const source =
    category?.versions.find((v) => v.id === sourceVersionId) ||
    category?.versions[0];
  const nextVersion = (category?.versions[0]?.version_number || 0) + 1;
  const [name, setName] = useState(category?.name || ""),
    [color, setColor] = useState(source?.color || colors[0]);
  const [statuses, setStatuses] = useState<StatusDraft[]>(() =>
    (
      source?.statuses || [
        { name: "进行中", kind: "active" as const, color: colors[0] },
        { name: "已完成", kind: "completed" as const, color: colors[1] },
        { name: "已取消", kind: "cancelled" as const, color: colors[5] },
      ]
    ).map((s) => ({ ...s, key: crypto.randomUUID() })),
  );
  const [tasks, setTasks] = useState<TaskDraft[]>(() =>
    (source?.tasks || []).map((t) => ({ ...t, key: crypto.randomUUID() })),
  );
  if (data.user.role !== "admin") return null;
  const setStatus = (key: string, changes: Partial<StatusDraft>) =>
    setStatuses((items) =>
      items.map((s) => (s.key === key ? { ...s, ...changes } : s)),
    );
  const setTask = (key: string, changes: Partial<TaskDraft>) =>
    setTasks((items) =>
      items.map((t) => (t.key === key ? { ...t, ...changes } : t)),
    );
  return (
    <FormModal
      title={category ? `${category.name} · 创建新版` : "新建项目类别"}
      wide
      onClose={() => open(null)}
      submitLabel={`创建 V${nextVersion}`}
      onSubmit={async (f) => {
        const payload = {
          color,
          description: String(f.get("description") || ""),
          notes: String(f.get("notes") || ""),
          statuses: statuses.map((s) => ({
            name: s.name,
            kind: s.kind,
            color: s.color,
          })),
          tasks: tasks.map((t) => ({
            title: t.title,
            description: t.description,
            priority: t.priority,
          })),
        };
        const result = await mutate(
          category ? `/templates/${category.id}/versions` : "/templates",
          category ? payload : { name, ...payload },
          "POST",
          `模板 V${nextVersion} 已创建`,
        );
        open(null);
        navigate(
          `/templates?category=${result.template_id}&version=${result.id}`,
        );
      }}
    >
      <div className="form-grid">
        <Field label="项目类别" required>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            readOnly={!!category}
            required
            maxLength={80}
            placeholder="例如：投标项目"
          />
        </Field>
        <Field label="标识颜色">
          <input
            className="template-color-input"
            type="color"
            value={color}
            onChange={(e) => setColor(e.target.value)}
          />
        </Field>
      </div>
      <Field label="类别说明">
        <textarea
          name="description"
          rows={2}
          defaultValue={source?.description}
          maxLength={2000}
        />
      </Field>
      <Field label="版本说明">
        <input
          name="notes"
          maxLength={1000}
          placeholder={category ? "简要说明本版调整内容" : "可填写版本用途"}
        />
      </Field>
      <section className="template-editor-section">
        <div className="template-editor-heading">
          <h3>项目状态</h3>
          <Button
            type="button"
            variant="secondary"
            disabled={statuses.length >= 20}
            onClick={() =>
              setStatuses([
                ...statuses,
                {
                  key: crypto.randomUUID(),
                  name: "",
                  kind: "active",
                  color: colors[0],
                },
              ])
            }
          >
            <Plus size={14} />
            添加状态
          </Button>
        </div>
        <p className="field-hint">
          第一个状态用于新项目；已完成与已取消状态下项目只读。
        </p>
        <div className="template-status-editor">
          {statuses.map((s, i) => (
            <div className="template-status-edit-row" key={s.key}>
              <Field label={`状态 ${i + 1} 名称`} required>
                <input
                  value={s.name}
                  onChange={(e) => setStatus(s.key, { name: e.target.value })}
                  required
                  maxLength={40}
                />
              </Field>
              <Field label={`状态 ${i + 1} 归类`}>
                <select
                  value={s.kind}
                  onChange={(e) =>
                    setStatus(s.key, {
                      kind: e.target.value as TemplateStatus["kind"],
                    })
                  }
                >
                  {Object.entries(statusKinds).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={`状态 ${i + 1} 颜色`}>
                <input
                  className="template-color-input"
                  type="color"
                  value={s.color}
                  onChange={(e) => setStatus(s.key, { color: e.target.value })}
                />
              </Field>
              <div className="template-row-actions">
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`上移状态 ${i + 1}`}
                  disabled={i === 0}
                  onClick={() => setStatuses(reorder(statuses, i, -1))}
                >
                  <ArrowUp size={15} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`下移状态 ${i + 1}`}
                  disabled={i === statuses.length - 1}
                  onClick={() => setStatuses(reorder(statuses, i, 1))}
                >
                  <ArrowDown size={15} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`删除状态 ${i + 1}`}
                  disabled={statuses.length <= 2}
                  onClick={() =>
                    setStatuses(statuses.filter((x) => x.key !== s.key))
                  }
                >
                  <Trash2 size={15} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
      <section className="template-editor-section">
        <div className="template-editor-heading">
          <h3>预置任务</h3>
          <Button
            type="button"
            variant="secondary"
            disabled={tasks.length >= 100}
            onClick={() =>
              setTasks([
                ...tasks,
                {
                  key: crypto.randomUUID(),
                  title: "",
                  description: "",
                  priority: "medium",
                },
              ])
            }
          >
            <Plus size={14} />
            添加预置任务
          </Button>
        </div>
        {!tasks.length && (
          <div className="template-editor-empty">
            <CheckCheck size={20} />
            <span>按需添加项目创建时自动生成的任务</span>
          </div>
        )}
        {tasks.map((t, i) => (
          <div className="template-task-edit-row" key={t.key}>
            <div className="template-task-inputs">
              <Field label={`预置任务 ${i + 1}`} required>
                <input
                  required
                  value={t.title}
                  maxLength={200}
                  onChange={(e) => setTask(t.key, { title: e.target.value })}
                />
              </Field>
              <Field label={`任务 ${i + 1} 优先级`}>
                <select
                  value={t.priority}
                  onChange={(e) => setTask(t.key, { priority: e.target.value })}
                >
                  {Object.entries(priorities).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label={`任务 ${i + 1} 完成标准`}>
              <textarea
                value={t.description}
                rows={2}
                maxLength={20000}
                onChange={(e) =>
                  setTask(t.key, { description: e.target.value })
                }
              />
            </Field>
            <div className="template-row-actions">
              <button
                type="button"
                className="icon-btn"
                aria-label={`上移任务 ${i + 1}`}
                disabled={i === 0}
                onClick={() => setTasks(reorder(tasks, i, -1))}
              >
                <ArrowUp size={15} />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={`下移任务 ${i + 1}`}
                disabled={i === tasks.length - 1}
                onClick={() => setTasks(reorder(tasks, i, 1))}
              >
                <ArrowDown size={15} />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={`删除任务 ${i + 1}`}
                onClick={() => setTasks(tasks.filter((x) => x.key !== t.key))}
              >
                <Trash2 size={15} />
              </button>
            </div>
          </div>
        ))}
      </section>
      <p className="template-seal-note">
        <LockKeyhole size={14} />
        创建后此版本将锁定，后续调整需创建新版。
      </p>
    </FormModal>
  );
}
