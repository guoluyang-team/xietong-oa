import { FileText, Plus, X } from "lucide-react";
import { useRef } from "react";
import { bytes } from "../../../packages/web/api";
import { Button } from "../../../packages/web/ui";

export function ReceiptPicker({
  label,
  files,
  onChange,
}: {
  label: string;
  files: File[];
  onChange: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const fileKey = (file: File) =>
    `${file.name}:${file.size}:${file.lastModified}`;
  return (
    <div className="finance-receipt-picker" role="group" aria-label={label}>
      <div className="finance-receipt-toolbar">
        <Button type="button" secondary onClick={() => input.current?.click()}>
          <Plus size={15} />
          添加凭证
        </Button>
        <span aria-live="polite">待上传 {files.length} 个文件</span>
      </div>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label={`选择${label}`}
        onChange={(event) => {
          const selected = Array.from(event.currentTarget.files || []);
          const keys = new Set(files.map(fileKey));
          const additions = selected.filter((file) => {
            const key = fileKey(file);
            if (keys.has(key)) return false;
            keys.add(key);
            return true;
          });
          onChange([...files, ...additions]);
          event.currentTarget.value = "";
        }}
      />
      <ul className="finance-receipt-queue" aria-label="待上传凭证">
        {files.length === 0 && (
          <li className="finance-receipt-empty">未选择文件</li>
        )}
        {files.map((file, index) => (
          <li key={fileKey(file)}>
            <FileText size={17} />
            <div>
              <span>{file.name}</span>
              <small>{bytes(file.size)}</small>
            </div>
            <button
              type="button"
              className="oa-icon"
              aria-label={`移除待上传凭证 ${file.name}`}
              onClick={() => onChange(files.filter((_, i) => i !== index))}
            >
              <X size={16} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
