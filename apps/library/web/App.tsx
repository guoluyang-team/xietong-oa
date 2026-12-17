import manifest from "../../../packages/contracts/manifests/library.json";
import {
  Download as DownloadIcon,
  FileText,
  Folder,
  FolderLock,
  History,
  MoreHorizontal,
  Plus,
  Search,
  Settings2,
  Trash2,
  Upload,
} from "lucide-react";
import { useEffect, useState } from "react";
import { api, bytes, dateLabel } from "../../../packages/web/api";
import { useRememberedView } from "../../../packages/web/list-state";
import { ListResultState } from "../../../packages/web/ListResultState";
import { usePagination } from "../../../packages/web/Pagination";
import { RecordActions } from "../../../packages/web/RecordActions";
import "../../../packages/web/styles.css";
import {
  Badge,
  Button,
  DialogActions,
  Download,
  Field,
  FilePreview,
  Form,
  Modal,
  ModuleFrame,
  useModule,
} from "../../../packages/web/ui";
export default function App() {
  const state = useModule("library"),
    { data, act } = state;
  const [folder, setFolder] = useState("all"),
    [query, setQuery] = useState(""),
    [sort, setSort] = useState("updated"),
    [modal, setModal] = useState<any>(null),
    [selectedVersion, setSelectedVersion] = useState(""),
    [versionData, setVersionData] = useState<{
      id: string;
      items: any[];
    } | null>(null),
    [versionError, setVersionError] = useState(""),
    [versionAttempt, retryVersion] = useState(0);
  useEffect(() => {
    setModal(null);
    setSelectedVersion("");
  }, [data?.user.id, data?.user.role]);
  useRememberedView("library", data?.user.id, { folder, query, sort }, (v) => {
    setFolder(v.folder || "all");
    setQuery(v.query || "");
    setSort(v.sort || "updated");
  });
  const admin = data?.user.role === "admin",
    folders = data?.folders || [],
    writable = folders.filter((f: any) => f.can_write);
  const files = (data?.files || []).filter(
    (f: any) =>
      (folder === "trash" ? !!f.deleted_at : !f.deleted_at) &&
      (folder === "all" || folder === "trash" || f.folder_id === folder) &&
      (f.name + f.tags).toLowerCase().includes(query.toLowerCase()),
  );
  files.sort((a: any, b: any) =>
    sort === "name"
      ? a.name.localeCompare(b.name, "zh-CN")
      : String(b.updated_at).localeCompare(String(a.updated_at)) ||
        a.id.localeCompare(b.id),
  );
  const filePage = usePagination<any>(
    files,
    JSON.stringify([folder, query, sort]),
  );
  const activeFolder = folders.find((f: any) => f.id === folder),
    selectedFile = data?.files.find((f: any) => f.id === modal?.id),
    detail = modal?.kind === "detail" ? selectedFile : null;
  const versions =
      versionData?.id === selectedFile?.id ? versionData?.items || [] : [],
    version =
      versions.find((v: any) => v.id === selectedVersion) || versions[0];
  const canWrite =
    selectedFile && writable.some((f: any) => f.id === selectedFile.folder_id);
  const modalAllowed =
    modal?.kind === "folder"
      ? admin && (!modal.id || folders.some((f: any) => f.id === modal.id))
      : modal?.kind === "upload"
        ? modal.id
          ? canWrite && !selectedFile.deleted_at
          : writable.length > 0
        : modal?.kind === "detail"
          ? selectedFile && !selectedFile.deleted_at
          : modal?.kind === "edit"
            ? canWrite && !selectedFile.deleted_at
            : modal?.kind === "trash" && canWrite;
  useEffect(() => {
    if (modal && !modalAllowed) {
      const readable = data?.files.some(
        (f: any) => f.id === modal.returnTo && !f.deleted_at,
      );
      setModal(readable ? { kind: "detail", id: modal.returnTo } : null);
      state.setNotice("文件或权限已变化，当前操作已关闭");
    }
  }, [modal, modalAllowed]);
  useEffect(() => {
    if (!selectedFile || selectedFile.deleted_at) return;
    let current = true;
    setVersionError("");
    api<any[]>("library", `/files/${selectedFile.id}/versions`)
      .then((items) => {
        if (current) setVersionData({ id: selectedFile.id, items });
      })
      .catch((e) => {
        if (current) {
          setVersionData(null);
          setVersionError(e.message);
        }
      });
    return () => {
      current = false;
    };
  }, [selectedFile?.id, data, versionAttempt]);
  const open = (m: any) => {
    if (m.kind === "detail" || modal?.kind !== "detail") setSelectedVersion("");
    setModal({
      ...m,
      returnTo: modal?.kind === "detail" ? modal.id : undefined,
    });
  };
  const closeOperation = () =>
    setModal(modal?.returnTo ? { kind: "detail", id: modal.returnTo } : null);
  return (
    <ModuleFrame
      title={manifest.name}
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
              <select
                aria-label="资料排序"
                value={sort}
                onChange={(e) => setSort(e.target.value)}
              >
                <option value="updated">最近更新</option>
                <option value="name">名称排序</option>
              </select>
              <div style={{ marginLeft: "auto" }}>
                {activeFolder && (
                  <Badge tone={activeFolder.can_write ? "green" : "neutral"}>
                    {activeFolder.can_write ? "可维护" : "仅查阅"}
                  </Badge>
                )}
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
                <div className="oa-table-wrap oa-data-table">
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
                      {filePage.items.map((f: any) => {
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
                <ListResultState
                  filtered={!!query}
                  clear={() => setQuery("")}
                  empty={
                    folder === "trash"
                      ? "回收站为空"
                      : "此处尚无资料。可维护成员上传文件后，会显示在这里。"
                  }
                  action={
                    folder !== "trash" &&
                    (activeFolder
                      ? activeFolder.can_write
                      : writable.length > 0) ? (
                      <Button
                        secondary
                        onClick={() => open({ kind: "upload" })}
                      >
                        上传资料
                      </Button>
                    ) : undefined
                  }
                />
              )}
              {filePage.controls}
            </div>
          </section>
        </div>
      )}
      {modal?.kind === "folder" && modalAllowed && (
        <FolderEditor
          state={state}
          folder={folders.find((f: any) => f.id === modal.id)}
          close={() => setModal(null)}
        />
      )}
      {modal?.kind === "upload" && modalAllowed && (
        <Modal
          title={modal.id ? "上传新版本" : "上传资料"}
          onClose={closeOperation}
        >
          <Form
            submit="上传"
            onCancel={closeOperation}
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
              closeOperation();
            }}
          >
            <Field label="资料目录" required={!modal.id}>
              {modal.id ? (
                <>
                  <span className="oa-field-value">
                    {folders.find((f: any) => f.id === modal.folder_id)?.name ||
                      "—"}
                  </span>
                  <input
                    type="hidden"
                    name="folder_id"
                    value={modal.folder_id}
                  />
                </>
              ) : (
                <select
                  name="folder_id"
                  required
                  defaultValue={
                    modal.folder_id || activeFolder?.id || writable[0]?.id
                  }
                >
                  {writable.map((f: any) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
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
      {detail && !version && modalAllowed && (
        <Modal title={detail.name} wide onClose={() => setModal(null)}>
          <div className="oa-grid oa-library-metadata">
            <Field label="资料目录">
              <span>
                {folders.find((f: any) => f.id === detail.folder_id)?.name ||
                  "—"}
              </span>
            </Field>
            <Field label="标签">
              <span>{detail.tags || "—"}</span>
            </Field>
            <Field label="资料标记">
              <span>{detail.official ? "正式版" : "未标记"}</span>
            </Field>
          </div>
          <ListResultState
            loading={!versionError}
            error={versionError}
            retry={() => retryVersion((n) => n + 1)}
            filtered={false}
            clear={() => {}}
            empty="此文件尚无可查看版本"
          />
        </Modal>
      )}
      {detail && version && modalAllowed && (
        <Modal title={detail.name} wide onClose={() => setModal(null)}>
          {!detail.deleted_at && (
            <RecordActions
              module="library"
              path={"/files/" + detail.id + "/record"}
              name={detail.name}
            />
          )}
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
            <DialogActions>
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
            </DialogActions>
          )}
        </Modal>
      )}
      {modal?.kind === "edit" && modalAllowed && (
        <FileEditor state={state} file={selectedFile} close={closeOperation} />
      )}
      {modal?.kind === "trash" &&
        modalAllowed &&
        (() => {
          const file = selectedFile;
          return (
            <Modal
              title={file.deleted_at ? "恢复文件" : "移入回收站"}
              onClose={closeOperation}
            >
              <p>
                {file.deleted_at ? "恢复" : "移入回收站"}「{file.name}」？
              </p>
              <Form
                submit={file.deleted_at ? "恢复文件" : "移入回收站"}
                submitDanger={!file.deleted_at}
                onCancel={closeOperation}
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
