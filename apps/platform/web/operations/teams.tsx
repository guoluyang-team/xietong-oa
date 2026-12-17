import { useState } from "react";
import type { ProductCapability } from "../../../../packages/contracts/modules";
import { PageHeading, SectionNav } from "../../../../packages/web/AppShell";
import { Button, Empty, Modal } from "../../../../packages/web/ui";
import {
  AuditPanel,
  opsDate,
  ResourceState,
  ResultPages,
  useOpsFilters,
  useOpsResource,
} from "../Operations";
export default function Teams({ entry }: { entry: ProductCapability }) {
  const { filters, update, query } = useOpsFilters({
    section: "list",
    q: "",
    module: "",
    page: "1",
  });
  const [selected, setSelected] = useState<string | null>(null);
  const state = useOpsResource(`${entry.module}/teams?${query}`),
    data = state.data;
  return (
    <>
      <PageHeading title={entry.name} description={entry.description} />
      <SectionNav
        items={[
          { id: "list", label: "团队目录" },
          { id: "audit", label: "查看记录" },
        ]}
        value={filters.section}
        onChange={(section) => update({ section })}
      />
      {filters.section === "audit" ? (
        <AuditPanel module={entry.module!} />
      ) : (
        <>
          <div className="ops-filter">
            <input
              aria-label="搜索团队"
              value={filters.q}
              placeholder="搜索团队名称、编号或所有者"
              onChange={(e) => update({ q: e.target.value })}
            />
            <select
              aria-label="已安装应用"
              value={filters.module}
              onChange={(e) => update({ module: e.target.value })}
            >
              <option value="">全部应用</option>
              {data?.catalog.map((m: any) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <Button secondary onClick={state.refresh}>
              刷新
            </Button>
          </div>
          <ResourceState state={state} />
          {data && (
            <>
              <div className="oa-panel ops-table">
                <table className="oa-table">
                  <thead>
                    <tr>
                      <th>团队</th>
                      <th>所有者</th>
                      <th>成员数</th>
                      <th>已安装应用</th>
                      <th>创建时间</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((t: any) => (
                      <tr key={t.id}>
                        <td>
                          {t.name}
                          <small>{t.code}</small>
                        </td>
                        <td>
                          {t.owner_name}
                          {!t.owner_active && <small>账号已停用</small>}
                        </td>
                        <td>{t.member_count}</td>
                        <td style={{ maxWidth: 480, whiteSpace: "normal" }}>
                          {t.applications.map((m: any) => m.name).join("、") ||
                            "—"}
                        </td>
                        <td>{opsDate(t.created_at)}</td>
                        <td>
                          <button
                            className="oa-text-link"
                            onClick={() => setSelected(t.id)}
                          >
                            查看
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!data.items.length && <Empty>没有符合条件的团队</Empty>}
              </div>
              <ResultPages
                data={data}
                onChange={(page) => update({ page: String(page) })}
              />
            </>
          )}
        </>
      )}
      {selected && (
        <TeamDetails
          module={entry.module!}
          id={selected}
          onClose={() => setSelected(null)}
        />
      )}
    </>
  );
}
function TeamDetails({
  module,
  id,
  onClose,
}: {
  module: string;
  id: string;
  onClose: () => void;
}) {
  const state = useOpsResource(`${module}/teams/${id}`),
    data = state.data,
    t = data?.team;
  return (
    <Modal title="团队资料" onClose={onClose}>
      <ResourceState state={state} />
      {t && (
        <>
          <dl className="ops-readonly">
            {[
              ["团队名称", t.name],
              ["团队编号", t.code],
              ["所有者", t.owner_name],
              ["所有者邮箱", t.owner_email],
              ["所有者账号", t.owner_active ? "启用" : "停用"],
              ["成员数量", t.member_count],
              ["创建时间", opsDate(t.created_at)],
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <h3>已安装应用</h3>
          <table className="oa-table">
            <thead>
              <tr>
                <th>应用</th>
                <th>状态</th>
                <th>更新时间</th>
              </tr>
            </thead>
            <tbody>
              {data.applications.map((m: any) => (
                <tr key={m.name}>
                  <td>{m.name}</td>
                  <td>{m.adjusting ? "正在调整" : "已安装"}</td>
                  <td>{opsDate(m.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data.applications.length && <Empty>尚未安装业务应用</Empty>}
        </>
      )}
    </Modal>
  );
}
