import { SectionNav } from "../../../packages/web/AppShell";
import React, { useState, useEffect } from "react";
import { Plus, Search, Pin, Bell, FileText, Upload, X } from "lucide-react";
import {
  useModule,
  ModuleFrame,
  Button,
  Field,
  Form,
  Modal,
  Badge,
  Empty,
  PeopleChecks,
  Download,
} from "../../../packages/web/ui";
import {
  api,
  mutate,
  dateLabel,
  bytes,
  native,
} from "../../../packages/web/api";
import "../../../packages/web/styles.css";
const labels: Record<string, string> = {
  draft: "草稿",
  published: "已发布",
  withdrawn: "已撤回",
};
export default function App() {
  const state = useModule("notices"),
    { data, act } = state;
  const [tab, setTab] = useState("all"),
    [query, setQuery] = useState(""),
    [detail, setDetail] = useState<any>(null),
    [edit, setEdit] = useState<any>(undefined),
    [error, setError] = useState(""),
    [confirm, setConfirm] = useState("");
  useEffect(() => {
    setTab("all");
    setDetail(null);
    setEdit(undefined);
    setConfirm("");
  }, [data?.user.id, data?.user.role]);
  const publisher = ["admin", "publisher"].includes(data?.user.role);
  const open = async (id: string) => {
    setError("");
    try {
      const n = await api("notices", "/notices/" + id);
      setDetail(n);
      if (n.status === "published" && !n.read_at) {
        await act(
          "/notices/" + id + "/read",
          { revision: n.revision },
          "POST",
          "",
        );
        setDetail(await api("notices", "/notices/" + id));
      }
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    const id = new URLSearchParams(
      native ? location.hash.split("?")[1] : location.search,
    ).get("id");
    if (id && data) void open(id);
  }, [!!data]);
  const notices = (data?.notices || []).filter(
    (n: any) =>
      (tab === "manage" ? n.can_manage : n.status === "published") &&
      (tab !== "unread" || !n.read_at) &&
      (n.title + n.excerpt).toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <ModuleFrame
      module="notices"
      state={state}
      actions={
        publisher && (
          <Button onClick={() => setEdit(null)}>
            <Plus size={16} />
            新建公告
          </Button>
        )
      }
    >
      {data && (
        <>
          <SectionNav
            label="公告导航"
            value={tab}
            onChange={setTab}
            items={[
              { id: "all", label: "全部公告" },
              {
                id: "unread",
                label: "未读公告",
                count: data.notices.filter(
                  (n: any) => n.status === "published" && !n.read_at,
                ).length,
              },
              ...(publisher ? [{ id: "manage", label: "发布管理" }] : []),
            ]}
          />
          <div className="oa-toolbar">
            <div className="oa-search">
              <Search size={16} />
              <input
                aria-label="搜索公告"
                placeholder="搜索公告标题、内容"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>
          {error && (
            <div className="oa-error" role="alert">
              {error}
            </div>
          )}
          <div className="oa-notice-list">
            {notices.map((n: any) => (
              <article
                tabIndex={0}
                role="button"
                aria-label={n.title}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void open(n.id);
                }}
                className="oa-notice-card"
                key={n.id}
                onClick={() => void open(n.id)}
              >
                <div className="oa-inline">
                  {!!n.pinned && (
                    <Badge tone="amber">
                      <Pin size={10} /> 置顶
                    </Badge>
                  )}
                  {tab === "manage" && (
                    <Badge
                      tone={n.status === "published" ? "green" : "neutral"}
                    >
                      {labels[n.status]}
                    </Badge>
                  )}
                  {!n.read_at && n.status === "published" && (
                    <span className="unread-dot" />
                  )}
                </div>
                <h2>{n.title}</h2>
                <p>{n.excerpt}</p>
                <footer>
                  <span>{dateLabel(n.published_at || n.created_at)}</span>
                  <span>{n.audience === "all" ? "全体成员" : "指定成员"}</span>
                  <span>
                    {n.status === "published"
                      ? n.read_at
                        ? "已读"
                        : "未读"
                      : ""}
                  </span>
                </footer>
              </article>
            ))}
          </div>
          {!notices.length && (
            <div className="oa-panel">
              <Empty>暂无{tab === "unread" ? "未读" : ""}公告</Empty>
            </div>
          )}
        </>
      )}
      {detail && (
        <Modal title="公告详情" wide onClose={() => setDetail(null)}>
          <div className="oa-inline" style={{ marginBottom: 15 }}>
            <Badge tone={detail.status === "published" ? "green" : "neutral"}>
              {labels[detail.status]}
            </Badge>
            {!!detail.pinned && <Badge tone="amber">置顶</Badge>}
            <small>{dateLabel(detail.published_at || detail.created_at)}</small>
          </div>
          <h2 style={{ fontSize: 23, marginBottom: 24 }}>{detail.title}</h2>
          <div className="oa-prose">{detail.body}</div>
          {detail.attachments.length > 0 && (
            <>
              <h3 className="oa-section-title">附件</h3>
              {detail.attachments.map((f: any) => (
                <div key={f.id} className="oa-file-line">
                  <FileText size={19} />
                  <div>
                    <Download
                      module="notices"
                      path={"/attachments/" + f.id + "/content?download=1"}
                      name={f.name}
                    />
                    <small>{bytes(f.size)}</small>
                  </div>
                </div>
              ))}
            </>
          )}
          {detail.can_manage && detail.status === "published" && (
            <>
              <h3 className="oa-section-title">
                阅读情况{" "}
                <Badge>
                  {
                    detail.audience_users.filter((u: any) =>
                      detail.readers.some((r: any) => r.user_id === u.id),
                    ).length
                  }{" "}
                  / {detail.audience_users.length}
                </Badge>
              </h3>
              <div className="oa-people-checks">
                {detail.audience_users.map((u: any) => (
                  <span
                    key={u.id}
                    className="oa-inline"
                    style={{ padding: 8, fontSize: 12 }}
                  >
                    {u.name}
                    <Badge
                      tone={
                        detail.readers.some((r: any) => r.user_id === u.id)
                          ? "green"
                          : "neutral"
                      }
                    >
                      {detail.readers.some((r: any) => r.user_id === u.id)
                        ? "已读"
                        : "未读"}
                    </Badge>
                  </span>
                ))}
              </div>
            </>
          )}
          {detail.can_manage && (
            <footer className="oa-form-actions">
              {detail.status === "published" ? (
                <Button secondary onClick={() => setConfirm("withdraw")}>
                  撤回公告
                </Button>
              ) : (
                <>
                  <Button
                    secondary
                    onClick={() => {
                      setEdit(detail);
                      setDetail(null);
                    }}
                  >
                    编辑
                  </Button>
                  <Button onClick={() => setConfirm("publish")}>
                    发布公告
                  </Button>
                </>
              )}
            </footer>
          )}
        </Modal>
      )}
      {confirm && detail && (
        <Modal
          title={confirm === "publish" ? "发布公告" : "撤回公告"}
          onClose={() => setConfirm("")}
        >
          <p>
            {confirm === "publish" ? "向所选阅读范围发布" : "撤回"}「
            {detail.title}」？
          </p>
          <Form
            submit={confirm === "publish" ? "确认发布" : "确认撤回"}
            onCancel={() => setConfirm("")}
            onSubmit={async () => {
              await act("/notices/" + detail.id + "/" + confirm);
              setConfirm("");
              await open(detail.id);
            }}
          >
            <></>
          </Form>
        </Modal>
      )}
      {edit !== undefined && (
        <Editor
          state={state}
          notice={edit}
          close={() => setEdit(undefined)}
          saved={async (id) => {
            setEdit(undefined);
            await open(id);
          }}
        />
      )}
    </ModuleFrame>
  );
}
function Editor({
  state,
  notice,
  close,
  saved,
}: {
  state: any;
  notice: any;
  close: () => void;
  saved: (id: string) => Promise<void>;
}) {
  const [audience, setAudience] = useState(notice?.audience || "all"),
    [people, setPeople] = useState<string[]>(notice?.user_ids || []),
    [attachments, setAttachments] = useState<any[]>(notice?.attachments || []),
    [fileError, setFileError] = useState(""),
    [draftId, setDraftId] = useState(notice?.id || "");
  const [uploadedFiles] = useState(() => new Set<string>());
  return (
    <Modal title={notice ? "编辑公告" : "新建公告"} wide onClose={close}>
      <Form
        submit="保存草稿"
        onCancel={close}
        onSubmit={async (f) => {
          const payload = {
            title: f.get("title"),
            body: f.get("body"),
            audience,
            user_ids: people,
            pinned: !!f.get("pinned"),
          };
          const n = await state.act(
            draftId ? "/notices/" + draftId : "/notices",
            payload,
            draftId ? "PATCH" : "POST",
          );
          const nid = draftId || n.id;
          setDraftId(nid);
          for (const file of f.getAll("attachments") as File[])
            if (
              file.size &&
              !uploadedFiles.has(
                `${file.name}:${file.size}:${file.lastModified}`,
              )
            ) {
              const form = new FormData();
              form.set("file", file);
              await state.act("/notices/" + nid + "/attachments", form);
              uploadedFiles.add(
                `${file.name}:${file.size}:${file.lastModified}`,
              );
            }
          await saved(nid);
        }}
      >
        <Field label="公告标题">
          <input
            name="title"
            defaultValue={notice?.title}
            maxLength={160}
            required
          />
        </Field>
        <Field label="公告内容">
          <textarea
            name="body"
            defaultValue={notice?.body}
            maxLength={30000}
            required
            rows={9}
          />
        </Field>
        <div className="oa-grid">
          <Field label="阅读范围">
            <select
              value={audience}
              onChange={(e) => setAudience(e.target.value)}
            >
              <option value="all">所有公告模块成员</option>
              <option value="selected">指定成员</option>
            </select>
          </Field>
          <label className="oa-check">
            <input
              name="pinned"
              type="checkbox"
              defaultChecked={!!notice?.pinned}
            />
            置顶公告
          </label>
        </div>
        {audience === "selected" && (
          <PeopleChecks
            users={state.data.users}
            selected={people}
            onChange={setPeople}
          />
        )}
        <h3 className="oa-section-title">附件</h3>
        {attachments.map((f) => (
          <div className="oa-file-line" key={f.id}>
            <FileText size={17} />
            <div>{f.name}</div>
            <button
              className="oa-icon"
              type="button"
              aria-label={"移除" + f.name}
              onClick={async () => {
                try {
                  await state.act("/attachments/" + f.id, {}, "DELETE");
                  setAttachments((old) => old.filter((x) => x.id !== f.id));
                } catch (e) {
                  setFileError((e as Error).message);
                }
              }}
            >
              <X size={15} />
            </button>
          </div>
        ))}
        <div className="oa-upload">
          <input
            name="attachments"
            type="file"
            multiple
            aria-label="添加公告附件"
          />
        </div>
        {fileError && <div className="oa-error">{fileError}</div>}
      </Form>
    </Modal>
  );
}
