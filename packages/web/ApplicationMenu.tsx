import { Check, ChevronDown, ChevronRight, Search } from "lucide-react";
import { useState } from "react";
import {
  reconcileGroups,
  type ApplicationGroup,
} from "../contracts/application-layout";
import { moduleIcon } from "./ModuleIcon";
type Entry = {
  id: string;
  name: string;
  description: string;
  path: string;
  icon: string;
  color: string;
};
/** Uses the same saved personal groups as the home; search includes collapsed groups. */
export function ApplicationMenu({
  applications,
  groups = [],
  active,
}: {
  applications: Entry[];
  groups?: ApplicationGroup[];
  active?: string;
}) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const search = query.trim().toLocaleLowerCase();
  const byId = new Map(applications.map((app) => [app.id, app]));
  return (
    <div className="oa-grouped-app-menu">
      <label className="oa-search">
        <Search size={16} />
        <input
          aria-label="搜索切换应用"
          placeholder="搜索应用"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      {reconcileGroups(applications, groups).map((group) => {
        const entries = group.applications
          .map((id) => byId.get(id)!)
          .filter((app) =>
            (app.name + " " + app.description)
              .toLocaleLowerCase()
              .includes(search),
          );
        if (!entries.length) return null;
        const open = !!search || (expanded[group.id] ?? !group.collapsed);
        return (
          <section key={group.id} aria-label={`${group.name}分组`}>
            <button
              className="oa-app-menu-group"
              type="button"
              aria-expanded={open}
              onClick={() => setExpanded({ ...expanded, [group.id]: !open })}
            >
              {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              <span>{group.name}</span>
              <span>{entries.length}</span>
            </button>
            {open &&
              entries.map((app) => {
                const Icon = moduleIcon(app.icon);
                return (
                  <a
                    key={app.id}
                    href={app.path}
                    aria-current={active === app.id ? "page" : undefined}
                  >
                    <Icon size={18} style={{ color: app.color }} />
                    <span>{app.name}</span>
                    {active === app.id && <Check size={15} />}
                  </a>
                );
              })}
          </section>
        );
      })}
      {!applications.some((app) =>
        (app.name + " " + app.description).toLocaleLowerCase().includes(search),
      ) && <p>没有匹配的应用</p>}
    </div>
  );
}
