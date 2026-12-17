import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AppManifest,
  AppOperation,
  InstallationState,
} from "../../../packages/contracts/apps";
import {
  installationLabels,
  operationLabels,
} from "../../../packages/contracts/apps";
import {
  api,
  currentTeamId,
  dateLabel,
  mutate,
} from "../../../packages/web/api";
import { moduleIcon } from "../../../packages/web/ModuleIcon";
import { SectionNav } from "../../../packages/web/AppShell";
import {
  Badge,
  Button,
  Empty,
  Field,
  Form,
  Modal,
} from "../../../packages/web/ui";
import "./marketplace.css";

type Release = {
  id: string;
  app_id: string;
  version: string;
  manifest: AppManifest;
  publisher: string;
  official: boolean;
  publisher_team_id: string;
  review: string;
  validation: string;
  validation_report?: any;
  review_note: string;
  quarantined: boolean;
};
type Installation = {
  id: string;
  app_id: string;
  release_id: string;
  state: InstallationState;
  generation: number;
  revision: number;
  manifest: AppManifest;
  publisher: string;
  official: boolean;
};
type Market = {
  can_manage: boolean;
  team: { id: string; code: string; name: string };
  releases: Release[];
  installations: Installation[];
  publisher: any;
  keys: any[];
  operations: any[];
  worker_ready: boolean;
};
const phaseNames: Record<string, string> = {
  queued: "等待执行",
  freezing: "暂停业务",
  checking: "检查真实数据",
  preparing: "准备独立资源",
  migrating: "初始化或迁移数据",
  starting: "启动与健康检查",
  publishing: "切换安装版本",
  clearing: "清空数据库与文件",
  releasing: "回收安装资源",
  completed: "已完成",
};
const reviewNames: Record<string, string> = {
  private: "仅团队可用",
  pending: "公开审核中",
  approved: "已公开",
  rejected: "审核未通过",
  withdrawn: "已撤回公开",
};
const capabilityNames: Record<string, string> = {
  directory: "读取本应用授权成员",
  files: "保存本应用文件",
  "app-directory": "读取本团队已安装应用的名称",
};
function AppIdentity({
  manifest,
  publisher,
  official,
}: {
  manifest: AppManifest;
  publisher: string;
  official: boolean;
}) {
  const Icon = moduleIcon(manifest.icon);
  return (
    <div className="market-app-identity">
      <span
        className="market-icon"
        style={{ color: manifest.color, background: manifest.color + "12" }}
      >
        <Icon size={24} />
      </span>
      <div>
        <strong>{manifest.name}</strong>
        <p>
          {publisher}
          {!!official && <Badge>官方</Badge>}
        </p>
      </div>
    </div>
  );
}
function AppFacts({ manifest }: { manifest: AppManifest }) {
  return (
    <>
      <p>{manifest.description}</p>
      <dl className="market-facts">
        <div>
          <dt>版本</dt>
          <dd>{manifest.version}</dd>
        </div>
        <div>
          <dt>分类</dt>
          <dd>{manifest.category}</dd>
        </div>
        <div>
          <dt>支持至</dt>
          <dd>{manifest.support_until}</dd>
        </div>
        <div>
          <dt>应用能力</dt>
          <dd>
            {manifest.capabilities.map((c) => capabilityNames[c]).join("、") ||
              "无需额外平台能力"}
          </dd>
        </div>
        <div>
          <dt>外部连接</dt>
          <dd>不允许连接外网或其他应用</dd>
        </div>
      </dl>
      <h3>成员岗位</h3>
      <div className="market-role-list">
        {Object.entries(manifest.roles).map(([role, value]) => (
          <div key={role}>
            <strong>{value.name}</strong>
            <span>{value.description}</span>
          </div>
        ))}
      </div>
      <h3>版本说明</h3>
      <p className="market-notes">{manifest.release_notes}</p>
    </>
  );
}
export function Applications({
  onChange,
  toast,
  onPermissions,
}: {
  onChange: () => Promise<void>;
  toast: (s: string) => void;
  onPermissions: (app: string) => void;
}) {
  const [data, setData] = useState<Market | null>(null),
    [error, setError] = useState(""),
    [selectedTab, setSelectedTab] = useState(() => {
      const tab = new URLSearchParams(location.search).get("tab");
      return tab === "installed" || tab === "private" ? tab : "public";
    }),
    [query, setQuery] = useState(""),
    [category, setCategory] = useState(""),
    [detail, setDetail] = useState<Installation | null>(null),
    [detailTab, setDetailTab] = useState("version"),
    [release, setRelease] = useState<Release | null>(null),
    [dialog, setDialog] = useState<
      "publisher" | "key" | "upload" | "clear" | "uninstall" | "update" | null
    >(null);
  const tab = data?.can_manage === false ? "public" : selectedTab;
  function setTab(value: string) {
    setSelectedTab(value);
    const url = new URL(location.href);
    if (value === "public") url.searchParams.delete("tab");
    else url.searchParams.set("tab", value);
    history.pushState(null, "", url.pathname + url.search);
  }
  useEffect(() => {
    const pop = () => {
      const value = new URLSearchParams(location.search).get("tab");
      setSelectedTab(
        value === "installed" || value === "private" ? value : "public",
      );
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);
  const sequence = useRef(0),
    previousStatus = useRef("");
  const base = `/teams/${currentTeamId}/marketplace`;
  const refresh = useCallback(async () => {
    const n = ++sequence.current;
    try {
      const next = await api<Market>("platform", base);
      if (n !== sequence.current) return;
      setData(next);
      setError("");
      if (!next.can_manage) setDialog(null);
      setRelease((current) =>
        current ? next.releases.find((r) => r.id === current.id) || null : null,
      );
      setDetail((current) =>
        current
          ? next.installations.find((i) => i.id === current.id) || null
          : null,
      );
      const status = JSON.stringify(
        next.operations.map((o) => [o.id, o.status]),
      );
      if (previousStatus.current && previousStatus.current !== status) {
        await onChange();
        window.dispatchEvent(new Event("oa-applications-change"));
      }
      previousStatus.current = status;
    } catch (e) {
      if (n === sequence.current) {
        setError((e as Error).message);
        setData(null);
        setRelease(null);
        setDetail(null);
        setDialog(null);
      }
    }
  }, [base, onChange]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 3000);
    return () => {
      clearInterval(timer);
      ++sequence.current;
    };
  }, [refresh]);
  async function act(
    action: AppOperation,
    body: Record<string, unknown> = {},
    installation = detail,
  ) {
    const result = await mutate(
      "platform",
      action === "install"
        ? base + "/install"
        : `/teams/${currentTeamId}/installations/${installation!.id}/${action}`,
      { request_key: crypto.randomUUID(), ...body },
      "POST",
      installation ? { "If-Match": String(installation.revision) } : {},
    );
    setDialog(null);
    setRelease(null);
    toast(`${operationLabels[action]}任务已提交，可关闭页面后继续查看进度`);
    await refresh();
    return result;
  }
  async function publish(version: Release, action: string) {
    await mutate("platform", `${base}/releases/${version.id}/${action}`);
    toast(
      action === "submit" ? "已提交公开审核" : "已撤回公开，现有安装仍可使用",
    );
    await refresh();
  }
  const latest = (releases: Release[]) =>
    [...releases].sort((a, b) =>
      b.version.localeCompare(a.version, undefined, { numeric: true }),
    )[0];
  const publicReleases =
    data?.releases.filter(
      (r) =>
        r.review === "approved" && !r.quarantined && r.validation === "passed",
    ) || [];
  const publicApps = [...new Set(publicReleases.map((r) => r.app_id))].map(
    (id) => latest(publicReleases.filter((r) => r.app_id === id)),
  );
  const privateApps =
    data?.releases.filter((r) => r.publisher_team_id === currentTeamId) || [];
  const categories = [...new Set(publicApps.map((a) => a.manifest.category))];
  const filtered = publicApps.filter(
    (r) =>
      (!category || r.manifest.category === category) &&
      `${r.manifest.name} ${r.manifest.description} ${r.publisher}`.includes(
        query,
      ),
  );
  const detailOperations =
    data?.operations.filter((o) => o.installation_id === detail?.id) || [];
  const pending = detailOperations.find((o) =>
    ["queued", "running"].includes(o.status),
  );
  const failed =
    detailOperations[0]?.status === "failed" ? detailOperations[0] : null;
  const updates = detail
    ? data?.releases.filter(
        (r) =>
          r.app_id === detail.app_id &&
          r.validation === "passed" &&
          !r.quarantined &&
          r.version.localeCompare(detail.manifest.version, undefined, {
            numeric: true,
          }) > 0 &&
          r.manifest.database.migrations.some(
            (m) => m.from === detail.manifest.version,
          ),
      ) || []
    : [];
  const update = latest(updates);
  const inspected = detailOperations.find(
    (o) => o.action === "inspect" && o.status === "succeeded",
  )?.result;
  return (
    <>
      {data?.can_manage && (
        <SectionNav
          label="应用空间"
          value={tab}
          onChange={(v) => {
            setTab(v);
            setQuery("");
            setCategory("");
          }}
          items={[
            { id: "public", label: "公开市场" },
            { id: "installed", label: "已安装" },
            { id: "private", label: "团队私有空间" },
          ]}
        />
      )}
      {data && !data.can_manage && (
        <p className="oa-muted">
          浏览公开应用。安装与管理请联系团队所有者或管理员。
        </p>
      )}
      {error && (
        <div className="oa-error" role="alert">
          {error}{" "}
          <Button secondary onClick={refresh}>
            重新加载
          </Button>
        </div>
      )}
      {!data && !error && <div className="oa-loading">正在加载应用市场…</div>}
      {data && (
        <>
          {data.operations.some((o) =>
            ["queued", "running"].includes(o.status),
          ) && (
            <div className="market-job-banner" role="status">
              {data.worker_ready
                ? "应用操作正在后台执行，离开页面不会中断。"
                : "应用操作已排队，正在等待执行器恢复。"}
            </div>
          )}
          {tab === "installed" &&
            (!data.installations.length ? (
              <Empty>
                <p>尚未安装业务应用</p>
                <p>从公开市场选择需要的应用，或安装团队自己的私有应用。</p>
                <Button onClick={() => setTab("public")}>浏览公开市场</Button>
              </Empty>
            ) : (
              <div className="oa-panel">
                <table className="oa-table">
                  <thead>
                    <tr>
                      <th>应用</th>
                      <th>版本</th>
                      <th>状态</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.installations.map((i) => (
                      <tr key={i.id}>
                        <td>
                          <AppIdentity
                            manifest={i.manifest}
                            publisher={i.publisher}
                            official={i.official}
                          />
                        </td>
                        <td>{i.manifest.version}</td>
                        <td>
                          <Badge>{installationLabels[i.state]}</Badge>
                        </td>
                        <td>
                          <div className="oa-actions">
                            {i.state === "ready" && (
                              <a
                                className="oa-text-link"
                                href={`/t/${currentTeamId}/apps/${i.app_id}/`}
                              >
                                打开应用
                              </a>
                            )}
                            <button
                              className="oa-text-link"
                              onClick={() => {
                                setDetail(i);
                                setDetailTab("version");
                              }}
                            >
                              管理应用
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          {tab === "public" && (
            <>
              <div className="oa-toolbar">
                <input
                  aria-label="搜索公开应用"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索应用、用途或发布者"
                />
                <select
                  aria-label="应用分类"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                >
                  <option value="">全部分类</option>
                  {categories.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
                <span className="market-result-count oa-muted">
                  {filtered.length} 个应用
                </span>
              </div>
              {!filtered.length ? (
                <Empty>
                  {publicApps.length
                    ? "没有符合条件的应用"
                    : "公开市场暂时没有已上架应用"}
                </Empty>
              ) : (
                <div className="market-grid">
                  {filtered.map((r) => (
                    <section className="market-card" key={r.app_id}>
                      <AppIdentity
                        manifest={r.manifest}
                        publisher={r.publisher}
                        official={r.official}
                      />
                      <p>{r.manifest.description}</p>
                      <footer>
                        <span>
                          {r.manifest.category} · {r.version}
                          {data.installations.some(
                            (i) => i.app_id === r.app_id,
                          ) && <Badge>已安装</Badge>}
                        </span>
                        <Button secondary onClick={() => setRelease(r)}>
                          查看应用
                        </Button>
                      </footer>
                    </section>
                  ))}
                </div>
              )}
            </>
          )}
          {tab === "private" && (
            <>
              <section className="market-publisher oa-panel oa-panel-body">
                <div>
                  <h3>
                    {data.publisher
                      ? data.publisher.name
                      : "开发团队自己的应用"}
                  </h3>
                  <p>
                    {data.publisher
                      ? `发布命名空间：${data.publisher.namespace}`
                      : "上传符合开发标准的应用，默认仅本团队可见。通过公开审核后，其他团队才能安装。"}
                  </p>
                </div>
                <div className="oa-actions">
                  {data.publisher ? (
                    <>
                      <Button secondary onClick={() => setDialog("key")}>
                        发布公钥
                      </Button>
                      <Button onClick={() => setDialog("upload")}>
                        上传版本
                      </Button>
                    </>
                  ) : (
                    <Button onClick={() => setDialog("publisher")}>
                      创建发布身份
                    </Button>
                  )}
                </div>
              </section>
              <p className="oa-muted">
                发布包使用 Ed25519 签名。私钥保留在开发者电脑，仅登记公钥。
                <a
                  className="oa-text-link"
                  href={`/api/platform/v1/teams/${currentTeamId}/marketplace/sdk`}
                >
                  下载开发工具与标准
                </a>
              </p>
              {!privateApps.length ? (
                <Empty>本团队还没有上传应用版本</Empty>
              ) : (
                <div className="oa-panel">
                  <table className="oa-table">
                    <thead>
                      <tr>
                        <th>应用</th>
                        <th>版本</th>
                        <th>自动检查</th>
                        <th>发布范围</th>
                        <th>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {privateApps.map((r) => (
                        <tr key={r.id}>
                          <td>
                            <AppIdentity
                              manifest={r.manifest}
                              publisher={r.publisher}
                              official={r.official}
                            />
                          </td>
                          <td>{r.version}</td>
                          <td>
                            {
                              (
                                {
                                  pending: "等待检查",
                                  running: "检查中",
                                  passed: "已通过",
                                  failed: "未通过",
                                } as Record<string, string>
                              )[r.validation]
                            }
                          </td>
                          <td>
                            <Badge>
                              {r.quarantined ? "已隔离" : reviewNames[r.review]}
                            </Badge>
                          </td>
                          <td>
                            <button
                              className="oa-text-link"
                              onClick={() => setRelease(r)}
                            >
                              查看版本
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </>
      )}
      {release && (
        <Modal
          wide
          title={release.manifest.name}
          onClose={() => setRelease(null)}
        >
          <AppIdentity
            manifest={release.manifest}
            publisher={release.publisher}
            official={release.official}
          />
          <Field label="版本" required>
            <select
              value={release.id}
              onChange={(e) =>
                setRelease(data!.releases.find((r) => r.id === e.target.value)!)
              }
            >
              {data?.releases
                .filter(
                  (r) =>
                    r.app_id === release.app_id &&
                    (tab === "private" || r.review === "approved"),
                )
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.version}
                  </option>
                ))}
            </select>
          </Field>
          <AppFacts manifest={release.manifest} />
          {release.validation !== "passed" && (
            <div
              className={
                release.validation === "failed" ? "oa-error" : "oa-warning"
              }
            >
              {release.validation === "failed"
                ? release.validation_report?.error ||
                  "自动检查未通过，请修正后上传新版本"
                : "正在执行发布包检查，通过后可安装。"}
            </div>
          )}
          {release.review_note && (
            <p className="oa-warning">审核说明：{release.review_note}</p>
          )}
          {data?.can_manage &&
            release.validation === "passed" &&
            !release.quarantined &&
            (data?.installations.some((i) => i.app_id === release.app_id) ? (
              <p className="market-job-banner">
                本团队已安装此应用。请在“已安装”中管理版本与数据。
              </p>
            ) : (
              <Form
                submit="安装到本团队"
                onCancel={() => setRelease(null)}
                onSubmit={async (f) => {
                  await act(
                    "install",
                    {
                      release_id: release.id,
                      initial_role: f.get("initial_role"),
                      acknowledge_changes: f.get("consent") === "on",
                    },
                    null,
                  );
                  setTab("installed");
                }}
              >
                <Field label="我的初始岗位" required>
                  <select
                    name="initial_role"
                    defaultValue={release.manifest.default_role}
                  >
                    {Object.entries(release.manifest.roles).map(([r, v]) => (
                      <option key={r} value={r}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <label className="market-consent">
                  <input
                    type="checkbox"
                    name="consent"
                    aria-label="确认应用岗位和能力"
                    required
                  />
                  我已了解应用的岗位和平台能力，确认安装。其他成员由管理员单独授权。
                </label>
              </Form>
            ))}
          {data?.can_manage &&
            tab === "private" &&
            release.publisher_team_id === currentTeamId &&
            release.validation === "passed" &&
            !release.quarantined && (
              <div className="market-publish-actions">
                <h3>公开发布</h3>
                <p>
                  未公开的版本仅本团队可见。撤回公开不删除其他团队已经安装的版本。
                </p>
                {["private", "rejected", "withdrawn"].includes(
                  release.review,
                ) ? (
                  <Form
                    inlineActions
                    submit="提交公开审核"
                    onSubmit={async () => {
                      await publish(release, "submit");
                      setRelease(null);
                    }}
                  >
                    <p>公开审核通过后，所有团队可从应用市场安装此版本。</p>
                  </Form>
                ) : (
                  <Form
                    inlineActions
                    submit="撤回公开"
                    onSubmit={async () => {
                      await publish(release, "withdraw");
                      setRelease(null);
                    }}
                  >
                    <p>{reviewNames[release.review]}</p>
                  </Form>
                )}
              </div>
            )}
        </Modal>
      )}
      {detail && !dialog && (
        <Modal
          wide
          title={detail.manifest.name + " · 应用管理"}
          onClose={() => setDetail(null)}
        >
          <AppIdentity
            manifest={detail.manifest}
            publisher={detail.publisher}
            official={detail.official}
          />
          <SectionNav
            value={detailTab}
            onChange={setDetailTab}
            items={[
              { id: "version", label: "版本与更新" },
              { id: "permissions", label: "成员授权" },
              { id: "data", label: "数据管理" },
              { id: "history", label: "操作记录" },
            ]}
          />
          {pending && (
            <div className="market-job-banner" role="status">
              {operationLabels[pending.action as AppOperation]}：
              {phaseNames[pending.phase] || pending.phase}
            </div>
          )}
          {failed && (
            <div className="oa-error" role="alert">
              <p>{failed.error}</p>
              {!["inspect", "uninstall"].includes(failed.action) && (
                <Form
                  submit="重试此操作"
                  onSubmit={async () => {
                    await mutate(
                      "platform",
                      `/teams/${currentTeamId}/app-operations/${failed.id}/retry`,
                    );
                    await refresh();
                  }}
                >
                  <span>重试会继续核对并完成同一次操作。</span>
                </Form>
              )}
            </div>
          )}
          {detailTab === "version" && (
            <>
              <AppFacts manifest={detail.manifest} />
              {!pending && detail.state === "ready" && update && (
                <div className="market-job-banner">
                  <span>可更新至 {update.version}</span>
                  <Button
                    onClick={() => {
                      setRelease(null);
                      setDialog("update");
                    }}
                  >
                    查看更新
                  </Button>
                </div>
              )}
              {detail.state === "cleared" && !pending && (
                <Form submit="重新初始化" onSubmit={() => act("initialize")}>
                  <p>
                    本应用已清空，业务入口暂停。可以重新初始化后继续使用，或在数据管理中卸载。
                  </p>
                </Form>
              )}
            </>
          )}
          {detailTab === "permissions" && (
            <>
              <p>
                每位成员在本应用中只分配一个岗位。岗位来自当前安装的{" "}
                {detail.manifest.version} 版本。
              </p>
              {["ready", "cleared"].includes(detail.state) && (
                <Button
                  onClick={() => {
                    const app = detail.app_id;
                    setDetail(null);
                    onPermissions(app);
                  }}
                >
                  设置成员岗位
                </Button>
              )}
            </>
          )}
          {detailTab === "data" && (
            <>
              <h3>本团队的数据与文件</h3>
              <p>
                检查包含业务记录、配置、草稿、回收站、附件和处理历史。数据不为空时不能卸载。
              </p>
              {detail.state === "cleared" && (
                <p className="market-job-banner">
                  数据已清空，业务入口已暂停。可以卸载，或在版本与更新中重新初始化。
                </p>
              )}
              {inspected && detail.state !== "cleared" && (
                <p className="market-job-banner">
                  上次检查：{inspected.records} 条数据，{inspected.files}{" "}
                  个文件。卸载时会再次检查。
                </p>
              )}
              {!pending && ["ready", "cleared"].includes(detail.state) && (
                <div className="oa-actions">
                  <Button
                    secondary
                    onClick={() =>
                      void act("inspect").catch((e) => toast(e.message))
                    }
                  >
                    检查数据量
                  </Button>
                  {detail.state === "ready" && (
                    <Button secondary danger onClick={() => setDialog("clear")}>
                      清空全部数据
                    </Button>
                  )}
                  <Button
                    secondary
                    danger
                    onClick={() => setDialog("uninstall")}
                  >
                    检查并卸载
                  </Button>
                </div>
              )}
              {!pending &&
                detail.state === "failed" &&
                !detailOperations.some((o) => o.status === "succeeded") && (
                  <Button
                    secondary
                    danger
                    onClick={() => setDialog("uninstall")}
                  >
                    取消安装并释放资源
                  </Button>
                )}
            </>
          )}
          {detailTab === "history" && (
            <table className="oa-table">
              <thead>
                <tr>
                  <th>操作</th>
                  <th>状态</th>
                  <th>时间</th>
                  <th>结果</th>
                </tr>
              </thead>
              <tbody>
                {detailOperations.map((o) => (
                  <tr key={o.id}>
                    <td>{operationLabels[o.action as AppOperation]}</td>
                    <td>
                      {
                        (
                          {
                            queued: "排队中",
                            running: "执行中",
                            succeeded: "已完成",
                            failed: "未完成",
                          } as Record<string, string>
                        )[o.status]
                      }
                    </td>
                    <td>{dateLabel(o.created_at)}</td>
                    <td>{o.error || phaseNames[o.phase] || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Modal>
      )}
      {dialog === "publisher" && (
        <Modal title="创建团队发布身份" onClose={() => setDialog(null)}>
          <Form
            submit="创建发布身份"
            onCancel={() => setDialog(null)}
            onSubmit={async (f) => {
              await mutate("platform", base + "/publisher", {
                name: f.get("name"),
                namespace: f.get("namespace"),
              });
              setDialog(null);
              await refresh();
            }}
          >
            <Field label="发布者名称" required>
              <input name="name" required maxLength={100} />
            </Field>
            <Field
              label="命名空间"
              required
              hint="用于唯一识别应用，创建后不可修改。使用 2—30 位小写字母、数字或短横线，以字母开头。"
            >
              <input
                name="namespace"
                required
                pattern="[a-z][a-z0-9-]{1,29}"
                maxLength={30}
              />
            </Field>
          </Form>
        </Modal>
      )}
      {dialog === "key" && (
        <Modal wide title="发布公钥" onClose={() => setDialog(null)}>
          <p>使用开发工具生成签名密钥，将公钥登记在这里。私钥不能上传。</p>
          <table className="oa-table">
            <thead>
              <tr>
                <th>名称</th>
                <th>公钥编号</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {data?.keys.map((k) => (
                <tr key={k.id}>
                  <td>{k.name}</td>
                  <td>
                    <code>{k.id}</code>
                  </td>
                  <td>
                    {k.revoked_at ? (
                      "已撤销"
                    ) : (
                      <Form
                        inlineActions
                        submit="撤销"
                        submitDanger
                        onSubmit={async () => {
                          await mutate(
                            "platform",
                            base + "/keys/" + k.id,
                            {},
                            "DELETE",
                          );
                          await refresh();
                        }}
                      >
                        <span>撤销后不能再签名上传新版本。</span>
                      </Form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Form
            submit="登记公钥"
            onSubmit={async (f) => {
              await mutate("platform", base + "/keys", {
                name: f.get("name"),
                public_key: f.get("public_key"),
              });
              toast("公钥已登记，请在打包时使用公钥编号");
              await refresh();
            }}
          >
            <Field label="公钥名称" required>
              <input name="name" maxLength={80} required />
            </Field>
            <Field label="Ed25519 公钥" required>
              <textarea
                name="public_key"
                required
                rows={4}
                placeholder="-----BEGIN PUBLIC KEY-----"
              />
            </Field>
          </Form>
        </Modal>
      )}
      {dialog === "upload" && (
        <Modal title="上传应用版本" onClose={() => setDialog(null)}>
          <Form
            submit="上传并检查"
            onCancel={() => setDialog(null)}
            onSubmit={async (f) => {
              const body = new FormData();
              const file = f.get("package");
              if (!(file instanceof File) || !file.size)
                throw Error("请选择发布包");
              body.set("package", file);
              await mutate("platform", base + "/releases", body);
              setDialog(null);
              toast("版本已上传，正在自动检查");
              await refresh();
            }}
          >
            <p>
              使用已登记的公钥签名。上传后默认仅本团队可见，同一个版本号不能覆盖。
            </p>
            <Field label="应用发布包" required>
              <input type="file" name="package" accept=".oa-app" required />
            </Field>
          </Form>
        </Modal>
      )}
      {detail && dialog === "clear" && (
        <Modal
          title={"清空" + detail.manifest.name + "数据"}
          onClose={() => setDialog(null)}
        >
          <Form
            submit="永久清空数据"
            submitDanger
            onCancel={() => setDialog(null)}
            onSubmit={(f) =>
              act("clear", { confirmation: f.get("confirmation") })
            }
          >
            <p>
              永久删除本团队此应用的全部数据、文件和历史。其他应用和团队不受影响。清空后业务暂停，须卸载或重新初始化。
            </p>
            <Field
              label="输入团队编号/应用名称以确认"
              required
              hint={`请输入：${data?.team.code}/${detail.manifest.name}`}
            >
              <input name="confirmation" required autoComplete="off" />
            </Field>
          </Form>
        </Modal>
      )}
      {detail && dialog === "uninstall" && (
        <Modal
          title={"卸载" + detail.manifest.name}
          onClose={() => setDialog(null)}
        >
          <Form
            submit="检查并卸载"
            submitDanger
            onCancel={() => setDialog(null)}
            onSubmit={() => act("uninstall")}
          >
            <p>系统将暂停此安装并重新检查。只要仍有数据或文件，就不会卸载。</p>
            <p>
              卸载成功后将撤销全部成员与待接受邀请中的授权，释放运行环境、数据库和文件空间。以后重装不会恢复原数据或岗位。
            </p>
          </Form>
        </Modal>
      )}
      {detail && dialog === "update" && update && (
        <Modal
          wide
          title={"更新" + detail.manifest.name}
          onClose={() => setDialog(null)}
        >
          <Form
            submit="确认更新"
            onCancel={() => setDialog(null)}
            onSubmit={(f) =>
              act("update", {
                release_id: update.id,
                acknowledge_changes: f.get("consent") === "on",
                role_mapping: Object.fromEntries(
                  Object.keys(detail.manifest.roles).map((r) => [
                    r,
                    f.get("role_" + r) || null,
                  ]),
                ),
              })
            }
          >
            <p>
              当前 {detail.manifest.version} → {update.version}
              。更新期间仅本团队的此应用暂停。
            </p>
            <AppFacts manifest={update.manifest} />
            <h3>确认岗位对应关系</h3>
            {Object.entries(detail.manifest.roles).map(([key, value]) => (
              <Field key={key} label={value.name + " 更新后"}>
                <select
                  name={"role_" + key}
                  defaultValue={update.manifest.roles[key] ? key : ""}
                >
                  <option value="">撤销此岗位成员的授权</option>
                  {Object.entries(update.manifest.roles).map(([r, v]) => (
                    <option key={r} value={r}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </Field>
            ))}
            <label className="market-consent">
              <input
                type="checkbox"
                name="consent"
                aria-label="确认应用岗位和能力"
                required
              />
              我已确认新版本功能、能力和岗位变化。
            </label>
          </Form>
        </Modal>
      )}
    </>
  );
}
