import { GrantEditor } from "./GrantEditor";
import { ApplicationPermissions } from "./ApplicationPermissions";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ModuleManifest } from "../../../packages/contracts/modules";
import {
  api,
  currentTeamId,
  dateLabel,
  mutate,
} from "../../../packages/web/api";
import { PageHeading, SectionNav } from "../../../packages/web/AppShell";
import {
  Badge,
  Button,
  Empty,
  Field,
  Form,
  Modal,
} from "../../../packages/web/ui";
const roleNames: Record<string, string> = {
  owner: "所有者",
  admin: "管理员",
  member: "成员",
};
const statusNames: Record<string, string> = {
  pending: "待接受",
  accepted: "已接受",
  declined: "已拒绝",
  cancelled: "已取消",
  expired: "已过期",
  active: "在团队",
  left: "已退出",
  removed: "已移除",
};
function DepartureChecklist({
  teamId,
  modules: granted,
  catalog,
}: {
  teamId: string;
  modules: string[];
  catalog: Record<string, ModuleManifest>;
}) {
  const items = granted.flatMap((m) =>
    (catalog[m]?.departure || []).map((item) => ({
      ...item,
      path: `apps/${m}/` + item.path,
    })),
  );
  if (!items.length) return null;
  return (
    <section className="team-departure" aria-label="离队前检查">
      <h3>离队前检查</h3>
      <p>
        请先在各应用中完成事项处理或移交。退出后如需继续处理，须由管理员重新邀请并恢复相应应用权限。
      </p>
      {items.map((item) => (
        <div key={item.path}>
          <a
            className="oa-text-link"
            href={`/t/${teamId}/${item.path}`}
            target="_blank"
            rel="noreferrer"
          >
            {item.label} ↗
          </a>
          <span>{item.note}</span>
        </div>
      ))}
      <p className="oa-muted">
        以上为检查入口，不代表事项已经完成。退出后不会自动移交或归档。
      </p>
    </section>
  );
}
function auditChanges(
  entry: any,
  members: any[],
  modules: Record<string, ModuleManifest>,
): string[] {
  const moduleIds = Object.keys(modules);
  const d = entry.detail || {};
  const name = (id: string) =>
    members.find((m) => m.user_id === id)?.name || "已离开成员";
  const grantName = (m: (typeof moduleIds)[number], role?: string) =>
    role ? modules[m].roles[role] : "未授权";
  if (entry.action === "创建团队") return ["团队名称：" + d.name];
  if (entry.action === "修改团队名称") return [d.before + " → " + d.after];
  if (entry.action === "修改成员与应用授权") {
    const changes: string[] = [];
    if (d.before.title !== d.after.title)
      changes.push(
        `团队内职务：${d.before.title || "未填写"} → ${d.after.title || "未填写"}`,
      );
    if (d.before.role !== d.after.role)
      changes.push(
        `团队角色：${roleNames[d.before.role]} → ${roleNames[d.after.role]}`,
      );
    for (const m of moduleIds) {
      const old = d.before.grants.find((g: any) => g.module_id === m);
      const before = grantName(m, old?.role);
      const after = grantName(m, d.after.grants[m]);
      if (before !== after)
        changes.push(`${modules[m].name}：${before} → ${after}`);
    }
    return changes;
  }
  if (entry.action === "邀请成员")
    return moduleIds
      .filter((m) => d.grants[m])
      .map((m) => modules[m].name + "：" + grantName(m, d.grants[m]));
  if (d.from && d.to) return [`所有者：${name(d.from)} → ${name(d.to)}`];
  if (d.to) return ["接任人：" + name(d.to)];
  return [];
}
type TeamSettingsBase = {
  team: {
    id: string;
    code: string;
    name: string;
    owner_user_id: string;
    revision: number;
    created_at: string;
  };
  contacts: { name: string; email: string; role: "owner" | "admin" }[];
  ownModules: string[];
  modules: Record<string, ModuleManifest>;
  transfers: {
    id: string;
    to_user_id: string;
    to_name: string;
    expires_at: string;
  }[];
};
export type TeamSettingsData = TeamSettingsBase &
  (
    | { role: "member" }
    | {
        role: "owner" | "admin";
        members: {
          id: string;
          user_id: string;
          name: string;
          email: string;
          title: string;
          role: "admin" | "member";
          team_role: "owner" | "admin" | "member";
          status: string;
          active: number;
        }[];
        grants: {
          user_id: string;
          module_id: string;
          role: string;
        }[];
        invitations: {
          id: string;
          email: string;
          status: string;
          expires_at: string;
          delivery_status: "not_sent" | "sent" | "failed";
        }[];
        audit: {
          id: string;
          entity_id: string;
          action: string;
          actor_name: string;
          created_at: string;
          detail: any;
        }[];
      }
  );
export function TeamSettings({
  user,
  toast,
}: {
  user: any;
  toast: (s: string) => void;
}) {
  const [data, setData] = useState<TeamSettingsData | null>(null),
    [error, setError] = useState("");
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    try {
      const next = await api<TeamSettingsData>(
        "platform",
        `/teams/${currentTeamId}`,
      );
      if (request === sequence.current) {
        setData(next);
        setError("");
      }
    } catch (e: any) {
      if (request === sequence.current) {
        setData(null);
        setError(e.message);
      }
    }
  }, []);
  useEffect(() => {
    void refresh();
    const tick = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const timer = setInterval(tick, 30000);
    window.addEventListener("focus", tick);
    window.addEventListener("oa-applications-change", tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", tick);
      window.removeEventListener("oa-applications-change", tick);
    };
  }, [refresh]);
  if (!data)
    return error ? (
      <div className="oa-error">{error}</div>
    ) : (
      <div className="oa-loading">正在加载团队…</div>
    );
  return (
    <TeamSettingsView
      key={data.role}
      data={data}
      user={user}
      refresh={refresh}
      toast={toast}
      initialSection={
        new URLSearchParams(location.search).get("section") || "basic"
      }
      initialApplication={
        new URLSearchParams(location.search).get("application") || ""
      }
      initialMemberView={
        new URLSearchParams(location.search).get("view") || "members"
      }
    />
  );
}
export function TeamSettingsView({
  data,
  user,
  refresh,
  toast,
  initialSection = "basic",
  initialApplication = "",
  initialMemberView = "members",
}: {
  data: TeamSettingsData;
  user: { id: string };
  refresh: () => Promise<void>;
  toast: (s: string) => void;
  initialSection?: string;
  initialApplication?: string;
  initialMemberView?: string;
}) {
  const [modal, setModal] = useState<any>(null),
    [grants, setGrants] = useState<Record<string, string>>({}),
    [link, setLink] = useState(""),
    [inviteMail, setInviteMail] = useState<{
      id: string;
      email: string;
      sent: boolean;
    } | null>(null),
    [tab, setTab] = useState(
      data.role !== "member" &&
        ["members", "permissions", "audit"].includes(initialSection)
        ? initialSection
        : "basic",
    ),
    [memberQuery, setMemberQuery] = useState(""),
    [memberStatus, setMemberStatus] = useState("active"),
    [selectedApp, setSelectedApp] = useState(initialApplication),
    [memberView, setMemberView] = useState(
      initialMemberView === "invitations" ? "invitations" : "members",
    );
  function navigate(
    section: string,
    application = "",
    view = "members",
    replace = false,
  ) {
    setTab(section);
    setSelectedApp(application);
    setMemberView(view);
    const params = new URLSearchParams();
    if (section !== "basic") params.set("section", section);
    if (application) params.set("application", application);
    if (view === "invitations") params.set("view", view);
    const target = location.pathname + (params.size ? "?" + params : "");
    if (target !== location.pathname + location.search)
      history[replace ? "replaceState" : "pushState"](null, "", target);
  }
  useEffect(() => {
    const pop = () => {
      const q = new URLSearchParams(location.search);
      setTab(
        data.role !== "member" &&
          ["members", "permissions", "audit"].includes(q.get("section") || "")
          ? q.get("section")!
          : "basic",
      );
      setSelectedApp(q.get("application") || "");
      setMemberView(
        q.get("view") === "invitations" ? "invitations" : "members",
      );
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, [data.role]);
  const openModal = (value: any) =>
    setModal({ ...value, revision: data.team.revision });
  const perform = async (path: string, body: any = {}, method = "POST") => {
    const result = await mutate(
      "platform",
      `/teams/${currentTeamId}${path}`,
      body,
      method,
      { "If-Match": String(modal?.revision ?? data.team.revision) },
    );
    setModal(null);
    await refresh();
    window.dispatchEvent(new Event("oa-team-change"));
    toast("已保存");
    return result;
  };
  const modules = data.modules,
    moduleIds = Object.keys(modules);
  const catalogKey = JSON.stringify(modules);
  const previousCatalog = useRef(catalogKey);
  useEffect(() => {
    if (previousCatalog.current === catalogKey) return;
    previousCatalog.current = catalogKey;
    if (modal && ["member", "invite"].includes(modal.kind)) {
      setModal(null);
      toast("应用配置已变化，请重新打开权限窗口配置。");
    }
    if (selectedApp && !modules[selectedApp])
      navigate("permissions", "", "members", true);
  }, [catalogKey, modal, moduleIds.length, tab, toast]);
  const manage = data.role !== "member",
    owner = data.role === "owner";
  const editMember = (member: any, kind = "member", module = "") => {
    if (!manage) return;
    const assigned = data.grants.filter((g) => g.user_id === member.user_id);
    setGrants(Object.fromEntries(assigned.map((g) => [g.module_id, g.role])));
    openModal({ kind, member, module });
  };
  const changes: string[] = [];
  if (manage && modal) {
    if (
      modal.proposedTitle !== undefined &&
      modal.proposedTitle !== modal.member.title
    )
      changes.push(
        `团队内职务：${modal.member.title || "未填写"} → ${modal.proposedTitle || "未填写"}`,
      );
    if (modal.proposedRole && modal.proposedRole !== modal.member.role)
      changes.push(
        `团队角色：${roleNames[modal.member.role]} → ${roleNames[modal.proposedRole]}`,
      );
    if (modal.kind === "member")
      for (const m of moduleIds) {
        const old = data.grants.find(
          (g) => g.user_id === modal.member.user_id && g.module_id === m,
        );
        if ((old?.role || "") === (grants[m] || "")) continue;
        const label = (role: string) =>
          role ? modules[m].roles[role] : "未授权";
        changes.push(
          `${modules[m].name}：${label(old?.role || "")} → ${label(grants[m] || "")}`,
        );
      }
  }
  const visibleMembers = manage
    ? data.members.filter(
        (m: any) =>
          (!memberStatus ||
            (memberStatus === "active"
              ? m.status === "active"
              : m.status !== "active")) &&
          [m.name, m.email, m.title]
            .join(" ")
            .toLowerCase()
            .includes(memberQuery.toLowerCase()),
      )
    : [];
  return (
    <>
      <PageHeading
        title="团队管理"
        actions={
          <>
            {manage && tab === "basic" && (
              <Button secondary onClick={() => openModal({ kind: "rename" })}>
                修改名称
              </Button>
            )}
            {manage && tab === "members" && (
              <Button
                onClick={() => {
                  setGrants({});
                  setLink("");
                  openModal({ kind: "invite" });
                }}
              >
                邀请成员
              </Button>
            )}
          </>
        }
      />
      <div className={manage ? "team-workspace" : ""}>
        {manage && (
          <nav className="team-navigation oa-panel" aria-label="团队管理分区">
            {[
              { id: "basic", label: "团队资料" },
              { id: "members", label: "成员管理" },
              { id: "permissions", label: "应用授权" },
              { id: "audit", label: "管理记录" },
            ].map((item) => (
              <button
                key={item.id}
                aria-current={tab === item.id ? "page" : undefined}
                onClick={() => navigate(item.id)}
              >
                {item.label}
              </button>
            ))}
          </nav>
        )}
        <div className="team-section-content">
          {manage &&
            tab === "permissions" &&
            (selectedApp && modules[selectedApp] ? (
              <>
                <div className="team-section-heading">
                  <div>
                    <button
                      className="oa-text-link"
                      onClick={() => navigate("permissions")}
                    >
                      ← 应用授权
                    </button>
                    <h2>{modules[selectedApp].name} · 成员授权</h2>
                  </div>
                </div>
                <ApplicationPermissions
                  app={modules[selectedApp]}
                  members={data.members}
                  grants={data.grants}
                  onEdit={(member) => editMember(member, "member", selectedApp)}
                />
              </>
            ) : (
              <section className="oa-panel oa-panel-body">
                <h2>应用授权</h2>
                <p className="oa-muted">选择已安装的应用，为成员设置岗位。</p>
                {moduleIds.length ? (
                  <div className="team-app-permission-list">
                    {moduleIds.map((id) => (
                      <button
                        key={id}
                        className="team-app-permission-item"
                        onClick={() => navigate("permissions", id)}
                      >
                        <strong>{modules[id].name}</strong>
                        <span className="oa-text-link">成员授权 →</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <Empty>尚未安装应用，可从首页进入应用市场选择。</Empty>
                )}
              </section>
            ))}
          {manage && tab === "members" && (
            <SectionNav
              label="成员管理视图"
              items={[
                { id: "members", label: "团队成员" },
                {
                  id: "invitations",
                  label: "发出的邀请",
                  count: data.invitations.filter((i) => i.status === "pending")
                    .length,
                },
              ]}
              value={memberView}
              onChange={(view) => navigate("members", "", view)}
            />
          )}
          {tab === "basic" && (
            <section className="oa-panel oa-panel-body">
              <h2>{data.team.name}</h2>
              <div className="oa-inline">
                <Badge>{roleNames[data.role]}</Badge>
                <span>创建于 {dateLabel(data.team.created_at)}</span>
                <span className="oa-muted">团队编号 {data.team.code}</span>
                <button
                  className="oa-text-link"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(data.team.code);
                      toast("团队编号已复制");
                    } catch {
                      toast("复制失败，请手动选择团队编号复制");
                    }
                  }}
                >
                  复制编号
                </button>
              </div>
              <div className="team-setup" id="contacts">
                <h3>管理联系人</h3>
                <p>
                  应用授权、恢复访问或成员移交，请联系本团队的所有者或管理员。
                </p>
                <div className="team-contacts">
                  {data.contacts.map((contact) => (
                    <div key={contact.email}>
                      <strong>{contact.name}</strong>{" "}
                      <Badge>{roleNames[contact.role]}</Badge>
                      <a
                        className="oa-text-link"
                        href={`mailto:${contact.email}`}
                      >
                        {contact.email}
                      </a>
                    </div>
                  ))}
                  {!data.contacts.length && (
                    <p>暂无有效管理联系人，请联系团队所有者恢复账号后处理。</p>
                  )}
                </div>
              </div>
              {owner &&
                !data.transfers.length &&
                data.members.some(
                  (m) =>
                    m.user_id !== user.id && m.status === "active" && m.active,
                ) && (
                  <div className="team-owner-action">
                    <div>
                      <h3>团队所有权</h3>
                      <p className="oa-muted">
                        转交须由接任成员确认，完成后您将成为管理员。
                      </p>
                    </div>
                    <Button
                      secondary
                      onClick={() => openModal({ kind: "transfer" })}
                    >
                      转交所有权
                    </Button>
                  </div>
                )}
            </section>
          )}
          {tab === "basic" &&
            data.transfers?.map((t: any) => (
              <section
                key={t.id}
                className="oa-panel oa-panel-body"
                style={{ marginTop: 20 }}
              >
                <h3>所有权转交</h3>
                <p>
                  接任者：{t.to_name} · 有效期：{dateLabel(t.expires_at)}
                </p>
                <Form
                  submit={t.to_user_id === user.id ? "接受所有权" : "取消转交"}
                  onSubmit={async () => {
                    await perform(
                      `/ownership/${t.id}` +
                        (t.to_user_id === user.id ? "/accept" : ""),
                      {},
                      t.to_user_id === user.id ? "POST" : "DELETE",
                    );
                  }}
                >
                  <span>
                    {t.to_user_id === user.id
                      ? "接受后，您将负责本团队的管理。"
                      : "确认前仍由当前所有者管理团队。"}
                  </span>
                </Form>
              </section>
            ))}
          {manage && (
            <>
              {tab === "members" && memberView === "members" && (
                <>
                  <div className="oa-toolbar team-member-toolbar">
                    <input
                      aria-label="搜索团队成员"
                      placeholder="搜索姓名、邮箱或职务"
                      value={memberQuery}
                      onChange={(e) => setMemberQuery(e.target.value)}
                    />
                    <select
                      aria-label="成员状态"
                      value={memberStatus}
                      onChange={(e) => setMemberStatus(e.target.value)}
                    >
                      <option value="active">在团队</option>
                      <option value="departed">已离开</option>
                      <option value="">全部成员</option>
                    </select>
                    {(memberQuery || memberStatus !== "active") && (
                      <button
                        className="oa-text-link"
                        onClick={() => {
                          setMemberQuery("");
                          setMemberStatus("active");
                        }}
                      >
                        清除筛选
                      </button>
                    )}
                    <span className="oa-muted">
                      共 {visibleMembers.length} 位成员
                    </span>
                  </div>
                  <div className="oa-panel oa-table-wrap oa-data-table">
                    <table className="oa-table">
                      <thead>
                        <tr>
                          <th>成员</th>
                          <th>团队角色</th>
                          <th>团队内职务</th>
                          <th>应用授权</th>
                          <th>账号状态</th>
                          <th>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleMembers.map((m: any) => (
                          <tr key={m.id}>
                            <td>
                              <strong>{m.name}</strong>
                              <span className="oa-sub">{m.email}</span>
                              {m.status !== "active" && (
                                <Badge>{statusNames[m.status]}</Badge>
                              )}
                            </td>
                            <td>{roleNames[m.team_role]}</td>
                            <td>{m.title || "—"}</td>
                            <td>
                              {data.grants.filter(
                                (g) => g.user_id === m.user_id,
                              ).length
                                ? data.grants.filter(
                                    (g) => g.user_id === m.user_id,
                                  ).length + " 个应用"
                                : "—"}
                            </td>
                            <td>{m.active ? "正常" : "已停用"}</td>
                            <td>
                              {m.status === "active" && (
                                <div className="oa-actions">
                                  <button
                                    className="oa-text-link"
                                    onClick={() => editMember(m, "identity")}
                                  >
                                    编辑成员
                                  </button>
                                  {m.user_id !== data.team.owner_user_id &&
                                    m.user_id !== user.id &&
                                    (owner || m.team_role === "member") && (
                                      <button
                                        className="oa-text-link danger"
                                        onClick={() =>
                                          openModal({
                                            kind: "remove",
                                            member: m,
                                          })
                                        }
                                      >
                                        移除
                                      </button>
                                    )}
                                </div>
                              )}
                            </td>
                          </tr>
                        ))}
                        {!visibleMembers.length && (
                          <tr>
                            <td colSpan={6}>
                              <Empty>
                                {memberQuery
                                  ? "没有匹配的团队成员，请调整搜索词或清除筛选"
                                  : memberStatus === "departed"
                                    ? "暂无已离开的成员"
                                    : "暂无成员"}
                              </Empty>
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
              {tab === "members" && memberView === "invitations" && (
                <>
                  <div className="oa-panel">
                    <table className="oa-table">
                      <thead>
                        <tr>
                          <th>受邀邮箱</th>
                          <th>状态</th>
                          <th>邮件发送</th>
                          <th>有效期</th>
                          <th>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.invitations.map((i: any) => (
                          <tr key={i.id}>
                            <td>{i.email}</td>
                            <td>{statusNames[i.status]}</td>
                            <td>
                              {
                                {
                                  not_sent: "未发送",
                                  sent: "已提交发送",
                                  failed: "发送失败",
                                }[
                                  i.delivery_status as
                                    "not_sent" | "sent" | "failed"
                                ]
                              }
                            </td>
                            <td>{dateLabel(i.expires_at)}</td>
                            <td>
                              {i.status === "pending" && (
                                <button
                                  className="oa-text-link"
                                  onClick={() =>
                                    openModal({
                                      kind: "cancelInvite",
                                      invite: i,
                                    })
                                  }
                                >
                                  取消邀请
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {!data.invitations.length && <Empty>暂无邀请</Empty>}
                  </div>
                </>
              )}
              {tab === "audit" && (
                <>
                  <div className="oa-panel">
                    <table className="oa-table">
                      <thead>
                        <tr>
                          <th>时间</th>
                          <th>操作人</th>
                          <th>对象</th>
                          <th>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.audit.map((a: any) => {
                          const changes = auditChanges(
                            a,
                            data.members,
                            modules,
                          );
                          const subject =
                            data.members.find(
                              (m: any) => m.user_id === a.entity_id,
                            )?.name ||
                            data.invitations.find(
                              (i: any) => i.id === a.entity_id,
                            )?.email ||
                            (a.entity_id === data.team.id
                              ? data.team.name
                              : "—");
                          return (
                            <tr key={a.id}>
                              <td>{dateLabel(a.created_at)}</td>
                              <td>{a.actor_name}</td>
                              <td>{subject}</td>
                              <td>
                                {a.action}
                                {changes.length > 0 && (
                                  <details>
                                    <summary>查看变更内容</summary>
                                    <ul className="team-audit-detail">
                                      {changes.map((change, i) => (
                                        <li key={i}>{change}</li>
                                      ))}
                                    </ul>
                                  </details>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </>
          )}
          {tab === "basic" && !owner && (
            <div className="oa-actions" style={{ marginTop: 24 }}>
              <Button
                secondary
                danger
                onClick={() => openModal({ kind: "leave" })}
              >
                退出团队
              </Button>
            </div>
          )}
        </div>
      </div>
      {link && (
        <Modal title="邀请链接已生成" onClose={() => setLink("")}>
          <Field label="邀请链接">
            <input
              readOnly
              value={location.origin + link}
              onFocus={(e) => e.target.select()}
            />
          </Field>
          <p>
            仅 {inviteMail?.email}{" "}
            验证邮箱后可接受此邀请。重新邀请会使旧链接失效。
          </p>
          {inviteMail && (
            <Form
              submit={inviteMail.sent ? "再次发送邀请邮件" : "发送邀请邮件"}
              onSubmit={async () => {
                await mutate(
                  "platform",
                  `/teams/${currentTeamId}/invitations/${inviteMail.id}/send`,
                  {
                    token: new URLSearchParams(link.split("?")[1]).get("token"),
                  },
                );
                setInviteMail({ ...inviteMail, sent: true });
                await refresh();
                toast("邀请邮件已提交发送");
              }}
            >
              <p>
                {inviteMail.sent
                  ? "已发送。请受邀人检查收件箱及垃圾邮件；也可复制链接。"
                  : "可直接发送邀请邮件，或复制链接自行转发。"}
              </p>
            </Form>
          )}
          <Button
            onClick={async () => {
              await navigator.clipboard.writeText(location.origin + link);
              toast("已复制");
            }}
          >
            复制链接
          </Button>
        </Modal>
      )}
      {modal && (
        <Modal
          wide={modal.kind === "invite"}
          title={
            (
              {
                rename: "修改团队名称",
                invite: "邀请成员",
                member: "设置应用角色",
                identity: "编辑成员",
                remove: "移除成员",
                transfer: "转交所有权",
                leave: "退出团队",
                cancelInvite: "取消邀请",
              } as any
            )[modal.kind]
          }
          onClose={() => setModal(null)}
        >
          <Form
            onCancel={() => setModal(null)}
            onSuccess={() => {
              if (modal.kind === "leave") location.href = "/";
            }}
            submit={
              (
                {
                  invite: "生成邀请链接",
                  member: "保存角色",
                  identity: "保存成员",
                  rename: "保存名称",
                  remove: "确认移除",
                  transfer: "发起转交",
                  leave: "退出团队",
                  cancelInvite: "取消邀请",
                } as Record<string, string>
              )[modal.kind]
            }
            submitDanger={["remove", "leave"].includes(modal.kind)}
            onSubmit={async (f) => {
              if (modal.kind === "rename")
                await perform("", { name: f.get("name") }, "PATCH");
              if (modal.kind === "invite") {
                const r = await perform("/invitations", {
                  email: f.get("email"),
                  grants,
                });
                setInviteMail({
                  id: r.id,
                  email: String(f.get("email")),
                  sent: false,
                });
                setLink(r.url);
              }
              if (["member", "identity"].includes(modal.kind))
                await perform(
                  `/members/${modal.member.user_id}`,
                  {
                    role: f.get("role") || modal.member.role,
                    title:
                      modal.kind === "identity"
                        ? f.get("title")
                        : modal.member.title,
                    grants,
                  },
                  "PATCH",
                );
              if (modal.kind === "remove")
                await perform(`/members/${modal.member.user_id}`, {}, "DELETE");
              if (modal.kind === "cancelInvite")
                await perform(`/invitations/${modal.invite.id}`, {}, "DELETE");
              if (modal.kind === "transfer")
                await perform("/ownership", { user_id: f.get("successor") });
              if (modal.kind === "leave") {
                await mutate(
                  "platform",
                  `/teams/${currentTeamId}/leave`,
                  {},
                  "POST",
                  { "If-Match": String(modal?.revision ?? data.team.revision) },
                );
              }
            }}
          >
            <p className="oa-muted">团队编号：{data.team.code}</p>
            {modal.kind === "rename" && (
              <Field label="团队名称" required>
                <input
                  name="name"
                  defaultValue={data.team.name}
                  maxLength={100}
                  required
                />
              </Field>
            )}
            {modal.kind === "invite" && (
              <>
                <Field label="受邀邮箱" required>
                  <input name="email" type="email" maxLength={190} required />
                </Field>
                {!!moduleIds.length && (
                  <>
                    <h3>初始应用权限</h3>
                    <GrantEditor
                      value={grants}
                      onChange={setGrants}
                      modules={modules}
                    />
                  </>
                )}
              </>
            )}
            {manage && ["member", "identity"].includes(modal.kind) && (
              <>
                <p>
                  <strong>{modal.member.name}</strong> · {modal.member.email}
                </p>
                {modal.revision !== data.team.revision && (
                  <p className="oa-warning">
                    团队配置已有变化。请关闭此窗口后重新打开，再保存新的设置。
                  </p>
                )}
                {modal.kind === "member" && modules[modal.module] && (
                  <Field
                    label={modules[modal.module].name + "角色"}
                    optional={false}
                  >
                    <select
                      value={grants[modal.module] || ""}
                      onChange={(e) => {
                        const next = { ...grants };
                        if (e.target.value) next[modal.module] = e.target.value;
                        else delete next[modal.module];
                        setGrants(next);
                      }}
                    >
                      <option value="">未授权</option>
                      {Object.entries(modules[modal.module].roles).map(
                        ([id, name]) => (
                          <option key={id} value={id}>
                            {name}
                          </option>
                        ),
                      )}
                    </select>
                    <small className="oa-field-hint">
                      {grants[modal.module]
                        ? modules[modal.module].role_help[grants[modal.module]]
                        : "不能进入此应用，已有业务记录保留。"}
                    </small>
                  </Field>
                )}
                {modal.kind === "identity" && (
                  <div className="oa-grid team-member-fields">
                    <Field label="团队内职务" optional>
                      <input
                        name="title"
                        value={modal.proposedTitle ?? modal.member.title}
                        onChange={(e) =>
                          setModal({ ...modal, proposedTitle: e.target.value })
                        }
                        maxLength={100}
                      />
                    </Field>
                    {owner &&
                    modal.member.user_id !== data.team.owner_user_id ? (
                      <Field label="团队角色" optional={false}>
                        <select
                          name="role"
                          value={modal.proposedRole ?? modal.member.role}
                          onChange={(e) =>
                            setModal({ ...modal, proposedRole: e.target.value })
                          }
                        >
                          <option value="member">成员</option>
                          <option value="admin">管理员</option>
                        </select>
                      </Field>
                    ) : (
                      <Field label="团队角色" optional={false}>
                        <span>{roleNames[modal.member.team_role]}</span>
                      </Field>
                    )}
                  </div>
                )}
                {changes.length > 0 && (
                  <aside
                    className="team-permission-preview"
                    aria-label="变更预览"
                  >
                    <h3>变更预览</h3>
                    {changes.map((change, i) => (
                      <p key={i}>{change}</p>
                    ))}
                    <small>
                      {modal.kind === "member"
                        ? "保存后立即生效。撤销权限不删除业务记录。"
                        : "仅修改成员在本团队的身份信息。"}
                    </small>
                  </aside>
                )}
              </>
            )}
            {modal.kind === "remove" && (
              <p>
                移除 {modal.member.name}{" "}
                后，其在本团队的访问权限将立即撤销，业务记录保留。请先在各应用完成事项移交；本人确认环节不能由他人代办。
              </p>
            )}
            {modal.kind === "transfer" && manage && (
              <>
                <Field label="接任成员" required>
                  <select name="successor" defaultValue="" required>
                    <option value="" disabled>
                      选择接任成员
                    </option>
                    {data.members
                      .filter(
                        (m) =>
                          m.status === "active" &&
                          m.active &&
                          m.user_id !== user.id,
                      )
                      .map((m) => (
                        <option key={m.user_id} value={m.user_id}>
                          {m.name} · {m.email}
                        </option>
                      ))}
                  </select>
                </Field>
                <p>
                  对方确认接任后，您将成为团队管理员。确认前仍由您管理团队。
                </p>
              </>
            )}
            {modal.kind === "leave" && (
              <>
                <p>
                  退出后，本团队的访问权限立即撤销，业务记录保留。再次加入需要管理员发出新邀请并重新授权。
                </p>
                <DepartureChecklist
                  teamId={data.team.id}
                  modules={data.ownModules}
                  catalog={modules}
                />
              </>
            )}
            {modal.kind === "cancelInvite" && (
              <p>取消发给 {modal.invite.email} 的邀请。</p>
            )}
          </Form>
        </Modal>
      )}
    </>
  );
}
