import type { ReactNode } from "react";
import { Empty } from "./ui";

export function ListResultState({
  loading = false,
  error = "",
  retry,
  filtered,
  clear,
  empty,
  action,
}: {
  loading?: boolean;
  error?: string;
  retry?: () => void;
  filtered: boolean;
  clear: () => void;
  empty: string;
  action?: ReactNode;
}) {
  return (
    <Empty>
      <span role={error ? "alert" : "status"}>
        {loading
          ? "正在加载列表…"
          : error
            ? `列表加载失败：${error}`
            : filtered
              ? "没有符合当前筛选条件的记录"
              : empty}
      </span>
      <div className="oa-empty-actions">
        {error ? (
          <button className="oa-text-link" onClick={retry}>
            重新加载
          </button>
        ) : (
          !loading &&
          (filtered ? (
            <button className="oa-text-link" onClick={clear}>
              清除筛选
            </button>
          ) : (
            action
          ))
        )}
      </div>
    </Empty>
  );
}
