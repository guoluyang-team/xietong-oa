import { useState } from "react";
import type { ModuleManifest } from "../../../packages/contracts/modules";
import { Empty } from "../../../packages/web/ui";

export function ApplicationPermissions({
  app,
  members,
  grants,
  onEdit,
}: {
  app: ModuleManifest;
  members: {
    user_id: string;
    name: string;
    email: string;
    active: number;
    status: string;
  }[];
  grants: {
    user_id: string;
    module_id: string;
    role: string;
  }[];
  onEdit: (member: any) => void;
}) {
  const [query, setQuery] = useState(""),
    [role, setRole] = useState("");
  const visible = members
    .filter((m) => m.status === "active")
    .map((m) => ({
      ...m,
      grant: grants.find(
        (g) => g.user_id === m.user_id && g.module_id === app.id,
      ),
    }))
    .filter(
      (m) =>
        (m.name + m.email).toLowerCase().includes(query.toLowerCase()) &&
        (!role || (role === "__none" ? !m.grant : m.grant?.role === role)),
    );
  return (
    <section className="team-permissions-members">
      <p className="oa-muted">
        设置成员在此应用中的角色。未授权成员无法进入，已有业务记录保留。
      </p>
      <div className="oa-toolbar">
        <input
          aria-label="搜索应用成员"
          placeholder="搜索姓名或邮箱"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          aria-label="筛选应用角色"
          value={role}
          onChange={(e) => setRole(e.target.value)}
        >
          <option value="">全部成员</option>
          <option value="__none">未授权</option>
          {Object.entries(app.roles).map(([id, name]) => (
            <option value={id} key={id}>
              {name}
            </option>
          ))}
        </select>
        <span className="oa-muted">共 {visible.length} 位成员</span>
      </div>
      <div className="oa-panel oa-table-wrap oa-data-table">
        <table className="oa-table">
          <thead>
            <tr>
              <th>成员</th>
              <th>应用角色</th>
              <th>账号状态</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((m) => (
              <tr key={m.user_id}>
                <td>
                  <strong>{m.name}</strong>
                  <span className="oa-sub">{m.email}</span>
                </td>
                <td>{m.grant ? app.roles[m.grant.role] : "未授权"}</td>
                <td>{m.active ? "正常" : "已停用"}</td>
                <td>
                  <button
                    className="oa-text-link"
                    onClick={() =>
                      onEdit(members.find((p) => p.user_id === m.user_id))
                    }
                  >
                    设置角色
                  </button>
                </td>
              </tr>
            ))}
            {!visible.length && (
              <tr>
                <td colSpan={4}>
                  <Empty>没有匹配的成员，请调整筛选条件。</Empty>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
