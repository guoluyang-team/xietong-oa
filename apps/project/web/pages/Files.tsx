import {
  Download,
  File,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderPlus,
  Image,
  LockKeyhole,
  Paperclip,
  RotateCcw,
  Search,
  Settings2,
  Trash2,
  Upload,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useRememberedView } from "../../../../packages/web/list-state";
import { bytes, dateLabel, fileURL } from "../api";
import { DownloadLink } from "../components/DownloadLink";
import { Avatar, Badge, Button, Empty } from "../components/ui";
import { useApp } from "../context";
export function FileIcon({ name, size = 21 }: { name: string; size?: number }) {
  const ext = name.split(".").pop()?.toLowerCase();
  const type = ["csv", "xlsx", "xls"].includes(ext || "")
    ? "sheet"
    : ["png", "jpg", "jpeg", "webp", "gif"].includes(ext || "")
      ? "image"
      : ext === "pdf"
        ? "pdf"
        : ["doc", "docx", "txt", "md"].includes(ext || "")
          ? "doc"
          : "other";
  const Icon =
    type === "sheet"
      ? FileSpreadsheet
      : type === "image"
        ? Image
        : type === "other"
          ? File
          : FileText;
  return (
    <span className={"file-icon " + type}>
      <Icon size={size} />
    </span>
  );
}
export default function Files({ projectId }: { projectId: string }) {
  const { data, open, mutate, toast } = useApp();
  const [query, setQuery] = useState(""),
    [folder, setFolder] = useState("all"),
    [trash, setTrash] = useState(false);
  useRememberedView(
    "project-files:" + projectId,
    data.user.id,
    { query, folder, trash },
    (v) => {
      setQuery(v.query || "");
      setFolder(v.folder || "all");
      setTrash(!!v.trash);
    },
  );
  const pid = projectId;
  const folders = data.folders.filter((f) => f.project_id === pid);
  const files = data.files.filter(
    (f) =>
      f.project_id === pid &&
      (folder === "all" || f.folder_id === folder) &&
      !!f.deleted_at === trash &&
      [
        f.name,
        f.tags,
        data.users.find((u) => u.id === f.created_by)?.name || "",
      ].some((v) => v.toLowerCase().includes(query.toLowerCase())),
  );
  const p = data.projects.find((p) => p.id === pid);
  const readOnly =
    !!p && ["archived", "completed", "cancelled"].includes(p.status);
  const canManage =
    !!p && (p.owner_id === data.user.id || data.user.role !== "member");
  const canUpload =
    !readOnly &&
    folders.some((f) => f.can_write && (folder === "all" || f.id === folder));
  const uploadSpec = {
    kind: "upload",
    projectId,
    folderId: folder === "all" ? undefined : folder,
  };
  useEffect(() => {
    if (folder !== "all" && !folders.some((f) => f.id === folder))
      setFolder("all");
  }, [data.folders, folder]);
  return (
    <>
      <div className="file-layout">
        <aside className="folder-sidebar">
          <div className="folder-sidebar-title">
            项目资料
            {!readOnly && (
              <button
                className="icon-btn"
                aria-label="新建文件夹"
                onClick={() => open({ kind: "folder", projectId })}
              >
                <FolderPlus size={17} />
              </button>
            )}
          </div>

          <button
            className={
              "folder-item " + (folder === "all" && !trash ? "active" : "")
            }
            onClick={() => {
              setFolder("all");
              setTrash(false);
            }}
          >
            <Folder size={17} />
            全部资料
            <span>
              {
                data.files.filter((f) => f.project_id === pid && !f.deleted_at)
                  .length
              }
            </span>
          </button>
          {folders.map((f) => (
            <div className="folder-row" key={f.id}>
              <button
                className={
                  "folder-item " + (folder === f.id && !trash ? "active" : "")
                }
                onClick={() => {
                  setFolder(f.id);
                  setTrash(false);
                }}
              >
                {f.restricted ? (
                  <LockKeyhole size={16} />
                ) : (
                  <Folder size={17} />
                )}
                <span>{f.name}</span>
              </button>
              {canManage && !readOnly && (
                <button
                  className="folder-edit icon-btn"
                  aria-label={"设置" + f.name}
                  onClick={() => open({ kind: "folder", projectId, id: f.id })}
                >
                  <Settings2 size={13} />
                </button>
              )}
            </div>
          ))}
          <div className="folder-divider" />
          <button
            className={"folder-item " + (trash ? "active" : "")}
            onClick={() => {
              setTrash(true);
              setFolder("all");
            }}
          >
            <Trash2 size={16} />
            回收站
          </button>
        </aside>
        <section className="panel file-main">
          <div className="file-toolbar">
            <div>
              <h2>
                {trash
                  ? "回收站"
                  : folder === "all"
                    ? "全部资料"
                    : data.folders.find((f) => f.id === folder)?.name}
              </h2>
              <span className="muted small">{files.length} 份文件</span>
            </div>
            <div className="toolbar-right">
              <div className="search-input">
                <Search size={15} />
                <input
                  aria-label="搜索资料"
                  placeholder="文件名、标签、上传人…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              {projectId && canUpload && !trash && (
                <Button
                  onClick={() =>
                    open({
                      kind: "upload",
                      projectId,
                      folderId: folder === "all" ? undefined : folder,
                    })
                  }
                >
                  <Upload size={15} />
                  上传
                </Button>
              )}
            </div>
          </div>
          {files.length ? (
            <div className="table-scroll">
              <table className="file-table">
                <thead>
                  <tr>
                    <th>文件名称</th>
                    <th>版本</th>
                    <th>上传人</th>
                    <th className="hide-tablet">更新时间</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {files.map((f) => {
                    const v = data.versions.find((v) => v.file_id === f.id);
                    return (
                      <tr key={f.id}>
                        <td>
                          <button
                            className="file-name"
                            onClick={() =>
                              !trash && open({ kind: "file", id: f.id })
                            }
                          >
                            <FileIcon name={f.name} />
                            <div>
                              <strong>{f.name}</strong>
                              <small>
                                {bytes(v?.size || 0)}
                                <span>·</span>
                                {
                                  data.folders.find((x) => x.id === f.folder_id)
                                    ?.name
                                }
                              </small>
                            </div>
                            {!!f.official && <Badge tone="green">正式</Badge>}
                            {f.task_id && (
                              <Paperclip size={13} className="muted" />
                            )}
                          </button>
                        </td>
                        <td>
                          <span className="version-chip">
                            V{v?.version || 1}
                          </span>
                        </td>
                        <td>
                          <div className="person">
                            <Avatar
                              user={data.users.find(
                                (u) => u.id === v?.uploaded_by,
                              )}
                              size={25}
                            />
                            {
                              data.users.find((u) => u.id === v?.uploaded_by)
                                ?.name
                            }
                          </div>
                        </td>
                        <td className="hide-tablet muted">
                          {dateLabel(f.updated_at)}
                        </td>
                        <td>
                          {trash ? (
                            data.folders.find((x) => x.id === f.folder_id)
                              ?.can_write && (
                              <button
                                className="icon-btn"
                                title="恢复文件"
                                onClick={async () => {
                                  try {
                                    await mutate(
                                      `/files/${f.id}/trash`,
                                      { restore: true },
                                      "POST",
                                      "文件已恢复",
                                    );
                                  } catch (e) {
                                    toast((e as Error).message, true);
                                  }
                                }}
                              >
                                <RotateCcw size={16} />
                              </button>
                            )
                          ) : (
                            <div className="row-actions">
                              <DownloadLink
                                className="icon-btn"
                                href={fileURL(f.id, undefined, true)}
                                filename={f.name}
                                title="下载文件"
                                aria-label={"下载" + f.name}
                              >
                                <Download size={16} />
                              </DownloadLink>
                              <button
                                className="icon-btn"
                                title="查看详情"
                                aria-label={"查看" + f.name}
                                onClick={() => open({ kind: "file", id: f.id })}
                              >
                                <FileText size={16} />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty
              title={
                trash ? "回收站是空的" : query ? "未找到匹配资料" : "还没有资料"
              }
              description={
                trash
                  ? "移入回收站的文件可以在这里恢复。"
                  : query
                    ? "尝试其他文件名、标签或上传人。"
                    : ""
              }
              action={
                !trash && canUpload ? (
                  <Button variant="secondary" onClick={() => open(uploadSpec)}>
                    <Upload size={15} />
                    上传资料
                  </Button>
                ) : undefined
              }
            />
          )}
        </section>
      </div>
    </>
  );
}
