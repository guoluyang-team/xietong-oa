import { useState, type AnchorHTMLAttributes } from "react";
import { useApp } from "../context";
import { isNative } from "../native";
import { Filesystem, Directory } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
export function DownloadLink({
  href,
  filename,
  children,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string;
  filename: string;
}) {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  return (
    <a
      href={href}
      {...props}
      aria-busy={busy}
      onClick={async (event) => {
        if (!isNative) return;
        event.preventDefault();
        if (busy) return;
        setBusy(true);
        try {
          const response = await fetch(href, { credentials: "include" });
          if (!response.ok)
            throw new Error("文件下载失败，请检查登录状态或稍后重试");
          const blob = await response.blob();
          const encoded = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(",")[1]);
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });
          const safe = filename.replace(/[\\/\x00-\x1f]/g, "_");
          const result = await Filesystem.writeFile({
            path: `projectflow-downloads/${Date.now()}-${safe}`,
            data: encoded,
            directory: Directory.Cache,
            recursive: true,
          });
          await Share.share({
            title: filename,
            files: [result.uri],
            dialogTitle: "保存或打开项目资料",
          });
        } catch (error) {
          toast((error as Error).message || "无法打开文件", true);
        } finally {
          setBusy(false);
        }
      }}
    >
      {children}
    </a>
  );
}
