import React, { useState, useEffect } from "react";
import {
  Folder,
  FolderLock,
  Plus,
  Upload,
  Search,
  FileText,
  Trash2,
  Settings2,
  MoreHorizontal,
  Download as DownloadIcon,
  History,
  Star,
  RotateCcw,
} from "lucide-react";
import {
  useModule,
  ModuleFrame,
  Button,
  Field,
  Form,
  Modal,
  Badge,
  Empty,
  FilePreview,
  Download,
} from "../../../packages/web/ui";
import { bytes, dateLabel } from "../../../packages/web/api";
import "../../../packages/web/styles.css";
export default function App() {
  const state = useModule("library"),
    { data, act } = state;
  const [folder, setFolder] = useState("all"),
    [query, setQuery] = useState(""),
    [modal, setModal] = useState<any>(null),
    [selectedVersion, setSelectedVersion] = useState("");
  useEffect(() => {
    setModal(null);
    setFolder("all");
    setSelectedVersion("");
  }, [data?.user.id, data?.user.role]);
  const admin = data?.user.role === "admin",
    folders = data?.folders || [],
    writable = folders.filter((f: any) => f.can_write);
  const files = (data?.files || []).filter(
    (f: any) =>
      (folder === "trash" ? !!f.deleted_at : !f.deleted_at) &&
      (folder === "all" || folder === "trash" || f.folder_id === folder) &&
      (f.name + f.tags).toLowerCase().includes(query.toLowerCase()),
  );
  const activeFolder = folders.find((f: any) => f.id === folder),
    detail =
      modal?.kind === "detail"
        ? data?.files.find((f: any) => f.id === modal.id)
        : null;
  const versions = detail
      ? data.versions.filter((v: any) => v.file_id === detail.id)
      : [],
    version =
      versions.find((v: any) => v.id === selectedVersion) || versions[0];
  const canWrite =
    detail && folders.find((f: any) => f.id === detail.folder_id)?.can_write;
  const open = (m: any) => {
    setSelectedVersion("");
    setModal(m);
  };
  return (
    <ModuleFrame
      module="library"
      state={state}
      actions={
        <>
          {admin && (
            <Button secondary onClick={() => open({ kind: "folder" })}>
              <Plus size={16} />
              新建目录
            </Button>
          )}
          {writable.length > 0 && (
            <Button onClick={() => open({ kind: "upload" })}>
              <Upload size={16} />
              上传资料
            </Button>
          )}
        </>
      }
    >
      {data && (
        <div className="oa-library-layout">
          <aside className="oa-panel oa-folder-nav">
            <button
              className={folder === "all" ? "active" : ""}
              onClick={() => setFolder("all")}
            >
              <FileText size={17} />
              全部资料
              <span className="oa-count">
                {data.files.filter((f: any) => !f.deleted_at).length}
              </span>
            </button>
            <h3>资料目录</h3>
            {folders.map((f: any) => (
              <button
                key={f.id}
                className={folder === f.id ? "active" : ""}
                onClick={() => setFolder(f.id)}
              >
                {f.restricted ? <FolderLock size={16} /> : <Folder size={16} />}
                <span>{f.name}</span>
                <span className="oa-count">
                  {
                    data.files.filter(
                      (x: any) => x.folder_id === f.id && !x.deleted_at,
                    ).length
                  }
                </span>
              </button>
            ))}
            {writable.length > 0 && (
              <button
                className={folder === "trash" ? "active" : ""}
                onClick={() => setFolder("trash")}
              >
                <Trash2 size={16} />
                回收站
              </button>
            )}
          </aside>
          <section>
            <div className="oa-toolbar">
              <div className="oa-search">
                <Search size={16} />
                <input
                  aria-label="搜索资料"
                  placeholder="搜索文件名、标签"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <div style={{ marginLeft: "auto" }}>
                {activeFolder && admin && (
                  <Button
                    secondary
                    onClick={() =>
                      open({ kind: "folder", id: activeFolder.id })
                    }
                  >
                    <Settings2 size={15} />
                    目录权限
                  </Button>
                )}
              </div>
            </div>
            <div className="oa-panel">
              <div className="oa-panel-heading">
                <h3>
                  {activeFolder?.name ||
                    (folder === "trash" ? "回收站" : "全部资料")}
                </h3>
                <small>{files.length} 份文件</small>
              </div>
              {files.length ? (
                <div className="oa-table-wrap">
                  <table className="oa-table">
                    <thead>
                      <tr>
                        <th>文件名称</th>
                        <th>目录</th>
                        <th>版本</th>
                        <th>更新日期</th>
                        <th>大小</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {files.map((f: any) => {
                        const v = data.versions.find(
                          (v: any) => v.file_id === f.id,
                        );
                        return (
                          <tr key={f.id}>
                            <td>
                              <button
                                className="oa-text-link"
                                style={{ color: "#26364e" }}
                                onClick={() =>
                                  open({
                                    kind: f.deleted_at ? "trash" : "detail",
                                    id: f.id,
                                  })
                                }
                              >
                                <FileText
                                  size={20}
                                  style={{ color: "#7892b4", marginRight: 8 }}
                                />
                                <div>
                                  <strong>{f.name}</strong>
                                  {f.tags && (
                                    <span className="oa-sub">{f.tags}</span>
                                  )}
                                </div>
                              </button>
                              {!!f.official && (
                                <Badge tone="green">正式版</Badge>
                              )}
                            </td>
                            <td className="oa-muted">
                              {
                                folders.find((d: any) => d.id === f.folder_id)
                                  ?.name
                              }
                            </td>
                            <td>
                              <Badge>V{v?.version || 1}</Badge>
                            </td>
                            <td className="oa-muted">
                              {dateLabel(f.updated_at).slice(0, 10)}
                            </td>
                            <td className="oa-muted">{bytes(v?.size || 0)}</td>
                            <td>
                              {f.deleted_at ? (
                                <button
                                  className="oa-text-link"
                                  onClick={() =>
                                    open({ kind: "trash", id: f.id })
                                  }
                                >
                                  恢复
                                </button>
                              ) : (
                                <button
                                  className="oa-icon"
                                  aria-label={"查看" + f.name}
                                  onClick={() =>
                                    open({ kind: "detail", id: f.id })
                                  }
                                >
                                  <MoreHorizontal size={18} />
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty>{folder === "trash" ? "回收站为空" : "暂无资料"}</Empty>
              )}
            </div>
          </section>
        </div>
      )}
      {modal?.kind === "folder" && (
        <FolderEditor
          state={state}
          folder={folders.find((f: any) => f.id === modal.id)}
          close={() => setModal(null)}
        />
      )}
      {modal?.kind === "upload" && (
        <Modal
          title={modal.id ? "上传新版本" : "上传资料"}
          onClose={() => setModal(null)}
        >
          <Form
            submit="上传"
            onCancel={() => setModal(null)}
            onSubmit={async (f) => {
              const selected = f.getAll("files") as File[];
              if (!selected.some((f) => f.size)) throw new Error("请选择文件");
              for (const file of selected) {
                if (!file.size) continue;
                const body = new FormData();
                body.set("file", file);
                body.set("folder_id", String(f.get("folder_id")));
                body.set("tags", String(f.get("tags") || ""));
                body.set("note", String(f.get("note") || ""));
                if (modal.id) body.set("file_id", modal.id);
                await act("/files", body, "POST", "资料已上传");
              }
              setModal(null);
            }}
          >
            <Field label="资料目录">
              <select
                name="folder_id"
                required
                defaultValue={
                  modal.folder_id || activeFolder?.id || writable[0]?.id
                }
                disabled={!!modal.id}
              >
                {writable.map((f: any) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
              {modal.id && (
                <input type="hidden" name="folder_id" value={modal.folder_id} />
              )}
            </Field>
            <Field label="文件">
              <input type="file" name="files" multiple={!modal.id} required />
            </Field>
            {!modal.id && (
              <Field label="标签">
                <input name="tags" maxLength={255} placeholder="用逗号分隔" />
              </Field>
            )}
            <Field label="版本说明">
              <textarea
                name="note"
                maxLength={500}
                placeholder="本次资料的更新内容"
              />
            </Field>
          </Form>
        </Modal>
      )}
      {detail && version && (
        <Modal title={detail.name} wide onClose={() => setModal(null)}>
          <div className="oa-toolbar">
            <Badge>V{version.version}</Badge>
            <small>
              {bytes(version.size)} · {dateLabel(version.created_at)} ·{" "}
              {data.users.find((u: any) => u.id === version.uploaded_by)?.name}
            </small>
            <div style={{ marginLeft: "auto" }}>
              <Download
                module="library"
                path={`/files/${detail.id}/content?version=${version.id}&download=1`}
                name={detail.name}
              >
                <DownloadIcon size={15} />
                下载
              </Download>
            </div>
          </div>
          <FilePreview
            module="library"
            path={`/files/${detail.id}/content?version=${version.id}${version.has_preview ? "&preview=1" : ""}`}
            name={detail.name}
            mime={version.has_preview ? "application/pdf" : version.mime_type}
          />
          <div className="oa-toolbar" style={{ marginTop: 20 }}>
            <History size={16} />
            <select
              aria-label="文件版本"
              value={version.id}
              onChange={(e) => setSelectedVersion(e.target.value)}
            >
              {versions.map((v: any) => (
                <option key={v.id} value={v.id}>
                  V{v.version} · {dateLabel(v.created_at)}
                </option>
              ))}
            </select>
            <small>{version.note}</small>
          </div>
          {canWrite && (
            <footer className="oa-form-actions">
              <Button
                secondary
                onClick={() => open({ kind: "edit", id: detail.id })}
              >
                编辑信息
              </Button>
              <Button
                secondary
                danger
                onClick={() => open({ kind: "trash", id: detail.id })}
              >
                移入回收站
              </Button>
              <Button
                onClick={() =>
                  open({
                    kind: "upload",
                    id: detail.id,
                    folder_id: detail.folder_id,
                  })
                }
              >
                <Upload size={16} />
                上传新版本
              </Button>
            </footer>
          )}
        </Modal>
      )}
      {modal?.kind === "edit" && (
        <FileEditor
          state={state}
          file={data.files.find((f: any) => f.id === modal.id)}
          close={() => setModal(null)}
        />
      )}
      {modal?.kind === "trash" &&
        (() => {
          const file = data.files.find((f: any) => f.id === modal.id);
          return (
            <Modal
              title={file.deleted_at ? "恢复文件" : "移入回收站"}
              onClose={() => setModal(null)}
            >
              <p>
                {file.deleted_at ? "恢复" : "移入回收站"}「{file.name}」？
              </p>
              <Form
                submit={file.deleted_at ? "恢复文件" : "移入回收站"}
                onCancel={() => setModal(null)}
                onSubmit={async () => {
                  await act("/files/" + file.id + "/trash", {
                    restore: !!file.deleted_at,
                  });
                  setModal(null);
                }}
              >
                <></>
              </Form>
            </Modal>
          );
        })()}
    </ModuleFrame>
  );
}
function FolderEditor({
  state,
  folder,
  close,
}: {
  state: any;
  folder: any;
  close: () => void;
}) {
  const { data, act } = state,
    [restricted, setRestricted] = useState(!!folder?.restricted),
    [grants, setGrants] = useState<Record<string, string>>(() =>
      Object.fromEntries(
        data.folderMembers
          .filter((g: any) => g.folder_id === folder?.id)
          .map((g: any) => [g.user_id, g.can_write ? "write" : "read"]),
      ),
    );
  return (
    <Modal title={folder ? "目录权限" : "新建资料目录"} onClose={close}>
      <Form
        onCancel={close}
        onSubmit={async (f) => {
          await act(
            folder ? "/folders/" + folder.id : "/folders",
            {
              name: f.get("name"),
              restricted,
              user_ids: Object.keys(grants),
              write_ids: Object.keys(grants).filter(
                (id) => grants[id] === "write",
              ),
            },
            folder ? "PATCH" : "POST",
          );
          close();
        }}
      >
        <Field label="目录名称">
          <input
            name="name"
            defaultValue={folder?.name}
            maxLength={120}
            required
          />
        </Field>
        <Field label="阅读范围">
          <select
            value={restricted ? "selected" : "all"}
            onChange={(e) => setRestricted(e.target.value === "selected")}
          >
            <option value="all">所有资料中心成员</option>
            <option value="selected">指定成员</option>
          </select>
        </Field>
        <h3 className="oa-section-title">成员权限</h3>
        {data.users
          .filter((u: any) => u.active && u.role !== "admin")
          .map((u: any) => (
            <div className="oa-file-line" key={u.id}>
              <div>
                {u.name}
                <small style={{ display: "block" }}>{u.title}</small>
              </div>
              <select
                style={{ width: 150 }}
                aria-label={u.name + "资料权限"}
                value={grants[u.id] || ""}
                onChange={(e) =>
                  setGrants((old) => {
                    const n = { ...old };
                    if (e.target.value) n[u.id] = e.target.value;
                    else delete n[u.id];
                    return n;
                  })
                }
              >
                <option value="">{restricted ? "无权限" : "可查看"}</option>
                {restricted && <option value="read">可查看</option>}
                <option value="write">可维护</option>
              </select>
            </div>
          ))}
      </Form>
    </Modal>
  );
}
function FileEditor({
  state,
  file,
  close,
}: {
  state: any;
  file: any;
  close: () => void;
}) {
  return (
    <Modal title="编辑文件信息" onClose={close}>
      <Form
        onCancel={close}
        onSubmit={async (f) => {
          await state.act(
            "/files/" + file.id,
            {
              name: f.get("name"),
              folder_id: f.get("folder_id"),
              tags: f.get("tags"),
              official: !!f.get("official"),
            },
            "PATCH",
          );
          close();
        }}
      >
        <Field label="文件名称">
          <input
            name="name"
            defaultValue={file.name}
            required
            maxLength={240}
          />
        </Field>
        <Field label="资料目录">
          <select name="folder_id" defaultValue={file.folder_id}>
            {state.data.folders
              .filter((f: any) => f.can_write)
              .map((f: any) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
          </select>
        </Field>
        <Field label="标签">
          <input name="tags" defaultValue={file.tags} maxLength={255} />
        </Field>
        <label className="oa-check">
          <input
            name="official"
            type="checkbox"
            defaultChecked={!!file.official}
          />
          标记为正式版
        </label>
      </Form>
    </Modal>
  );
}
