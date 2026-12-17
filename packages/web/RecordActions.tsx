import { url } from "./api";
import { Download } from "./ui";
export function RecordActions({
  module,
  path,
  name,
}: {
  module: string;
  path: string;
  name: string;
}) {
  return (
    <div className="oa-record-actions">
      <a
        className="oa-text-link"
        href={url(module, path + "?format=print")}
        target="_blank"
        rel="noopener"
      >
        打印 / 保存 PDF
      </a>
      <Download
        module={module}
        path={path + "?format=zip"}
        name={name + ".zip"}
      >
        导出资料包
      </Download>
    </div>
  );
}
