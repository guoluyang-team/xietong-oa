import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  GripVertical,
  LayoutGrid,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  reconcileGroups,
  removeGroup,
  ungroupedId,
  type ApplicationGroup,
  type HomeLayout,
} from "../../../packages/contracts/application-layout";
import { currentTeamId, mutate } from "../../../packages/web/api";
import { moduleIcon } from "../../../packages/web/ModuleIcon";
import { Button, Empty, Field, Form, Modal } from "../../../packages/web/ui";
import { useHomeSorting } from "./useHomeSorting";
import "./home.css";

type Application = {
  id: string;
  name: string;
  description: string;
  color: string;
  icon: string;
  path: string;
};
type HomeData = {
  user: { name: string };
  modules: Application[];
  home_layout: HomeLayout;
  default_home_groups: ApplicationGroup[];
};
type Editor =
  | { kind: "create" }
  | { kind: "rename"; id: string }
  | { kind: "move"; id: string };
export function Home({
  data,
  refresh,
  toast,
  onLayoutSaved,
}: {
  data: HomeData;
  refresh: () => Promise<void>;
  toast: (message: string) => void;
  onLayoutSaved: (layout: HomeLayout) => void;
}) {
  const [draft, setDraft] = useState<HomeLayout | null>(null),
    [query, setQuery] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [conflict, setConflict] = useState(false),
    [announcement, setAnnouncement] = useState(""),
    [editor, setEditor] = useState<Editor | null>(null);
  const submitting = useRef(false);
  const layout = draft || data.home_layout;
  const groups = reconcileGroups(data.modules, layout.groups);
  const byId = new Map(data.modules.map((app) => [app.id, app]));
  const sorting = useHomeSorting(
    groups,
    (next) => setDraft({ ...layout, groups: next }),
    setAnnouncement,
  );
  const locked = busy || !!sorting.active;
  const availableIds = JSON.stringify(data.modules.map((app) => app.id).sort());
  const previousIds = useRef(availableIds);
  useEffect(() => {
    if (previousIds.current !== availableIds && draft) {
      setDraft({
        ...draft,
        groups: reconcileGroups(data.modules, draft.groups),
      });
      setAnnouncement("可用应用已更新，请核对布局后保存。");
    }
    previousIds.current = availableIds;
  }, [availableIds, data.modules, draft]);
  const dirty =
    !!draft &&
    JSON.stringify(draft.groups) !== JSON.stringify(data.home_layout.groups);
  useEffect(() => {
    if (!dirty && !busy) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty, busy]);
  async function save(next: ApplicationGroup[], leaveEditor: boolean) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    setConflict(false);
    try {
      const saved = (await mutate(
        "platform",
        `/teams/${currentTeamId}/home-layout`,
        { groups: next },
        "PUT",
        { "If-Match": String(layout.revision) },
      )) as HomeLayout;
      onLayoutSaved(saved);
      if (leaveEditor) setDraft(null);
      window.dispatchEvent(new Event("oa-applications-change"));
      if (leaveEditor) toast("个人布局已保存，仅对你在本团队生效");
    } catch (e) {
      setError((e as Error).message);
      setConflict((e as { status?: number }).status === 409);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  function groupName(name: string, id?: string) {
    if (
      groups.some(
        (group) =>
          group.id !== id &&
          group.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
      )
    )
      throw new Error("分组名称已存在");
    if (!name || name.length > 24) throw new Error("分组名称须为 1–24 个字符");
  }
  const search = query.trim().toLocaleLowerCase();
  const matches = groups
    .flatMap((group) =>
      group.applications.map((id) => ({
        app: byId.get(id)!,
        group: group.name,
      })),
    )
    .filter(({ app }) =>
      (app.name + " " + app.description).toLocaleLowerCase().includes(search),
    );
  const now = new Date();
  function tile(
    app: Application,
    group: ApplicationGroup,
    index: number,
    searchGroup?: string,
  ) {
    const Icon = moduleIcon(app.icon);
    const content = (
      <>
        <span
          className="home-app-icon"
          style={{ background: app.color + "12", color: app.color }}
        >
          <Icon size={28} strokeWidth={1.7} />
        </span>
        <span className="home-app-name">{app.name}</span>
        {searchGroup && (
          <span className="home-search-group">{searchGroup}</span>
        )}
        <span className="home-app-tooltip" role="tooltip">
          {app.name}
          <br />
          {app.description}
        </span>
      </>
    );
    return draft ? (
      <article
        key={app.id}
        data-app-id={app.id}
        className={
          "home-app-tile home-sort-card" +
          (sorting.active?.kind === "app" && sorting.active.id === app.id
            ? " home-drag-placeholder"
            : "")
        }
        aria-label={`${app.name}，${group.name}，第 ${index + 1} 位`}
      >
        <GripVertical
          className="home-drag-handle"
          size={16}
          aria-hidden="true"
        />
        {content}
        <button
          type="button"
          className="oa-icon home-app-arrange"
          disabled={locked}
          aria-label={`整理${app.name}`}
          title="移动与排序"
          onClick={() => setEditor({ kind: "move", id: app.id })}
        >
          <MoreHorizontal size={17} />
        </button>
      </article>
    ) : (
      <a
        key={app.id}
        className="home-app-tile"
        data-app-id={app.id}
        href={app.path}
        aria-label={app.name}
        aria-description={app.description}
      >
        {content}
      </a>
    );
  }
  return (
    <section
      className="home-workspace"
      data-submitting={busy ? "true" : undefined}
      aria-label="应用工作台"
    >
      <div className="home-greeting">
        <h1>
          {data.user.name}，
          {now.getHours() < 12
            ? "上午好"
            : now.getHours() < 18
              ? "下午好"
              : "晚上好"}
        </h1>
        <span>
          {now.toLocaleDateString("zh-CN", {
            month: "long",
            day: "numeric",
            weekday: "long",
          })}
        </span>
      </div>
      <div className="home-toolbar">
        <div className="home-app-heading">
          <h2>工作应用</h2>
          <span className="oa-muted">{data.modules.length} 个应用</span>
          {draft && <span className="home-edit-badge">正在调整个人布局</span>}
        </div>
        <div className="oa-actions">
          {draft ? (
            <>
              <Button
                secondary
                disabled={locked || groups.length >= 51}
                onClick={() => setEditor({ kind: "create" })}
              >
                <Plus size={16} />
                新建分组
              </Button>
              <Button
                secondary
                disabled={locked}
                onClick={() => {
                  sorting.change(data.default_home_groups, "group");
                  setAnnouncement("已恢复默认布局，保存后生效");
                }}
              >
                恢复默认
              </Button>
              <Button
                secondary
                disabled={locked}
                onClick={() => {
                  sorting.capture("group");
                  setDraft(null);
                  setError("");
                  setConflict(false);
                }}
              >
                取消
              </Button>
              <Button disabled={locked} onClick={() => void save(groups, true)}>
                {busy ? "正在保存…" : "保存布局"}
              </Button>
            </>
          ) : (
            <>
              <label className="oa-search home-search">
                <Search size={17} />
                <input
                  aria-label="搜索应用"
                  placeholder="搜索应用"
                  value={query}
                  maxLength={100}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {query && (
                  <button
                    className="oa-icon"
                    type="button"
                    aria-label="清除搜索"
                    onClick={() => setQuery("")}
                  >
                    <X size={16} />
                  </button>
                )}
              </label>
              <Button
                secondary
                disabled={busy}
                onClick={() => {
                  setDraft(data.home_layout);
                  setQuery("");
                  setError("");
                  setConflict(false);
                }}
              >
                <LayoutGrid size={16} />
                调整布局
              </Button>
            </>
          )}
        </div>
      </div>
      {draft && (
        <p className="home-sort-help oa-muted">
          拖动应用可排序或移入其他分组，拖动分组标题可调整分组顺序。按 Esc
          撤销本次拖动。
        </p>
      )}
      {error && (
        <div className="oa-error" role="alert">
          {error}
          {conflict && (
            <Button
              secondary
              disabled={busy}
              onClick={() =>
                void refresh().then(() => {
                  setDraft(null);
                  setError("");
                  setConflict(false);
                })
              }
            >
              放弃修改并重新加载
            </Button>
          )}
        </div>
      )}
      <div className="home-sort-announcement" role="status" aria-live="polite">
        {announcement}
      </div>
      {search ? (
        <div className="home-search-results">
          <p className="oa-muted">找到 {matches.length} 个应用</p>
          {matches.length ? (
            <div className="home-app-grid" aria-label="搜索结果">
              {matches.map(({ app, group }) => tile(app, groups[0], 0, group))}
            </div>
          ) : (
            <Empty>没有找到匹配的应用，试试应用名称或功能关键词</Empty>
          )}
        </div>
      ) : (
        <div
          ref={sorting.root}
          className={
            "home-groups" + (sorting.active ? " home-is-dragging" : "")
          }
          {...(draft && !busy && !editor ? sorting.handlers : {})}
        >
          {groups
            .filter((group) => draft || group.applications.length)
            .map((group, index) => (
              <section
                key={group.id}
                data-group-id={group.id}
                className={
                  "home-group" +
                  (sorting.active?.kind === "group" &&
                  sorting.active.id === group.id
                    ? " home-group-placeholder"
                    : "")
                }
                aria-label={`${group.name}分组`}
              >
                <div className="home-group-heading">
                  {draft ? (
                    <>
                      {group.id !== ungroupedId && (
                        <button
                          className="oa-icon home-group-grip"
                          type="button"
                          data-drag-group={group.id}
                          aria-label={`拖动${group.name}分组`}
                          title="拖动调整分组顺序"
                          disabled={locked}
                        >
                          <GripVertical size={18} />
                        </button>
                      )}
                      <h3>{group.name}</h3>
                    </>
                  ) : (
                    <button
                      className="home-group-toggle"
                      type="button"
                      aria-expanded={!group.collapsed}
                      aria-controls={`home-group-${group.id}`}
                      disabled={busy}
                      onClick={() =>
                        void save(
                          groups.map((item) =>
                            item.id === group.id
                              ? { ...item, collapsed: !item.collapsed }
                              : item,
                          ),
                          false,
                        )
                      }
                    >
                      {group.collapsed ? (
                        <ChevronRight size={17} />
                      ) : (
                        <ChevronDown size={17} />
                      )}
                      <h3>{group.name}</h3>
                    </button>
                  )}
                  <span className="home-group-count">
                    {group.applications.length}
                  </span>
                  {draft && group.id !== ungroupedId && (
                    <div className="home-group-actions">
                      <button
                        className="oa-icon"
                        disabled={locked || index === 0}
                        aria-label={`${group.name}分组上移`}
                        title="分组上移"
                        onClick={() => sorting.moveGroup(group.id, index - 1)}
                      >
                        <ArrowUp size={16} />
                      </button>
                      <button
                        className="oa-icon"
                        disabled={locked || index === groups.length - 2}
                        aria-label={`${group.name}分组下移`}
                        title="分组下移"
                        onClick={() => sorting.moveGroup(group.id, index + 1)}
                      >
                        <ArrowDown size={16} />
                      </button>
                      <button
                        className="oa-icon"
                        disabled={locked}
                        aria-label={`重命名${group.name}分组`}
                        title="重命名分组"
                        onClick={() =>
                          setEditor({ kind: "rename", id: group.id })
                        }
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        className="oa-icon"
                        disabled={locked}
                        aria-label={`删除${group.name}分组`}
                        title="删除分组，应用移至未分组"
                        onClick={() => {
                          sorting.change(
                            removeGroup(groups, group.id),
                            "group",
                          );
                          setAnnouncement(
                            "分组已删除，其中的应用已移至未分组；保存后生效",
                          );
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  )}
                </div>
                {(draft || !group.collapsed) && (
                  <div
                    id={`home-group-${group.id}`}
                    className={
                      "home-app-grid" +
                      (!group.applications.length ? " home-empty-group" : "")
                    }
                  >
                    {group.applications.map((id, index) =>
                      tile(byId.get(id)!, group, index),
                    )}
                    {!group.applications.length && <span>拖动应用到这里</span>}
                  </div>
                )}
              </section>
            ))}
        </div>
      )}
      {editor && (
        <Modal
          title={
            editor.kind === "create"
              ? "新建分组"
              : editor.kind === "rename"
                ? "重命名分组"
                : `整理${byId.get(editor.id)?.name || "应用"}`
          }
          onClose={() => setEditor(null)}
        >
          {editor.kind === "move" ? (
            <MoveApplication
              app={byId.get(editor.id)!}
              groups={groups}
              onMove={(group, index) => {
                sorting.moveApp(editor.id, group, index);
                setAnnouncement("应用位置已调整，保存布局后生效");
                setEditor(null);
              }}
              onCancel={() => setEditor(null)}
            />
          ) : (
            <Form
              submit="确定"
              onCancel={() => setEditor(null)}
              onSubmit={async (f) => {
                const name = String(f.get("name") || "").trim();
                groupName(
                  name,
                  editor.kind === "rename" ? editor.id : undefined,
                );
                const next =
                  editor.kind === "create"
                    ? [
                        ...groups.slice(0, -1),
                        {
                          id: crypto.randomUUID(),
                          name,
                          collapsed: false,
                          applications: [],
                        },
                        groups.at(-1)!,
                      ]
                    : groups.map((group) =>
                        group.id === editor.id ? { ...group, name } : group,
                      );
                sorting.change(next, "group");
                setEditor(null);
              }}
            >
              <Field label="分组名称" required>
                <input
                  name="name"
                  aria-label="分组名称"
                  autoFocus
                  required
                  maxLength={24}
                  defaultValue={
                    editor.kind === "rename"
                      ? groups.find((g) => g.id === editor.id)?.name
                      : ""
                  }
                  placeholder="例如：常用应用"
                />
              </Field>
            </Form>
          )}
        </Modal>
      )}
    </section>
  );
}
function MoveApplication({
  app,
  groups,
  onMove,
  onCancel,
}: {
  app: Application;
  groups: ApplicationGroup[];
  onMove: (group: string, index: number) => void;
  onCancel: () => void;
}) {
  const current = groups.find((group) => group.applications.includes(app.id))!;
  const [group, setGroup] = useState(current.id),
    [position, setPosition] = useState(current.applications.indexOf(app.id));
  const target = groups.find((item) => item.id === group)!;
  const length = target.applications.filter((id) => id !== app.id).length + 1;
  return (
    <Form
      submit="确定"
      onCancel={onCancel}
      onSubmit={async () => onMove(group, position)}
    >
      <Field label="所属分组">
        <select
          aria-label="所属分组"
          value={group}
          onChange={(e) => {
            setGroup(e.target.value);
            setPosition(0);
          }}
        >
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="位置">
        <div className="home-position-control">
          <Button
            secondary
            disabled={position === 0}
            onClick={() => setPosition(position - 1)}
            title="前移"
            aria-label="前移"
          >
            <ArrowLeft size={16} />
          </Button>
          <select
            aria-label="位置"
            value={position}
            onChange={(e) => setPosition(Number(e.target.value))}
          >
            {Array.from({ length }, (_, i) => (
              <option key={i} value={i}>
                第 {i + 1} 位
              </option>
            ))}
          </select>
          <Button
            secondary
            disabled={position === length - 1}
            onClick={() => setPosition(position + 1)}
            title="后移"
            aria-label="后移"
          >
            <ArrowRight size={16} />
          </Button>
        </div>
      </Field>
    </Form>
  );
}
