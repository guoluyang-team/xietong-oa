import { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  LoaderCircle,
} from "lucide-react";
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
} from "pdfjs-dist";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { Empty } from "./ui";
GlobalWorkerOptions.workerSrc = worker;
export default function PdfPreview({
  url,
  name,
}: {
  url: string;
  name: string;
}) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null),
    [page, setPage] = useState(1),
    [zoom, setZoom] = useState(1),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(true),
    [width, setWidth] = useState(600);
  const container = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    let loadingTask: ReturnType<typeof getDocument> | undefined;
    setBusy(true);
    setError("");
    setDoc(null);
    setPage(1);
    void fetch(url, { credentials: "include", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok)
          throw new Error("无法加载此文件，请重新打开或下载原件");
        const bytes = await response.arrayBuffer();
        if (!active) return;
        loadingTask = getDocument({
          data: bytes,
          useSystemFonts: true,
        });
        const document = await loadingTask.promise;
        if (active) setDoc(document);
      })
      .catch((e) => {
        if (active && e.name !== "AbortError") {
          setError(e.message);
          setBusy(false);
        }
      });
    return () => {
      active = false;
      controller.abort();
      void loadingTask?.destroy();
    };
  }, [url]);
  useEffect(() => {
    if (!container.current) return;
    const observer = new ResizeObserver((entries) =>
      setWidth(Math.max(240, entries[0].contentRect.width - 44)),
    );
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!doc || !canvas.current) return;
    let active = true;
    let task: any;
    setBusy(true);
    void doc
      .getPage(page)
      .then((pdfPage) => {
        if (!active || !canvas.current) return;
        const original = pdfPage.getViewport({ scale: 1 });
        const scale = (width / original.width) * zoom;
        const viewport = pdfPage.getViewport({ scale });
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        const target = canvas.current;
        target.width = Math.floor(viewport.width * ratio);
        target.height = Math.floor(viewport.height * ratio);
        target.style.width = viewport.width + "px";
        target.style.height = viewport.height + "px";
        task = pdfPage.render({
          canvas: target,
          viewport,
          transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
        });
        return task.promise;
      })
      .then(() => {
        if (active) setBusy(false);
      })
      .catch((e) => {
        if (active && e.name !== "RenderingCancelledException") {
          setError(e.message);
          setBusy(false);
        }
      });
    return () => {
      active = false;
      task?.cancel();
    };
  }, [doc, page, zoom, width]);
  return (
    <div className="pdf-viewer" ref={container}>
      <div className="pdf-toolbar">
        <span className="pdf-name">{name}</span>
        <div>
          <button
            className="icon-btn"
            aria-label="上一页"
            disabled={!doc || page <= 1}
            onClick={() => setPage(page - 1)}
          >
            <ChevronLeft size={16} />
          </button>
          <span>
            {page} / {doc?.numPages || "—"}
          </span>
          <button
            className="icon-btn"
            aria-label="下一页"
            disabled={!doc || page >= doc.numPages}
            onClick={() => setPage(page + 1)}
          >
            <ChevronRight size={16} />
          </button>
          <i />
          <button
            className="icon-btn"
            aria-label="缩小文档"
            disabled={zoom <= 0.75}
            onClick={() => setZoom(Math.max(0.75, zoom - 0.25))}
          >
            <ZoomOut size={16} />
          </button>
          <button
            className="icon-btn"
            aria-label="放大文档"
            disabled={zoom >= 2}
            onClick={() => setZoom(Math.min(2, zoom + 0.25))}
          >
            <ZoomIn size={16} />
          </button>
        </div>
      </div>
      {error ? (
        <Empty title="暂时无法预览" description={error} />
      ) : (
        <div className="pdf-canvas-container">
          {busy && (
            <div className="pdf-loading">
              <LoaderCircle className="spin" size={20} />
              正在渲染文档…
            </div>
          )}
          <canvas
            ref={canvas}
            aria-label={`${name}，第 ${page} 页`}
            style={{ visibility: doc ? "visible" : "hidden" }}
          />
        </div>
      )}
    </div>
  );
}
