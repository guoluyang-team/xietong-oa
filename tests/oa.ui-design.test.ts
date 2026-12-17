import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import type { TeamSettingsView as TeamSettingsViewType } from "../apps/team/web/TeamSettings";
import type { Field as FieldType } from "../packages/web/ui";
const fixtureManifest = { contract_version:3 as const,order:1,service_port:1,web_port:2,product_entries:[],roles:{reader:"查阅员",keeper:"保管员"},role_help:{reader:"查看",keeper:"管理"},default_role:"reader",departure:[],icon:"Boxes",color:"#475569",description:"独立应用",capabilities:[] };

// Load browser-only import.meta.env and CSS through the same Vite pipeline as the app.
const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
  optimizeDeps: { noDiscovery: true },
});
let Field: typeof FieldType;
let TeamSettingsView: typeof TeamSettingsViewType;
try {
  ({ Field } = await server.ssrLoadModule("/packages/web/ui.tsx"));
  ({ TeamSettingsView } = await server.ssrLoadModule(
    "/apps/team/web/TeamSettings.tsx",
  ));
} finally {
  await server.close();
}

async function files(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  return (
    await Promise.all(
      entries.map((entry) =>
        entry.isDirectory()
          ? files(`${dir}/${entry.name}`)
          : [`${dir}/${entry.name}`],
      ),
    )
  ).flat();
}
const read = (file: string) => readFile(file, "utf8");
const field = (props: React.ComponentProps<typeof Field>) =>
  renderToStaticMarkup(React.createElement(Field, props));
function luminance(hex: string) {
  const rgb = hex
    .match(/\w\w/g)!
    .map((v) => parseInt(v, 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
}
function contrast(a: string, b: string) {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

test("公共令牌固定正文、标签、辅助字号与桌面尺寸", async () => {
  const tokens = await read("packages/web/tokens.css");
  for (const pair of [
    "--font-body: 14px",
    "--font-label: 13px",
    "--font-caption: 12px",
    "--content-width: 1600px",
    "--header-height: 64px",
    "--dialog-width: 640px",
    "--dialog-width-wide: 1040px",
  ])
    assert.ok(tokens.includes(pair), pair);
});
test("正文与辅助文字对比度不低于4.5", async () => {
  const tokens = await read("packages/web/tokens.css");
  const color = (name: string) =>
    tokens.match(new RegExp(`--${name}: (#\\w{6})`))![1];
  for (const text of ["text", "muted", "subtle"])
    for (const surface of ["surface", "surface-muted", "bg"])
      assert.ok(
        contrast(color(text), color(surface)) >= 4.5,
        `${text}/${surface}`,
      );
});
test("九个前端和公共UI无小于12px的固定文字", async () => {
  const paths = [
    ...(await files("apps")),
    ...(await files("packages/web")),
  ].filter((p) => /(?:\/web\/).*\.(css|tsx)$/.test(p));
  for (const path of paths) {
    const source = await read(path);
    assert.doesNotMatch(
      source,
      /font-size:\s*(?:[0-9]|1[01])(?:\.\d+)?px\b|fontSize:\s*(?:[0-9]|1[01])\b/,
      path,
    );
    assert.doesNotMatch(
      source,
      /@media[^\{]*(?:max|min)-width/,
      path + " contains unsupported responsive layout",
    );
  }
});
test("Field自动推断原生必填，提交必填优先于选填", () => {
  assert.match(
    field({
      label: "姓名",
      children: React.createElement("input", { required: true }),
    }),
    /必填/,
  );
  assert.match(
    field({ label: "岗位", children: React.createElement("input") }),
    /选填/,
  );
  const submitted = field({
    label: "银行",
    submitRequired: true,
    children: React.createElement("input"),
  });
  assert.match(submitted, /提交时必填/);
  assert.doesNotMatch(submitted, /选填/);
});
test("只读、禁用和隐藏字段不自动显示选填", () => {
  for (const props of [
    { readOnly: true },
    { disabled: true },
    { type: "hidden" },
  ])
    assert.doesNotMatch(
      field({ label: "只读", children: React.createElement("input", props) }),
      /oa-field-requirement/,
    );
  assert.doesNotMatch(
    field({
      label: "目录",
      children: React.createElement("span", {}, "目录名称"),
    }),
    /oa-field-requirement/,
  );
});
test("自定义字段显式标记且辅助提示不改变控件名称", () => {
  assert.match(
    field({
      label: "负责人",
      required: true,
      children: React.createElement("span", {}, "成员"),
    }),
    /aria-hidden="true">必填/,
  );
});
test("弹窗主体滚动、固定操作栏与单层遮罩", async () => {
  const source = await read("packages/web/ui.tsx");
  const css = await read("packages/web/styles.css");
  assert.match(source, /createPortal\(actions, dialog.footer\)/);
  assert.match(source, /form=\{formId\}/);
  assert.match(source, /submitting.current/);
  assert.match(source, /dialog.showModal\(\)/);
  assert.match(source, /dialog.close\(\)/);
  assert.match(source, /updateDialogLayers/);
  assert.match(css, /\.oa-modal-body[^\{]*\{[^}]*overflow: auto/s);
  assert.match(css, /\.oa-modal-footer[^\{]*\{[^}]*flex-shrink: 0/s);
  assert.match(css, /data-covered="true"[^}]*visibility: hidden/);
  assert.match(css, /\.oa-modal-footer:empty\s*\{\s*display: none/);
});
test("关闭守卫、错误提示和原生提交语义集中在公共Form", async () => {
  const source = await read("packages/web/ui.tsx");
  assert.match(source, /if \(busy\) return/);
  assert.match(source, /未保存的更改/);
  assert.match(source, /clearDirty/);
  assert.match(source, /role="alert"/);
  assert.match(source, /scrollIntoView/);
  assert.match(source, /new FormData\(e.currentTarget\)/);
  assert.match(source, /inlineActions/);
  assert.match(source, /busyForms\.size > 0/);
  assert.match(source, /dirty\.current\.delete\(formId\)/);
  assert.match(source, /dialog\?\.clearDirty\(formId\)/);
  const project = await read("apps/project/web/components/ui.tsx");
  assert.match(project, /<SharedForm/);
  assert.doesNotMatch(project, /optional = !required|onSubmit=\{async/);
});
test("项目窗口栈保留底层详情，文件讨论按版本保留输入", async () => {
  const modals = await read("apps/project/web/components/Modals.tsx");
  const fileDetail = await read("apps/project/web/components/FileDetail.tsx");
  assert.match(modals, /modals\.map/);
  assert.match(modals, /<ModalEntry\s+key=/);
  assert.match(fileDetail, /discussionVersions/);
  assert.match(
    fileDetail,
    /key=\{version.id\}\s+hidden=\{tab !== "comments" \|\| version.id !== v.id\}/,
  );
  assert.match(fileDetail, /versionId=\{version.id\}/);
});
test("核心列表受限滚动且表头固定", async () => {
  const css = await read("packages/web/styles.css");
  assert.match(css, /\.oa-data-table\s*\{[^}]*max-height:[^}]*overflow: auto/);
  assert.match(css, /\.oa-table th\s*\{[^}]*position: sticky;\s+top: 0/);
  for (const module of [
    "team",
    "finance",
    "library",
    "task-center",
    "feedback",
  ])
    assert.match(
      await read(
        `apps/${module}/web/${module === "team" ? "TeamSettings" : "App"}.tsx`,
      ),
      /oa-data-table/,
      module,
    );
});

test("普通成员团队页面不依赖管理数据，展示基本信息与退出入口", () => {
  // The member API deliberately omits members/grants/invitations/audit.
  const html = renderToStaticMarkup(
    React.createElement(TeamSettingsView, {
      data: {
        role: "member",
        team: {
          id: "team-a",
          code: "T-TEST2345",
          name: "普通成员所在团队",
          owner_user_id: "owner",
          revision: 1,
          created_at: "2026-10-12T00:00:00",
        },
        contacts: [
          { name: "管理联系人", email: "owner@team.test", role: "owner" },
        ],
        ownModules: [],
        modules: {},
        transfers: [],
      },
      user: { id: "member" },
      refresh: async () => {},
      toast: () => {},
    }),
  );
  assert.match(html, /普通成员所在团队/);
  assert.match(html, /团队管理/);
  assert.doesNotMatch(html, /团队设置/);
  assert.match(html, /退出团队/);
  assert.doesNotMatch(
    html,
    /邀请成员|修改名称|成员管理|邀请管理|管理记录|管理成员/,
  );
});

for (const role of ["owner", "admin"] as const) {
  test(`团队${role === "owner" ? "所有者" : "管理员"}保留管理区域，所有者不可直接退出`, () => {
    const html = renderToStaticMarkup(
      React.createElement(TeamSettingsView, {
        data: {
          role,
          team: {
            id: "team-a",
            code: "T-TEST2345",
            name: "管理团队",
            owner_user_id: "owner",
            revision: 1,
            created_at: "2026-10-12T00:00:00",
          },
          contacts: [
            { name: "管理联系人", email: "owner@team.test", role: "owner" },
          ],
          ownModules: [],
          modules: {},
          transfers: [],
          members: [],
          grants: [],
          invitations: [],
          audit: [],
        },
        user: { id: role },
        refresh: async () => {},
        toast: () => {},
      }),
    );
    for (const label of [
      "团队管理",
      "修改名称",
      "团队资料",
      "成员管理",
      "应用授权",
      "管理记录",
    ])
      assert.ok(html.includes(label), label);
    assert.equal(html.includes("退出团队"), role === "admin");
    assert.doesNotMatch(
      html,
      /邀请成员|管理应用<|管理成员<|查看邀请进度/,
    );
    assert.doesNotMatch(html, /删除团队|解散团队/);
  });
}

test("接任所有者的普通成员保留接受转交入口，不提前开放管理", () => {
  const html = renderToStaticMarkup(
    React.createElement(TeamSettingsView, {
      data: {
        role: "member",
        team: {
          id: "team-a",
          code: "T-TEST2345",
          name: "待接任团队",
          owner_user_id: "owner",
          revision: 1,
          created_at: "2026-10-12T00:00:00",
        },
        contacts: [
          { name: "管理联系人", email: "owner@team.test", role: "owner" },
        ],
        ownModules: [],
        modules: {},
        transfers: [
          {
            id: "transfer",
            to_user_id: "member",
            to_name: "接任人",
            expires_at: "2026-10-13T00:00:00",
          },
        ],
      },
      user: { id: "member" },
      refresh: async () => {},
      toast: () => {},
    }),
  );
  assert.match(html, /接受所有权/);
  assert.doesNotMatch(html, /邀请成员|成员管理|修改名称/);
});

test("成员表在零个与二十四个陌生应用下保持六列，授权入口统一归入应用授权", () => {
  for (const count of [0, 24]) {
    const catalog = Object.fromEntries(
      Array.from({ length: count }, (_, i) => {
        const id = `fixture-${i}`;
        return [
          id,
          { ...fixtureManifest, id, path: `/${id}/`, name: `扩展应用${i}` },
        ];
      }),
    );
    const html = renderToStaticMarkup(
      React.createElement(TeamSettingsView, {
        data: {
          role: "owner",
          team: {
            id: "team",
            code: "T-TEST2345",
            name: "任意插件团队",
            owner_user_id: "owner",
            revision: 1,
            created_at: "2026-10-12",
          },
          contacts: [],
          ownModules: [],
          modules: catalog,
          transfers: [],
          members: [],
          grants: [],
          invitations: [],
          audit: [],
        },
        user: { id: "owner" },
        refresh: async () => {},
        toast: () => {},
        initialSection: "members",
      }),
    );
    assert.equal([...html.matchAll(/<th(?:\s|>)/g)].length, 6);
    assert.equal(html.includes(">应用授权</button>"), true);
    assert.ok(html.includes("发出的邀请"));
    assert.equal(html.split(">邀请成员</button>").length - 1, 1);
    assert.doesNotMatch(html, /扩展应用\d/);
  }
});

test("所有权转交待确认时仅提供取消，不重复显示发起入口", () => {
  const html = renderToStaticMarkup(
    React.createElement(TeamSettingsView, {
      data: {
        role: "owner",
        team: {
          id: "a",
          code: "T-TEST2345",
          name: "团队",
          owner_user_id: "owner",
          revision: 1,
          created_at: "2026-10-12T00:00:00",
        },
        contacts: [],
        ownModules: [],
        modules: {},
        transfers: [
          {
            id: "x",
            to_user_id: "member",
            to_name: "接任人",
            expires_at: "2026-10-13T00:00:00",
          },
        ],
        members: [
          {
            id: "m",
            user_id: "member",
            name: "接任人",
            email: "m@test.local",
            title: "",
            role: "member",
            team_role: "member",
            status: "active",
            active: 1,
          },
        ],
        grants: [],
        invitations: [],
        audit: [],
      },
      user: { id: "owner" },
      refresh: async () => {},
      toast: () => {},
    }),
  );
  assert.match(html, /取消转交/);
  assert.doesNotMatch(html, />转交所有权<|发起转交/);
});
