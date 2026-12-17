export function ListTools({
  scope,
  setScope,
  sort,
  setSort,
  late,
  setLate,
  payment = false,
}: any) {
  return (
    <>
      <select
        aria-label="事项范围"
        value={scope}
        onChange={(e) => setScope(e.target.value)}
      >
        <option value="all">全部可见</option>
        <option value="actionable">待我处理</option>
        <option value="mine">我的申请</option>
        <option value="blocked">缺少处理人</option>
      </select>
      <select
        aria-label="列表排序"
        value={sort}
        onChange={(e) => setSort(e.target.value)}
      >
        <option value="updated">最近更新</option>
        <option value="oldest">最早申请</option>
        <option value="amount_desc">金额从高到低</option>
        <option value="amount_asc">金额从低到高</option>
      </select>
      <label className="oa-check">
        <input
          type="checkbox"
          checked={late}
          onChange={(e) => setLate(e.target.checked)}
        />
        {payment ? "已超过期望日期" : "超过7天未更新"}
      </label>
    </>
  );
}
