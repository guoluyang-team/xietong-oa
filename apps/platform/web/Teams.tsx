import { useEffect, useRef, useState } from "react";
import { api, dateLabel, mutate } from "../../../packages/web/api";
import { teamColor } from "../../../packages/web/team-display";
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
export function MyTeams({
  data,
  toast,
}: {
  data: any;
  toast: (s: string) => void;
}) {
  const creationRequest = useRef({ name: "", key: "" });
  const [creating, setCreating] = useState(false),
    [query, setQuery] = useState("");
  const teams = data.teams.filter((t: any) =>
    (t.name + t.code).toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <>
      <PageHeading
        title="我的团队"
        actions={
          data.user.email_verified_at && (
            <Button
              onClick={() => {
                creationRequest.current = { name: "", key: "" };
                setCreating(true);
              }}
            >
              创建团队
            </Button>
          )
        }
      />
      {!data.user.email_verified_at ? (
        <section className="oa-panel oa-panel-body">
          <h2>请验证邮箱</h2>
          <p>验证 {data.user.email} 后，即可创建团队或接受邀请。</p>
          <Form
            submit="重新发送验证邮件"
            onSubmit={async () => {
              await mutate("platform", "/auth/resend-verification");
              toast("验证邮件已发送");
            }}
          >
            <span>请在邮箱中打开验证链接。</span>
          </Form>
        </section>
      ) : (
        <>
          <div className="oa-toolbar">
            <input
              aria-label="搜索我的团队"
              placeholder="搜索团队名称或编号"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <span className="oa-muted">共 {teams.length} 个团队</span>
          </div>
          <div className="oa-cards personal-team-cards">
            {teams.map((t: any) => (
              <a className="oa-module-card" key={t.id} href={`/t/${t.id}/`}>
                <div className="oa-inline">
                  <span
                    className="oa-team-avatar"
                    style={{ background: teamColor(t.id) }}
                  >
                    {t.name.slice(0, 1)}
                  </span>
                  <Badge>{roleNames[t.role]}</Badge>
                </div>
                <h2>{t.name}</h2>
                <p>团队编号 {t.code}</p>
                <footer>进入团队 →</footer>
              </a>
            ))}
          </div>
          {!teams.length && (
            <Empty>
              {query
                ? "没有匹配的团队，请调整搜索条件。"
                : "尚未加入团队。可创建团队，或在“收到的邀请”中接受邀请。"}
            </Empty>
          )}
        </>
      )}
      {creating && (
        <Modal title="创建团队" onClose={() => setCreating(false)}>
          <Form
            submit="创建团队"
            onCancel={() => setCreating(false)}
            onSuccess={(t) => {
              location.href = `/t/${t.id}/`;
            }}
            onSubmit={async (f) => {
              const name = String(f.get("name")).trim();
              if (
                creationRequest.current.name !== name ||
                !creationRequest.current.key
              )
                creationRequest.current = { name, key: crypto.randomUUID() };
              return mutate("platform", "/teams", {
                name,
                request_key: creationRequest.current.key,
              });
            }}
          >
            <Field label="团队名称" required>
              <input name="name" maxLength={100} required autoFocus />
            </Field>
            <p className="oa-muted">团队创建后可改名，暂不支持删除。</p>
          </Form>
        </Modal>
      )}
    </>
  );
}
export function IncomingInvitations() {
  const [items, setItems] = useState<any[] | null>(null),
    [error, setError] = useState("");
  const [scope, setScope] = useState("pending");
  async function refresh() {
    try {
      setItems(await api("platform", "/invitations"));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useEffect(() => {
    void refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);
  const visible =
    items?.filter((i) =>
      scope === "pending" ? i.status === "pending" : i.status !== "pending",
    ) || [];
  return (
    <>
      <PageHeading
        title="收到的邀请"
        description="查看发给当前账号的团队邀请，确认后加入团队。"
      />
      <SectionNav
        label="收到的邀请分类"
        value={scope}
        onChange={setScope}
        items={[
          {
            id: "pending",
            label: "待处理",
            count: items?.filter((i) => i.status === "pending").length,
          },
          { id: "history", label: "已处理与失效" },
        ]}
      />
      {error ? (
        <div className="oa-error" role="alert">
          {error}
          <Button secondary onClick={refresh}>
            重新加载
          </Button>
        </div>
      ) : !items ? (
        <div className="oa-loading">正在加载邀请…</div>
      ) : (
        <div className="oa-panel oa-table-wrap oa-data-table personal-invitations">
          <table className="oa-table">
            <thead>
              <tr>
                <th>团队</th>
                <th>邀请人</th>
                <th>状态</th>
                <th>有效期</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((i) => (
                <tr key={i.id}>
                  <td>
                    <strong>{i.team_name}</strong>
                    <span className="oa-sub">{i.team_code}</span>
                  </td>
                  <td>{i.inviter_name}</td>
                  <td>
                    <Badge>{statusNames[i.status]}</Badge>
                  </td>
                  <td>{dateLabel(i.expires_at)}</td>
                  <td>
                    <a
                      className="oa-text-link"
                      href={`/?page=invitation&invitation=${i.id}`}
                    >
                      {i.status === "pending" ? "查看邀请" : "查看详情"}
                    </a>
                  </td>
                </tr>
              ))}
              {!visible.length && (
                <tr>
                  <td colSpan={5}>
                    <Empty>
                      {scope === "pending"
                        ? "暂无待处理邀请。收到邀请后会显示在这里。"
                        : "暂无已处理或失效的邀请。"}
                    </Empty>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
export function Invitation() {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState("");
  const token = new URLSearchParams(location.search).get("token") || "";
  const invitationId = new URLSearchParams(location.search).get("invitation");
  const endpoint = invitationId
    ? `/invitations/by-id/${invitationId}`
    : `/invitations/${token}`;
  useEffect(() => {
    api("platform", endpoint)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [endpoint]);
  return (
    <>
      <PageHeading
        title="邀请详情"
        breadcrumb={
          <a className="oa-text-link" href="/?page=invitations">
            ← 收到的邀请
          </a>
        }
      />
      {error && <div className="oa-error">{error}</div>}
      {!data && !error && <div className="oa-loading">正在加载邀请…</div>}
      {data && (
        <section className="oa-panel oa-panel-body">
          <h2>{data.team.name}</h2>
          <p>
            {data.inviter} 邀请您加入团队 · 编号 {data.team.code}
          </p>
          <p>
            状态：{statusNames[data.status]} · 有效期：
            {dateLabel(data.expires_at)}
          </p>
          {Object.keys(data.grants).length > 0 ? (
            <h3>加入后的应用角色</h3>
          ) : (
            <p className="oa-muted">
              加入后可查看团队资料；业务应用需由团队管理员另行授权。
            </p>
          )}
          <div className="oa-actions">
            {Object.entries(data.grants).map(([m, r]) => (
              <Badge key={m}>
                {data.modules[m].name} · {data.modules[m].roles[r as string]}
              </Badge>
            ))}
          </div>
          {data.status === "pending" && (
            <Form
              submit="接受邀请"
              secondarySubmit={{ label: "拒绝邀请", value: "decline" }}
              onSuccess={(destination) => {
                location.href = destination;
              }}
              onSubmit={async (_f, action) => {
                const d = await mutate(
                  "platform",
                  `${endpoint}/${action === "decline" ? "decline" : "accept"}`,
                );
                return action === "decline"
                  ? "/?page=invitations"
                  : `/t/${d.team_id}/`;
              }}
            >
              <span>请确认团队和权限后加入。</span>
            </Form>
          )}
        </section>
      )}
    </>
  );
}
export function VerifyEmail() {
  const [result, setResult] = useState("正在验证邮箱…"),
    [done, setDone] = useState(false);
  useEffect(() => {
    mutate("platform", "/auth/verify-email", {
      token: new URLSearchParams(location.search).get("token"),
    })
      .then(() => {
        setResult("邮箱验证完成");
        setDone(true);
      })
      .catch((e) => setResult(e.message));
  }, []);
  return (
    <div className="oa-main">
      <section className="oa-panel oa-panel-body">
        <h1>{result}</h1>
        {!done && (
          <p>
            链接可能已过期或已重新发送。请登录后重新发送验证邮件，再打开最新邮件中的链接。
          </p>
        )}
        <a className="oa-button" href="/">
          {done ? "进入平台" : "返回登录"}
        </a>
      </section>
    </div>
  );
}
