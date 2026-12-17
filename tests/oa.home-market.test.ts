import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import {
  reconcileGroups,
  removeGroup,
  moveApplication,
  type ApplicationGroup,
} from "../packages/contracts/application-layout.ts";
import { marketplaceEnvironment } from "./marketplace-environment.ts";
let env: Awaited<ReturnType<typeof marketplaceEnvironment>>;
const appId = "studio.unfamiliar";
const releaseId = randomUUID(),
  privateRelease = randomUUID(),
  installation = randomUUID();
const core = ["marketplace", "team"];
const route = (team = env.teams[0]) => `/teams/${team}/home-layout`;
const bootstrap = (actor = 0, team = env.teams[0]) =>
  env.call(env.cookies[actor], `/teams/${team}/bootstrap`);
const saveGroups = async (
  groups: ApplicationGroup[],
  actor = 0,
  team = env.teams[0],
  revision?: number,
) => {
  const current = await bootstrap(actor, team);
  return env.call(env.cookies[actor], route(team), { groups }, "PUT", {
    "If-Match": String(revision ?? current.data.home_layout?.revision ?? 0),
  });
};
const save = async (order: string[], actor = 0, team = env.teams[0]) => {
  const current = await bootstrap(actor, team);
  return saveGroups(
    [
      {
        id: "ungrouped",
        name: "未分组",
        collapsed: false,
        applications: order.length
          ? order
          : (current.data.default_home_groups || []).flatMap(
              (g: any) => g.applications,
            ),
      },
    ],
    actor,
    team,
  );
};
before(async () => {
  env = await marketplaceEnvironment();
  await env.db.run(
    "INSERT INTO team_memberships(id,team_id,user_id) VALUES(?,?,?)",
    [randomUUID(), env.teams[0], env.users[1].id],
  );
  const publisher = randomUUID(),
    key = randomUUID();
  await env.db.run(
    "INSERT INTO app_publishers(id,team_id,namespace,name,created_by) VALUES(?,?,?,?,?)",
    [publisher, env.teams[0], "studio", "测试发布者", env.users[0].id],
  );
  await env.db.run(
    "INSERT INTO publisher_keys(id,publisher_id,name,public_key,fingerprint) VALUES(?,?,?,?,?)",
    [key, publisher, "测试公钥", "fixture", "a".repeat(64)],
  );
  await env.db.run(
    "INSERT INTO marketplace_apps(id,publisher_id,name,description,category) VALUES(?,?,?,?,?)",
    [appId, publisher, "陌生应用", "验证声明驱动入口", "效率"],
  );
  for (const [id, version, review] of [
    [releaseId, "1.0.0", "approved"],
    [privateRelease, "2.0.0", "private"],
  ]) {
    const manifest = {
      id: appId,
      version,
      name: "陌生应用",
      description: "验证声明驱动入口",
      icon: "Store",
      color: "#2563eb",
      roles: { reader: { name: "读者", description: "只读" } },
      default_role: "reader",
      capabilities: [],
      departure: [],
      extensions: [],
    };
    await env.db.run(
      "INSERT INTO app_releases(id,app_id,version,manifest,digest,key_id,bytes,validation,review,created_by,validation_report,review_note) VALUES(?,?,?,?,?,?,?,'passed',?,?,?,?)",
      [
        id,
        appId,
        version,
        JSON.stringify(manifest),
        "b".repeat(64),
        key,
        1,
        review,
        env.users[0].id,
        JSON.stringify({ internal: "private diagnostic" }),
        "内部审核记录",
      ],
    );
  }
});
after(async () => {
  await env?.close();
});
test("零业务应用仍有独立市场与团队入口，地址绑定当前团队", async () => {
  const { data } = await bootstrap();
  assert.deepEqual(
    data.modules.map((a: any) => a.id),
    core,
  );
  assert.equal(data.modules[0].path, `/t/${env.teams[0]}/marketplace/`);
  assert.deepEqual(data.default_home_groups[0].applications, core);
});
test("普通成员可保存个人顺序，其他账号和同账号另一团队不受影响", async () => {
  assert.equal((await save([...core].reverse(), 1)).status, 200);
  assert.deepEqual(
    (await bootstrap(1)).data.modules.map((a: any) => a.id),
    [...core].reverse(),
  );
  assert.deepEqual(
    (await bootstrap()).data.modules.map((a: any) => a.id),
    core,
  );
  assert.deepEqual(
    (await bootstrap(1, env.teams[1])).data.modules.map((a: any) => a.id),
    core,
  );
  const stored = await env.db.one(
    "SELECT application_groups FROM team_home_preferences WHERE team_id=? AND user_id=?",
    [env.teams[0], env.users[1].id],
  );
  assert.deepEqual(
    stored.application_groups[0].applications,
    [...core].reverse(),
  );
});
test("拒绝重复、遗漏、伪造入口和伪造用户；失败不修改已有顺序", async () => {
  for (const order of [
    ["team", "team"],
    ["team"],
    ["team", "private.unavailable"],
  ]) {
    assert.ok([400, 409].includes((await save(order, 1)).status));
  }
  assert.equal(
    (
      await env.call(
        env.cookies[1],
        route(),
        {
          groups: reconcileGroups(core.map((id) => ({ id }))),
          user_id: env.users[0].id,
        },
        "PUT",
      )
    ).status,
    400,
  );
  assert.deepEqual(
    (await bootstrap(1)).data.modules.map((a: any) => a.id),
    [...core].reverse(),
  );
});
test("访客、其他团队账号和运维不能写个人团队排序", async () => {
  assert.equal(
    (
      await env.call(
        "",
        route(),
        { groups: reconcileGroups(core.map((id) => ({ id }))) },
        "PUT",
      )
    ).status,
    401,
  );
  assert.equal((await save(core, 0, env.teams[1])).status, 403);
  assert.equal((await save(core, 2)).status, 403);
});
test("新授权的陌生应用自动加入已保存顺序，撤销后不留入口", async () => {
  await env.db.run(
    "INSERT INTO app_installations(id,team_id,app_id,release_id,state,initial_role,created_by) VALUES(?,?,?,?,'ready','reader',?)",
    [installation, env.teams[0], appId, releaseId, env.users[0].id],
  );
  await env.db.run(
    "INSERT INTO team_module_grants(team_id,user_id,module_id,installation_id,role) VALUES(?,?,?,?,'reader')",
    [env.teams[0], env.users[1].id, appId, installation],
  );
  assert.deepEqual(
    (await bootstrap(1)).data.modules.map((a: any) => a.id),
    ["team", "marketplace", appId],
  );
  assert.equal((await save([appId, "team", "marketplace"], 1)).status, 200);
  assert.deepEqual(
    (await bootstrap()).data.modules.map((a: any) => a.id),
    core,
  );
  await env.db.run(
    "DELETE FROM team_module_grants WHERE team_id=? AND user_id=?",
    [env.teams[0], env.users[1].id],
  );
  assert.deepEqual(
    (await bootstrap(1)).data.modules.map((a: any) => a.id),
    ["team", "marketplace"],
  );
  assert.equal((await save([appId, "team", "marketplace"], 1)).status, 409);
  assert.deepEqual(
    (await bootstrap()).data.modules.map((a: any) => a.id),
    core,
  );
});
test("恢复默认不保留自定义顺序且不修改团队版本", async () => {
  const revision = (await bootstrap(1)).data.team.revision;
  assert.equal((await save([], 1)).status, 200);
  const { data } = await bootstrap(1);
  assert.deepEqual(
    data.modules.map((a: any) => a.id),
    core,
  );
  assert.equal(data.team.revision, revision);
});
test("离队后不能读取或修改排序", async () => {
  await env.db.run(
    "UPDATE team_memberships SET status='left' WHERE team_id=? AND user_id=?",
    [env.teams[0], env.users[1].id],
  );
  assert.equal((await save(core, 1)).status, 403);
  assert.equal((await bootstrap(1)).status, 403);
  await env.db.run(
    "UPDATE team_memberships SET status='active' WHERE team_id=? AND user_id=?",
    [env.teams[0], env.users[1].id],
  );
});
test("成员只读公开上架版本，不收到私有版本、公钥、执行记录和内部审核信息", async () => {
  const { status, data } = await env.call(
    env.cookies[1],
    `/teams/${env.teams[0]}/marketplace`,
  );
  assert.equal(status, 200);
  assert.equal(data.can_manage, false);
  assert.deepEqual(
    data.releases.map((r: any) => r.id),
    [releaseId],
  );
  assert.equal(data.releases[0].validation_report, undefined);
  assert.equal(data.releases[0].review_note, undefined);
  assert.deepEqual(
    [data.keys, data.operations, data.installations],
    [[], [], []],
  );
  assert.equal(data.publisher, null);
  const manager = await env.call(
    env.cookies[0],
    `/teams/${env.teams[0]}/marketplace`,
  );
  assert.equal(manager.data.can_manage, true);
  assert.equal(manager.data.releases.length, 2);
  assert.equal(manager.data.keys.length, 1);
});
test("成员可浏览市场，但安装、发布、SDK下载与安装管理仍拒绝", async () => {
  const base = `/teams/${env.teams[0]}/marketplace`;
  for (const path of [
    "/publisher",
    "/keys",
    "/releases",
    "/install",
    `/releases/${releaseId}/submit`,
  ])
    assert.equal(
      (await env.call(env.cookies[1], base + path, {})).status,
      403,
      path,
    );
  assert.equal((await env.call(env.cookies[1], base + "/sdk")).status, 403);
  for (const action of ["update", "inspect", "clear", "uninstall"])
    assert.equal(
      (
        await env.call(
          env.cookies[1],
          `/teams/${env.teams[0]}/installations/${installation}/${action}`,
          { request_key: randomUUID() },
          "POST",
          { "If-Match": "1" },
        )
      ).status,
      403,
      action,
    );
  assert.equal((await env.call(env.cookies[2], base)).status, 403);
});

test("分组新建、跨组移动、改名、折叠和删除仅保存个人布局", async () => {
  const groupId = randomUUID();
  let groups: ApplicationGroup[] = [
    {
      id: groupId,
      name: "常用",
      collapsed: false,
      applications: ["marketplace"],
    },
    {
      id: "ungrouped",
      name: "未分组",
      collapsed: false,
      applications: ["team"],
    },
  ];
  assert.equal((await saveGroups(groups)).status, 200);
  let current = (await bootstrap()).data;
  assert.deepEqual(current.home_layout.groups, groups);
  const revision = current.team.revision;
  groups = moveApplication(groups, "team", groupId, 0);
  groups[0] = { ...groups[0], name: "日常办公", collapsed: true };
  assert.equal((await saveGroups(groups)).status, 200);
  current = (await bootstrap()).data;
  assert.deepEqual(
    current.modules.map((a: any) => a.id),
    ["team", "marketplace"],
  );
  assert.equal(current.home_layout.groups[0].collapsed, true);
  assert.equal(current.team.revision, revision);
  assert.equal((await bootstrap(1)).data.home_layout.groups[0].name, "未分组");
  groups = removeGroup(groups, groupId);
  assert.equal((await saveGroups(groups)).status, 200);
  assert.deepEqual((await bootstrap()).data.home_layout.groups, groups);
  assert.equal(
    (await env.db.one("SELECT COUNT(*) AS n FROM app_installations")).n,
    1,
  );
});

test("布局严格校验分组名称、保留分组、层级、重复和隐藏入口", async () => {
  const base = reconcileGroups(core.map((id) => ({ id })));
  const group = {
    id: randomUUID(),
    name: "常用",
    collapsed: false,
    applications: [],
  };
  for (const groups of [
    [],
    [group],
    [{ ...base[0], name: "其他" }],
    [{ ...base[0], id: randomUUID() }],
    [base[0], group],
    [group, { ...group }, base[0]],
    [group, { ...group, id: randomUUID(), name: " 常用 " }, base[0]],
    [{ ...group, name: " ", applications: [] }, base[0]],
    [{ ...group, name: "很".repeat(25) }, base[0]],
    [{ ...group, parent_id: randomUUID() }, base[0]],
    [{ ...group, applications: ["team"] }, base[0]],
    [{ ...group, applications: ["private.secret"] }, base[0]],
    [
      ...Array.from({ length: 51 }, (_, i) => ({
        ...group,
        id: randomUUID(),
        name: `组${i}`,
      })),
      base[0],
    ],
  ])
    assert.ok(
      [400, 409].includes(
        (await saveGroups(groups as ApplicationGroup[])).status,
      ),
    );
  assert.equal(
    (
      await env.call(
        env.cookies[0],
        `/teams/${env.teams[0]}/application-order`,
        { order: core },
        "PUT",
      )
    ).status,
    404,
  );
});

test("同时保存只成功一次，缺失版本拒绝，过期版本不覆盖", async () => {
  const current = (await bootstrap()).data.home_layout;
  const groups = reconcileGroups(core.map((id) => ({ id })));
  assert.equal(
    (await env.call(env.cookies[0], route(), { groups }, "PUT")).status,
    428,
  );
  const results = await Promise.all([
    saveGroups(groups, 0, env.teams[0], current.revision),
    saveGroups(
      [{ ...groups[0], collapsed: true }],
      0,
      env.teams[0],
      current.revision,
    ),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const saved = (await bootstrap()).data.home_layout;
  assert.equal(saved.revision, current.revision + 1);
  assert.deepEqual(saved, results.find((r) => r.status === 200)!.data);
});

test("授权撤销后重新授权进入未分组，安装代次变化不恢复旧分组", async () => {
  async function grants(value: Record<string, string>) {
    const revision = (await bootstrap()).data.team.revision;
    const r = await env.call(
      env.cookies[0],
      `/teams/${env.teams[0]}/members/${env.users[1].id}`,
      { role: "member", title: "", grants: value },
      "PATCH",
      { "If-Match": String(revision) },
    );
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }
  await grants({ [appId]: "reader" });
  const groups: ApplicationGroup[] = [
    { id: randomUUID(), name: "开发", collapsed: false, applications: [appId] },
    ...reconcileGroups(core.map((id) => ({ id }))),
  ];
  assert.equal((await saveGroups(groups, 1)).status, 200);
  await grants({});
  assert.equal(
    JSON.stringify((await bootstrap(1)).data.home_layout).includes(appId),
    false,
  );
  await grants({ [appId]: "reader" });
  assert.equal(
    (await bootstrap(1)).data.home_layout.groups
      .at(-1)
      .applications.includes(appId),
    true,
  );
  assert.equal((await saveGroups(groups, 1)).status, 200);
  await env.db.run("UPDATE app_installations SET state='removed' WHERE id=?", [
    installation,
  ]);
  const next = randomUUID();
  await env.db.run(
    "INSERT INTO app_installations(id,team_id,app_id,release_id,state,initial_role,created_by) VALUES(?,?,?,?,'ready','reader',?)",
    [next, env.teams[0], appId, releaseId, env.users[0].id],
  );
  await grants({ [appId]: "reader" });
  const current = (await bootstrap(1)).data.home_layout.groups;
  assert.deepEqual(current[0].applications, []);
  assert.equal(current.at(-1).applications.includes(appId), true);
});

test("大量陌生应用归组保持一一对应，新入口追加未分组", () => {
  const applications = Array.from({ length: 120 }, (_, i) => ({
    id: `external.${i}`,
  }));
  const groups: ApplicationGroup[] = Array.from({ length: 6 }, (_, i) => ({
    id: randomUUID(),
    name: `分组${i + 1}`,
    collapsed: i === 0,
    applications: applications.slice(i * 20, i * 20 + 20).map((a) => a.id),
  }));
  const result = reconcileGroups(
    [...applications, { id: "new.entry" }],
    groups,
  );
  assert.equal(new Set(result.flatMap((g) => g.applications)).size, 121);
  assert.deepEqual(result.at(-1)!.applications, ["new.entry"]);
  const moved = moveApplication(result, "external.3", groups[5].id, 0);
  assert.equal(moved[5].applications[0], "external.3");
  assert.equal(moved[0].applications.includes("external.3"), false);
});
