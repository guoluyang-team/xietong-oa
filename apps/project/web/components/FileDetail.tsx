import { Download, History, Pencil, Trash2, Upload } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { bytes, dateLabel, fileURL } from "../api";
import { useApp } from "../context";
import { Comments } from "./Comments";
import { DownloadLink } from "./DownloadLink";
import { Badge, Button, Empty, Modal } from "./ui";
const PdfPreview = lazy(() => import("./PdfPreview"));
export function FileDetail({
  id,
  versionId,
}: {
  id: string;
  versionId?: string;
}) {
  const { data, open, push } = useApp();
  const f = data.files.find((f) => f.id === id && !f.deleted_at);
  const versions = data.versions.filter((v) => v.file_id === id);
  const [selected, setSelected] = useState(versionId || versions[0]?.id || "");
  const v = versions.find((v) => v.id === selected) || versions[0];
  const [tab, setTab] = useState("preview");
  const [discussionVersions, setDiscussionVersions] = useState<string[]>([]);
  useEffect(() => {
    if (tab === "comments" && v) {
      setDiscussionVersions((ids) =>
        ids.includes(v.id) ? ids : [...ids, v.id],
      );
    }
  }, [tab, v?.id]);
  if (!f || !v)
    return (
      <Modal title="资料不可用" onClose={() => open(null)}>
        <Empty title="文件不存在或没有访问权限" />
      </Modal>
    );
  const p = data.projects.find((p) => p.id === f.project_id);
  const folder = data.folders.find((x) => x.id === f.folder_id);
  const readonly = !folder?.can_write;
  const previewable =
    v.has_preview ||
    v.mime_type === "application/pdf" ||
    v.mime_type === "text/plain" ||
    v.mime_type === "text/markdown" ||
    /^image\/(png|jpeg|webp|gif)$/.test(v.mime_type);
  return (
    <Modal
      title={f.name}
      subtitle={`${p?.name || "公共资料"} / ${folder?.name}`}
      onClose={() => open(null)}
      wide
    >
      <div className="file-detail-toolbar">
        <Badge tone="blue">V{v.version}</Badge>
        <span className="muted small">
          {bytes(v.size)} · {dateLabel(v.created_at)}
        </span>
        {!!f.official && <Badge tone="green">正式版本</Badge>}
        <div className="spacer" />
        <DownloadLink
          className="oa-button secondary"
          href={fileURL(f.id, v.id, true)}
          filename={f.name}
        >
          <Download size={14} />
          下载
        </DownloadLink>
        {!readonly && (
          <Button onClick={() => push({ kind: "upload", fileId: f.id })}>
            <Upload size={14} />
            新版本
          </Button>
        )}
      </div>
      <div className="tab-row file-detail-tabs">
        <button
          className={tab === "preview" ? "active" : ""}
          onClick={() => setTab("preview")}
        >
          文件预览
        </button>
        <button
          className={tab === "history" ? "active" : ""}
          onClick={() => setTab("history")}
        >
          版本记录 <span>{versions.length}</span>
        </button>
        {p && (
          <button
            className={tab === "comments" ? "active" : ""}
            onClick={() => setTab("comments")}
          >
            讨论与批注
          </button>
        )}
        <div className="spacer" />
        {!readonly && (
          <>
            <button onClick={() => push({ kind: "editFile", id: f.id })}>
              <Pencil size={13} />
              整理
            </button>
            <button
              aria-label="移入回收站"
              onClick={() => push({ kind: "trashFile", id: f.id })}
            >
              <Trash2 size={14} />
            </button>
          </>
        )}
      </div>
      {tab === "preview" ? (
        <div className="file-preview">
          {previewable ? (
            v.has_preview || v.mime_type === "application/pdf" ? (
              <Suspense fallback={<p className="muted">正在加载文档…</p>}>
                <PdfPreview
                  url={fileURL(f.id, v.id, false, !!v.has_preview)}
                  name={f.name}
                />
              </Suspense>
            ) : (
              <FilePreview
                key={v.id}
                url={fileURL(f.id, v.id, false, !!v.has_preview)}
                name={f.name}
                image={v.mime_type.startsWith("image/")}
              />
            )
          ) : (
            <Empty
              title="此格式请下载查看"
              description={
                /officedocument|msword|ms-excel|ms-powerpoint/.test(v.mime_type)
                  ? "文档预览暂不可用，可以下载原文件查看。"
                  : "保留原始文件格式，下载后使用对应软件打开。"
              }
              action={
                <DownloadLink
                  className="oa-button secondary"
                  href={fileURL(f.id, v.id, true)}
                  filename={f.name}
                >
                  <Download size={16} />
                  下载原文件
                </DownloadLink>
              }
            />
          )}
        </div>
      ) : tab === "history" ? (
        <div className="version-list">
          {versions.map((version) => (
            <div
              className={
                "version-row " + (v.id === version.id ? "selected" : "")
              }
              key={version.id}
            >
              <span className="version-circle">
                <History size={20} />
              </span>
              <div>
                <h3>
                  版本 V{version.version}
                  {version.id === versions[0].id && (
                    <Badge tone="green">最新版本</Badge>
                  )}
                </h3>
                <p>{version.note || "未填写版本说明"}</p>
                <span>
                  {data.users.find((u) => u.id === version.uploaded_by)?.name} ·{" "}
                  {dateLabel(version.created_at)} · {bytes(version.size)}
                </span>
              </div>
              <Button
                variant="secondary"
                onClick={() => {
                  setSelected(version.id);
                  setTab("preview");
                }}
              >
                查看
              </Button>
            </div>
          ))}
        </div>
      ) : null}
      {p &&
        versions
          .filter(
            (version) =>
              discussionVersions.includes(version.id) ||
              (tab === "comments" && version.id === v.id),
          )
          .map((version) => (
            <div
              key={version.id}
              hidden={tab !== "comments" || version.id !== v.id}
            >
              <Comments
                projectId={p.id}
                entityType="file"
                entityId={f.id}
                versionId={version.id}
              />
            </div>
          ))}
    </Modal>
  );
}

function FilePreview({
  url,
  name,
  image,
}: {
  url: string;
  name: string;
  image: boolean;
}) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (image) return;
    let active = true;
    const controller = new AbortController();
    void fetch(url, { credentials: "include", signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error("预览加载失败");
        const content = await r.text();
        if (active) setText(content);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [url, image]);
  if (error) return <Empty title={error} description="可以下载原文件查看。" />;
  if (image) return <img src={url} alt={name} />;
  if (text === null) return <p className="muted">正在加载预览…</p>;
  return (
    <pre className="text-file-preview" aria-label={name + "预览"}>
      {text || "空文件"}
    </pre>
  );
}
