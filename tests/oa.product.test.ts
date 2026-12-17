import bcrypt from "bcryptjs";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { inTeam } from "../packages/server/team-context.ts";
import { moduleIds } from "../packages/server/module-registry.ts";
import { browserEnvironment } from "./browser-environment.ts";
let env: Awaited<ReturnType<typeof browserEnvironment>>,
  outbox: string,
  team: string;
const accounts = Object.fromEntries(
  ["owner", "worker", "stranger", "recover"].map((n) => [n, randomUUID()]),
);
const cookies: Record<string, string> = {};
const password = "ProductTests2026!";
async function req(
  path: string,
  body?: unknown,
  as = "owner",
  method = body === undefined ? "GET" : "POST",
  headers: Record<string, string> = {},
) {
  const r = await env.request(env.base + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      Cookie: cookies[as] || "",
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json(), headers: r.headers };
}
const p = (
  path: string,
  body?: unknown,
  as = "owner",
  method?: string,
  headers?: Record<string, string>,
) => req("/api/platform/v1" + path, body, as, method, headers);
async function change(path: string, body: unknown, method = "POST") {
  const { body: info } = await p("/teams/" + team);
  return p("/teams/" + team + path, body, "owner", method, {
    "If-Match": String(info.team.revision),
  });
}
async function resetToken(email = "recover@product.test") {
  const before = new Set(await readdir(outbox));
  assert.equal(
    (await p("/auth/forgot-password", { email }, "none")).status,
    202,
  );
  const name = (await readdir(outbox)).find((n) => !before.has(n));
  assert.ok(name);
  const mail = JSON.parse(await readFile(join(outbox, name), "utf8"));
  return mail.text.match(/token=([a-f0-9]{64})/)[1] as string;
}
before(async () => {
  outbox = await mkdtemp(join(tmpdir(), "oa-product-mail-"));
  process.env.OA_MAIL_MODE = "file";
  process.env.OA_MAIL_OUTBOX = outbox;
  env = await browserEnvironment({ seed: false });
  process.env.OA_MAIL_OUTBOX = outbox;
  for (const [name, id] of Object.entries(accounts)) {
    await env.dbs.platform.run(
      "INSERT INTO users(id,name,email,password_hash,email_verified_at) VALUES(?,?,?,?,NOW())",
      [id, name, name + "@product.test", await bcrypt.hash(password, 4)],
    );
    const r = await p(
      "/auth/login",
      { email: name + "@product.test", password },
      "none",
    );
    assert.equal(r.status, 200);
    cookies[name] = r.headers.get("set-cookie")!.split(";")[0];
  }
  team = (
    await p("/teams", { request_key: randomUUID(), name: "产品体验验收" })
  ).body.id;
  for (const module of moduleIds) await env.install(team,cookies.owner,module,"member");
});
after(async () => {
  await env?.stop();
  if (outbox) await rm(outbox, { recursive: true, force: true });
});
test("密码恢复不枚举账号，数据库仅存令牌哈希", async () => {
  const missing = await p(
    "/auth/forgot-password",
    { email: "missing@product.test" },
    "none",
  );
  const unverified = randomUUID();
  await env.dbs.platform.run(
    "INSERT INTO users(id,name,email,password_hash) VALUES(?,?,?,?)",
    [
      unverified,
      "未验证",
      "unverified@product.test",
      await bcrypt.hash(password, 4),
    ],
  );
  const known = await p(
    "/auth/forgot-password",
    { email: "unverified@product.test" },
    "none",
  );
  assert.deepEqual(known.body, missing.body);
  assert.equal(known.status, 202);
  assert.equal((await readdir(outbox)).length, 0);
  const token = await resetToken();
  const row = await env.dbs.platform.one(
    "SELECT * FROM password_resets WHERE user_id=?",
    [accounts.recover],
  );
  assert.equal(
    row.token_hash,
    createHash("sha256").update(token).digest("hex"),
  );
  assert.ok(!JSON.stringify(row).includes(token));
});
test("密码恢复重发作废旧令牌；过期令牌拒绝", async () => {
  const old = await resetToken();
  const fresh = await resetToken();
  assert.equal(
    (
      await p(
        "/auth/reset-password",
        { token: old, password: "NewProductTests2026!" },
        "none",
      )
    ).status,
    400,
  );
  await env.dbs.platform.run(
    "UPDATE password_resets SET expires_at=DATE_SUB(NOW(),INTERVAL 1 MINUTE) WHERE user_id=?",
    [accounts.recover],
  );
  assert.equal(
    (
      await p(
        "/auth/reset-password",
        { token: fresh, password: "NewProductTests2026!" },
        "none",
      )
    ).status,
    400,
  );
});
test("密码重置并发只消费一次，撤销所有旧会话且不影响其他账号", async () => {
  const token = await resetToken(),
    newPassword = "NewProductTests2026!";
  const result = await Promise.all([
    p("/auth/reset-password", { token, password: newPassword }, "none"),
    p("/auth/reset-password", { token, password: newPassword }, "none"),
  ]);
  assert.deepEqual(result.map((x) => x.status).sort(), [200, 400]);
  assert.equal((await p("/bootstrap", undefined, "recover")).status, 401);
  assert.equal((await p("/bootstrap")).status, 200);
  assert.equal(
    (
      await p(
        "/auth/login",
        { email: "recover@product.test", password },
        "none",
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await p(
        "/auth/login",
        { email: "recover@product.test", password: newPassword },
        "none",
      )
    ).status,
    200,
  );
  assert.equal(
    (await p("/auth/reset-password", { token, password: newPassword }, "none"))
      .status,
    400,
  );
});
test("已验证受邀邮箱可通过邀请编号加入，其他邮箱不能查看或接受", async () => {
  const invitation = await change("/invitations", {
    email: "worker@product.test",
    grants: { "sample.finance": "accountant", "sample.seals": "operator" },
  });
  assert.equal(invitation.status, 200, JSON.stringify(invitation.body));
  const id = invitation.body.id;
  assert.equal(
    (await p("/bootstrap", undefined, "worker")).body.pending_invitations,
    1,
  );
  assert.equal(
    (await p("/bootstrap", undefined, "stranger")).body.pending_invitations,
    0,
  );
  assert.equal(
    (await p("/invitations/by-id/" + id, undefined, "stranger")).status,
    404,
  );
  assert.equal(
    (await p("/invitations/by-id/" + id + "/accept", {}, "stranger")).status,
    404,
  );
  const info = await p("/invitations/by-id/" + id, undefined, "worker");
  assert.deepEqual(info.body.grants, {
    "sample.finance": "accountant",
    "sample.seals": "operator",
  });
  assert.equal(Object.hasOwn(info.body, "module_permissions"), false);
  assert.equal(
    (await p("/invitations/by-id/" + id + "/accept", {}, "worker")).status,
    200,
  );
});
test("个人邀请提醒只统计有效待处理邀请，已接受与过期邀请不计入", async () => {
  assert.equal(
    (await p("/bootstrap", undefined, "worker")).body.pending_invitations,
    0,
  );
  const invitation = await change("/invitations", {
    email: "stranger@product.test",
    grants: {},
  });
  assert.equal(invitation.status, 200);
  assert.equal(
    (await p("/bootstrap", undefined, "stranger")).body.pending_invitations,
    1,
  );
  await env.dbs.platform.run(
    "UPDATE team_invitations SET expires_at=DATE_SUB(NOW(),INTERVAL 1 MINUTE) WHERE id=?",
    [invitation.body.id],
  );
  assert.equal(
    (await p("/bootstrap", undefined, "stranger")).body.pending_invitations,
    0,
  );
});
test("处理岗位可直接提交本人申请，并可办理本人付款和用印", async () => {
  const f = await req(
    `/api/finance/v1/teams/${team}/bootstrap`,
    undefined,
    "worker",
  );
  assert.equal(Object.hasOwn(f.body.user, "permissions"), false);
  const category = f.body.categories[0].id;
  const pay = await req(
    `/api/finance/v1/teams/${team}/payments`,
    {
      purpose: "本人付款",
      payee_name: "公司",
      bank_name: "测试银行",
      bank_account: "1234567890",
      category_id: category,
      amount: "12.50",
      invoice_mode: "after_payment",
    },
    "worker",
  );
  assert.equal(pay.status, 201, JSON.stringify(pay.body));
  const seal = await req(
    `/api/seals/v1/teams/${team}/requests`,
    {
      type: "other",
      title: "本人用印",
      purpose: "材料",
      seal_type: "company",
      copies: 1,
      signature_required: false,
    },
    "worker",
  );
  assert.equal(seal.status, 201, JSON.stringify(seal.body));
  await inTeam({ teamId: team, actorId: accounts.worker }, async () => {
    await env.dbs.finance.run(
      "UPDATE payment_requests SET status='approved' WHERE id=?",
      [pay.body.id],
    );
    await env.dbs.seals.run(
      "UPDATE requests SET status='stamping' WHERE id=?",
      [seal.body.id],
    );
  });
  const form = new FormData();
  form.set("posting_date", "2026-10-12");
  form.set("payment_date", "2026-10-12");
  form.set("payment_reference", "测试回单");
  form.append(
    "files",
    new Blob(["bank receipt"], { type: "text/plain" }),
    "bank.txt",
  );
  const paid = await env.request(
    env.base + `/api/finance/v1/teams/${team}/payments/${pay.body.id}/pay`,
    {
      method: "POST",
      headers: {
        Cookie: cookies.worker,
        "If-Match": String(pay.body.revision),
      },
      body: form,
    },
  );
  assert.equal(paid.status, 200, await paid.text());
  const scan = new FormData();
  scan.append(
    "file",
    new Blob(["signed scan"], { type: "text/plain" }),
    "scan.txt",
  );
  const scanResponse = await env.request(
    env.base +
      `/api/seals/v1/teams/${team}/requests/${seal.body.id}/attachments/scan`,
    {
      method: "POST",
      headers: {
        Cookie: cookies.worker,
        "If-Match": String(seal.body.revision),
      },
      body: scan,
    },
  );
  assert.equal(scanResponse.status, 201);
  const scanResult = await scanResponse.json();
  const ownSeal = await req(
    `/api/seals/v1/teams/${team}/requests/${seal.body.id}/stamp`,
    {},
    "worker",
    "POST",
    { "If-Match": String(scanResult.revision) },
  );
  assert.equal(ownSeal.status, 200, JSON.stringify(ownSeal.body));
});
test("撤销应用角色立即失去访问与申请权限，恢复角色后无需额外开关", async () => {
  assert.equal(
    (
      await change(
        "/members/" + accounts.worker,
        { role: "member", title: "", grants: {} },
        "PATCH",
      )
    ).status,
    200,
  );
  assert.equal(
    (await req(`/api/finance/v1/teams/${team}/bootstrap`, undefined, "worker"))
      .status,
    403,
  );
  assert.equal(
    (
      await req(
        `/api/seals/v1/teams/${team}/requests`,
        {
          type: "other",
          title: "无权限",
          seal_type: "company",
          copies: 1,
          signature_required: false,
        },
        "worker",
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await change(
        "/members/" + accounts.worker,
        {
          role: "member",
          title: "",
          grants: { "sample.finance": "accountant", "sample.seals": "operator" },
        },
        "PATCH",
      )
    ).status,
    200,
  );
  assert.equal(
    (await req(`/api/finance/v1/teams/${team}/bootstrap`, undefined, "worker"))
      .status,
    200,
  );
});
test("财务服务端分页、排序、权限计数与缺少处理人筛选", async () => {
  await change(
    "/members/" + accounts.owner,
    {
      role: "member",
      title: "",
      grants: { "sample.finance": "admin" },
    },
    "PATCH",
  );
  const category = (await req(`/api/finance/v1/teams/${team}/bootstrap`)).body
    .categories[0];
  await inTeam({ teamId: team, actorId: accounts.owner }, async () => {
    for (let i = 1; i <= 26; i++)
      await env.dbs.finance.run(
        "INSERT INTO expenses(id,code,title,applicant_id,total,description) VALUES(?,?,?,?,?,'')",
        [
          randomUUID(),
          "PAGE-" + i,
          "分页测试" + i,
          accounts.owner,
          (i + 0.25).toFixed(2),
        ],
      );
  });
  const base = `/api/finance/v1/teams/${team}/expenses`;
  const first = await req(base + "?size=20&sort=amount_desc");
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.items.length, 20);
  assert.equal(first.body.total, 26);
  assert.equal(first.body.items[0].total, "26.25");
  const second = await req(base + "?page=2&sort=amount_desc");
  assert.equal(second.body.items.length, 6);
  assert.ok(
    second.body.items.every(
      (i: any) => !first.body.items.some((j: any) => j.id === i.id),
    ),
  );
  assert.equal((await req(base + "?page=0")).status, 400);
  assert.equal((await req(base + "?size=101")).status, 400);
  assert.equal((await req(base, undefined, "worker")).body.total, 0);
  const payment = await req(
    `/api/finance/v1/teams/${team}/payments?scope=blocked`,
    undefined,
    "worker",
  );
  assert.equal(payment.status, 200);
  assert.equal(payment.body.total, 0);
  assert.ok(category.id);
});

test("审核岗位可以审核本人报销和印鉴，处理人筛选包含本人", async () => {
  assert.equal(
    (
      await change(
        "/members/" + accounts.owner,
        {
          role: "member",
          title: "",
          grants: { "sample.finance": "admin", "sample.seals": "admin" },
        },
        "PATCH",
      )
    ).status,
    200,
  );
  const expenseId = randomUUID();
  await inTeam({ teamId: team, actorId: accounts.owner }, () =>
    env.dbs.finance.run(
      "INSERT INTO expenses(id,code,title,description,applicant_id,status,total) VALUES(?,?,?,'',?,'submitted','10.00')",
      [expenseId, "SELF-REVIEW", "本人待审核", accounts.owner],
    ),
  );
  const financeBase = `/api/finance/v1/teams/${team}/expenses/${expenseId}`;
  const actionable = await req(
    `/api/finance/v1/teams/${team}/expenses?scope=actionable&q=本人待审核`,
  );
  assert.ok(actionable.body.items.some((x: any) => x.id === expenseId));
  const blocked = await req(
    `/api/finance/v1/teams/${team}/expenses?scope=blocked&q=本人待审核`,
  );
  assert.ok(!blocked.body.items.some((x: any) => x.id === expenseId));
  const detail = await req(financeBase);
  assert.equal(
    (
      await req(financeBase + "/review", { approve: true }, "owner", "POST", {
        "If-Match": String(detail.body.revision),
      })
    ).status,
    200,
  );
  const seal = await req(`/api/seals/v1/teams/${team}/requests`, {
    type: "other",
    title: "本人审核材料",
    seal_type: "company",
    copies: 1,
    signature_required: false,
  });
  assert.equal(seal.status, 201);
  await inTeam({ teamId: team, actorId: accounts.owner }, () =>
    env.dbs.seals.run("UPDATE requests SET status='submitted' WHERE id=?", [
      seal.body.id,
    ]),
  );
  assert.equal(
    (
      await req(
        `/api/seals/v1/teams/${team}/requests/${seal.body.id}/review`,
        { approve: true },
        "owner",
        "POST",
        { "If-Match": String(seal.body.revision) },
      )
    ).status,
    200,
  );
  await inTeam({ teamId: team, actorId: accounts.owner }, async () => {
    assert.equal(
      (
        await env.dbs.finance.one("SELECT status FROM expenses WHERE id=?", [
          expenseId,
        ])
      ).status,
      "approved",
    );
    assert.equal(
      (
        await env.dbs.seals.one("SELECT status FROM requests WHERE id=?", [
          seal.body.id,
        ])
      ).status,
      "stamping",
    );
  });
});

test("支出台账跨来源分页无遗漏重复，合计与筛选独立于页码", async () => {
  const category = (await req(`/api/finance/v1/teams/${team}/bootstrap`)).body
    .categories[0];
  const expected = new Set<string>();
  await inTeam({ teamId: team, actorId: accounts.owner }, async () => {
    for (const source of ["expenses", "payments"]) {
      for (let i = 0; i < 23; i++) {
        const id = randomUUID(),
          key = randomUUID();
        expected.add(source + ":" + id);
        const date = "2026-10-" + String(1 + (i % 8)).padStart(2, "0");
        if (source === "expenses") {
          await env.dbs.finance.run(
            "INSERT INTO expenses(id,code,title,description,applicant_id,status,total) VALUES(?,?,?,'',?,'posted','1.25')",
            [id, "LEDGER-E-" + i, "分页报销", accounts.owner],
          );
          await env.dbs.finance.run(
            "INSERT INTO expense_items(id,expense_id,category_id,category_name,expense_date,description,amount,position) VALUES(?,?,?,?,?,'分页费用','1.25',0)",
            [key, id, category.id, category.name, date],
          );
          await env.dbs.finance.run(
            "INSERT INTO ledger(id,expense_id,amount,posting_date,actor_id) VALUES(?,?,'1.25',?,?)",
            [randomUUID(), id, date, accounts.worker],
          );
        } else {
          await env.dbs.finance.run(
            "INSERT INTO payment_requests(id,code,purpose,applicant_id,category_id,category_name,status,total) VALUES(?,?,?,?,?,?,'archived','2.50')",
            [
              id,
              "LEDGER-P-" + i,
              "分页付款",
              accounts.owner,
              category.id,
              category.name,
            ],
          );
          await env.dbs.finance.run(
            "INSERT INTO payment_ledger(id,payment_id,amount,posting_date,actor_id) VALUES(?,?,'2.50',?,?)",
            [key, id, date, accounts.worker],
          );
        }
      }
    }
  });
  const route = `/api/finance/v1/teams/${team}/spending-ledger`;
  const entries: any[] = [];
  for (let page = 1; page <= 3; page++) {
    const result = await req(route + "?to=2026-10-08&page=" + page);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.totalRows, 46);
    assert.equal(result.body.total, "86.25");
    assert.equal(result.body.entries.length, page === 3 ? 6 : 20);
    entries.push(...result.body.entries);
  }
  assert.deepEqual(
    new Set(entries.map((e) => e.source + ":" + e.request_id)),
    expected,
  );
  assert.equal(entries.length, expected.size);
  assert.ok(
    entries.every(
      (e, i) => !i || entries[i - 1].posting_date >= e.posting_date,
    ),
  );
  const expenses = await req(route + "?to=2026-10-08&source=expenses&page=2");
  assert.equal(expenses.body.totalRows, 23);
  assert.equal(expenses.body.total, "28.75");
  assert.equal(expenses.body.entries.length, 3);
  const csv = await env.request(
    env.base + route + "?to=2026-10-08&format=csv&page=2",
    {
      headers: { Cookie: cookies.owner },
    },
  );
  assert.equal((await csv.text()).trim().split("\r\n").length, 47);
  assert.equal((await req(`/api/finance/v1/teams/${team}/ledger`)).status, 404);
});
