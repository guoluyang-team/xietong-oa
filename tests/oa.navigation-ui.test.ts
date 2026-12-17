import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import type { AppShell as AppShellType } from "../packages/web/AppShell";
import type { TeamSwitcher as TeamSwitcherType } from "../packages/web/TeamSwitcher";
import type {
  MyTeams as MyTeamsType,
  IncomingInvitations as IncomingInvitationsType,
} from "../apps/platform/web/Teams";
const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
  optimizeDeps: { noDiscovery: true },
});
let AppShell: typeof AppShellType;
let TeamSwitcher: typeof TeamSwitcherType;
let MyTeams: typeof MyTeamsType;
let IncomingInvitations: typeof IncomingInvitationsType;
try {
  ({ AppShell } = await server.ssrLoadModule("/packages/web/AppShell.tsx"));
  ({ TeamSwitcher } = await server.ssrLoadModule(
    "/packages/web/TeamSwitcher.tsx",
  ));
  ({ MyTeams, IncomingInvitations } = await server.ssrLoadModule(
    "/apps/platform/web/Teams.tsx",
  ));
} finally {
  await server.close();
}
const user = {
  id: "viewer",
  name: "测试成员",
  color: "#2563eb",
  email: "viewer@example.test",
  email_verified_at: "2026-10-12",
};
test("低频团队与账号操作默认收起，待处理邀请仍有提醒", () => {
  const html = renderToStaticMarkup(
    React.createElement(AppShell, {
      user,
      platform: {
        user,
        modules: [],
        teams: [],
        pending_invitations: 2,
        product_entries: [
          {
            id: "fixture:observer",
            name: "设备观察台",
            path: "/extensions/fixture/observer/",
          },
        ],
      },
      children: React.createElement("p", null, "页面"),
    }),
  );
  assert.match(html, /团队与邀请/);
  assert.match(html, /2 个待处理邀请/);
  assert.match(html, /测试成员，账号菜单/);
  assert.doesNotMatch(
    html,
    /收到的邀请|账号设置|退出登录|产品管理|设备观察台|切换应用/,
  );
});
test("零团队账号仍能从团队菜单进入团队目录和收到的邀请", () => {
  const html = renderToStaticMarkup(
    React.createElement(TeamSwitcher, {
      teams: [],
      userId: user.id,
      pendingInvitations: 2,
      open: true,
      setOpen: () => {},
    }),
  );
  assert.match(html, /href="\/"/);
  assert.match(html, /href="\/\?page=invitations"/);
  assert.match(html, /收到的邀请/);
  assert.doesNotMatch(html, /搜索团队|没有匹配的团队/);
});
test("我的团队仅呈现团队目录，收到的邀请有独立页面和空态", () => {
  const html = renderToStaticMarkup(
    React.createElement(MyTeams, {
      data: {
        user,
        teams: [
          {
            id: "sample",
            code: "T-12345678",
            name: "示例团队",
            role: "member",
          },
        ],
        product_entries: [
          {
            id: "fixture:entry",
            name: "无关产品入口",
            path: "/extensions/fixture/entry/",
          },
        ],
      },
      toast: () => {},
    }),
  );
  assert.match(html, /示例团队/);
  assert.match(html, /搜索我的团队/);
  assert.match(html, /href="\/t\/sample\/"/);
  assert.doesNotMatch(html, /收到的邀请|无关产品入口/);
  const invites = renderToStaticMarkup(
    React.createElement(IncomingInvitations),
  );
  assert.match(invites, /收到的邀请/);
  assert.match(invites, /已处理与失效/);
  assert.doesNotMatch(invites, /创建团队/);
});

test("运维账号的公共导航不提供团队目录、邀请或业务切换", () => {
  const operator = { ...user, account_type: "operator" };
  const html = renderToStaticMarkup(
    React.createElement(AppShell, {
      user: operator,
      platform: {
        user: operator,
        teams: [],
        modules: [],
        pending_invitations: 3,
        product_entries: [],
      },
      children: React.createElement("h1", null, "运维工作台"),
    }),
  );
  assert.match(html, /运维工作台/);
  assert.doesNotMatch(html, /团队与邀请|切换团队|切换应用|待处理邀请|我的团队/);
});
