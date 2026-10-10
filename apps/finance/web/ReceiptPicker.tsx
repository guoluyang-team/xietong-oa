import { useRef } from "react";
import { FileText, Plus, X } from "lucide-react";
import { Button } from "../../../packages/web/ui";
import { bytes } from "../../../packages/web/api";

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
        <span aria-live="polite">
          {files.length
            ? `待上传 ${files.length} 个文件`
            : "可多选，支持分次添加"}
        </span>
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
      {files.length > 0 && (
        <ul className="finance-receipt-queue" aria-label="待上传凭证">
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
      )}
    </div>
  );
}
