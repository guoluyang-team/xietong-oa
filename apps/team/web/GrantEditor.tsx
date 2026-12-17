import { useState } from "react";
import type { ModuleManifest } from "../../../packages/contracts/modules";
import { Empty, Field } from "../../../packages/web/ui";
import { moduleIcon } from "../../../packages/web/ModuleIcon";

/** The editor has no knowledge of application identities or role meanings. */
export function GrantEditor({
  modules,
  value,
  onChange,
  initialModule = "",
}: {
  modules: Record<string, ModuleManifest>;
  value: Record<string, string>;
  onChange: (value: Record<string, string>) => void;
  initialModule?: string;
}) {
  const [selected, setSelected] = useState(
    initialModule || Object.keys(modules)[0] || "",
  );
  const [query, setQuery] = useState("");
  const choices = Object.values(modules).filter((m) => m.name.includes(query));
  const app = modules[selected];
  if (!Object.keys(modules).length)
    return <Empty>尚未安装应用。可先邀请成员，再到应用管理添加应用。</Empty>;
  return (
    <div className="team-grant-editor">
      <div className="team-app-picker">
        <input
          aria-label="搜索已安装应用"
          placeholder="搜索应用"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div
          className="team-app-choices"
          role="group"
          aria-label="选择授权应用"
        >
          {choices.map((m) => {
            const Icon = moduleIcon(m.icon);
            return (
              <button
                type="button"
                key={m.id}
                className={selected === m.id ? "active" : ""}
                aria-pressed={selected === m.id}
                onClick={() => setSelected(m.id)}
              >
                <Icon size={18} color={m.color} />
                <span>
                  <strong>{m.name}</strong>
                  <small>{value[m.id] ? m.roles[value[m.id]] : "未授权"}</small>
                </span>
              </button>
            );
          })}
          {!choices.length && <Empty>没有匹配的应用</Empty>}
        </div>
        <small className="oa-muted">
          已授权 {Object.keys(value).filter((id) => modules[id]).length} /{" "}
          {Object.keys(modules).length} 个应用
        </small>
      </div>
      {app && (
        <section
          className="team-grant-detail"
          aria-label={app.name + "权限配置"}
        >
          <h3>{app.name}</h3>
          <p className="oa-muted">{app.description}</p>
          <Field label="应用角色" optional={false}>
            <select
              aria-label={app.name + "角色"}
              value={value[app.id] || ""}
              onChange={(e) => {
                const next = { ...value };
                if (e.target.value) next[app.id] = e.target.value;
                else delete next[app.id];
                onChange(next);
              }}
            >
              <option value="">未授权</option>
              {Object.entries(app.roles).map(([id, name]) => (
                <option value={id} key={id}>
                  {name}
                </option>
              ))}
            </select>
            <small className="oa-field-hint">
              {value[app.id]
                ? app.role_help[value[app.id]]
                : "不能进入此应用，已有业务记录保留。"}
            </small>
          </Field>
          <details className="team-role-reference">
            <summary>查看此应用的角色说明</summary>
            <dl>
              {Object.entries(app.roles).map(([id, name]) => (
                <div key={id}>
                  <dt>{name}</dt>
                  <dd>{app.role_help[id]}</dd>
                </div>
              ))}
            </dl>
          </details>
        </section>
      )}
    </div>
  );
}
