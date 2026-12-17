import { useState } from "react";
import { Button } from "./ui";

/** Page state is tied to the active filters; refreshing records keeps the current page in range. */
export function usePagination<T>(items: T[], filterKey: string, size = 20) {
  const [position, setPosition] = useState({ key: filterKey, page: 1 });
  const pages = Math.max(1, Math.ceil(items.length / size));
  const page = position.key === filterKey ? Math.min(position.page, pages) : 1;
  return {
    items: items.slice((page - 1) * size, page * size),
    controls: (
      <Pagination
        page={page}
        pages={pages}
        total={items.length}
        onChange={(page) => setPosition({ key: filterKey, page })}
      />
    ),
  };
}
export function Pagination({
  page,
  pages,
  total,
  onChange,
}: {
  page: number;
  pages: number;
  total: number;
  onChange: (page: number) => void;
}) {
  if (total === 0) return null;
  return (
    <nav className="oa-pagination" aria-label="列表分页">
      <span>
        共 {total} 条 · 第 {page} / {pages} 页
      </span>
      <Button secondary disabled={page <= 1} onClick={() => onChange(page - 1)}>
        上一页
      </Button>
      <Button
        secondary
        disabled={page >= pages}
        onClick={() => onChange(page + 1)}
      >
        下一页
      </Button>
    </nav>
  );
}
