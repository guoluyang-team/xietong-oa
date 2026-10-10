import { fileURLToPath } from "node:url";
import "dotenv/config";
import bcrypt from "bcryptjs";
import { createDatabase } from "../packages/server/db.ts";
import { id, localDay } from "../packages/server/core.ts";
import { putObject } from "../packages/server/storage.ts";
export async function seed() {
  if (process.env.NODE_ENV === "production")
    throw new Error("生产环境禁止加载示例数据");
  const password = process.env.DEMO_PASSWORD;
  if (!password || password.length < 10)
    throw new Error("设置至少 10 位的 DEMO_PASSWORD");
  const dbs = Object.fromEntries(
    ["platform", "project", "library", "notices", "finance", "task-center"].map(
      (n) => [n, createDatabase(n)],
    ),
  );
  try {
    const platform = dbs.platform;
    if (!(await platform.one("SELECT id FROM users LIMIT 1"))) {
      const hash = await bcrypt.hash(password, 12);
      const names = [
        "林予安",
        "陈思远",
        "许知夏",
        "周启明",
        "陆可欣",
        "沈亦舟",
      ];
      const titles = [
        "平台管理员",
        "技术总监",
        "研发工程师",
        "财务专员",
        "行政专员",
        "技术工程师",
      ];
      for (let i = 0; i < names.length; i++) {
        const uid = id();
        await platform.run(
          "INSERT INTO users(id,name,email,password_hash,role,title,color) VALUES(?,?,?,?,?,?,?)",
          [
            uid,
            names[i],
            i ? "member" + i + "@projectflow.local" : "admin@projectflow.local",
            hash,
            i ? "member" : "admin",
            titles[i],
            ["#2563eb", "#7c3aed", "#059669", "#d97706", "#0891b2", "#db2777"][
              i
            ],
          ],
        );
        for (const module of [
          "project",
          "library",
          "notices",
          "finance",
          "task-center",
        ]) {
          const role =
            i === 0
              ? "admin"
              : module === "project" && i === 1
                ? "manager"
                : module === "finance" && i === 1
                  ? "admin"
                  : module === "finance" && i === 3
                    ? "accountant"
                    : module === "notices" && i === 4
                      ? "publisher"
                      : "member";
          await platform.run(
            "INSERT INTO module_grants(user_id,module_id,role) VALUES(?,?,?)",
            [uid, module, role],
          );
        }
      }
    }
    const users = await platform.rows("SELECT * FROM users ORDER BY email"),
      admin = users.find((u) => u.role === "admin"),
      reviewer = users.find((u) => u.email === "member1@projectflow.local"),
      engineer = users.find((u) => u.email === "member2@projectflow.local"),
      accountant = users.find((u) => u.email === "member3@projectflow.local");
    if (!(await dbs["task-center"].one("SELECT id FROM tasks LIMIT 1")))
      for (const u of users.filter((u) =>
        /^(admin|member[1-5])@projectflow\.local$/.test(u.email),
      ))
        await platform.run(
          "INSERT IGNORE INTO module_grants(user_id,module_id,role) VALUES(?,'task-center',?)",
          [u.id, u.role === "admin" ? "admin" : "member"],
        );
    const project = dbs.project;
    if (!(await project.one("SELECT id FROM project_templates LIMIT 1"))) {
      const { seedTemplates } =
        await import("../apps/project/server/demo-templates.ts");
      await seedTemplates({ ...admin, role: "admin" });
      const versions = await project.rows(
        "SELECT v.*,c.name FROM template_versions v JOIN project_templates c ON c.id=v.template_id WHERE v.sealed=1 ORDER BY v.created_at,v.id",
      );
      for (const [i, v] of versions.entries()) {
        const pid = id(),
          status = await project.one(
            "SELECT id FROM template_statuses WHERE version_id=? ORDER BY position LIMIT 1 OFFSET ?",
            [v.id, v.name === "投标项目" ? 0 : 1],
          );
        await project.run(
          "INSERT INTO projects(id,code,name,template_version_id,status_id,description,organization,owner_id,start_date,due_date) VALUES(?,?,?,?,?,?,?,?,?,?)",
          [
            pid,
            "PX-2026-" + String(i + 1).padStart(3, "0"),
            (
              {
                内部研发项目: "智能传感器研发",
                技术服务项目: "绿色制造技术服务",
                施工项目: "智能实验室改造",
                投标项目: "工业数据平台投标",
              } as Record<string, string>
            )[v.name] || v.name,
            v.id,
            status.id,
            "明确任务分工，按计划推进项目。",
            "科技研发中心",
            admin.id,
            "2026-09-01",
            "2026-12-31",
          ],
        );
        for (const u of users)
          await project.run(
            "INSERT INTO project_members(project_id,user_id) VALUES(?,?)",
            [pid, u.id],
          );
        const tasks = await project.rows(
          "SELECT * FROM template_tasks WHERE version_id=? ORDER BY position",
          [v.id],
        );
        for (const [j, t] of tasks.entries()) {
          const tid = id();
          await project.run(
            "INSERT INTO tasks(id,project_id,title,description,owner_id,reviewer_id,status,priority,start_date,due_date,created_by,completed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            [
              tid,
              pid,
              t.title,
              t.description,
              j % 2 ? engineer.id : admin.id,
              reviewer.id,
              ["done", "done", "doing", "review", "todo"][j],
              t.priority,
              "2026-09-" + String(1 + j * 3).padStart(2, "0"),
              "2026-11-" + String(1 + j * 3).padStart(2, "0"),
              admin.id,
              j < 2 ? "2026-10-01 10:00:00" : null,
            ],
          );
          for (let k = 0; k < 3; k++)
            await project.run(
              "INSERT INTO checklist_items(id,task_id,title,done,position) VALUES(?,?,?,?,?)",
              [
                id(),
                tid,
                ["确认工作范围", "完成执行并整理资料", "核对结果并提交验收"][k],
                [0, 1, 3].includes(j),
                k,
              ],
            );
        }
        const fid = id();
        await project.run(
          "INSERT INTO folders(id,project_id,name) VALUES(?,?,?)",
          [fid, pid, "项目资料"],
        );
        await project.run(
          "INSERT INTO comments(id,project_id,entity_type,entity_id,author_id,body) VALUES(?,?,'project',?,?,?)",
          [
            id(),
            pid,
            pid,
            admin.id,
            "本周请大家更新任务进展，相关材料统一上传至项目资料。",
          ],
        );
      }
    }

    for (const p of await project.rows(
      "SELECT * FROM projects WHERE code LIKE 'PX-2026-%'",
    )) {
      if (
        await project.one("SELECT id FROM files WHERE project_id=? LIMIT 1", [
          p.id,
        ])
      )
        continue;
      const folder = await project.one(
        "SELECT id FROM folders WHERE project_id=? ORDER BY position LIMIT 1",
        [p.id],
      );
      if (!folder) continue;
      for (const name of ["实施方案.md", "工作进度清单.txt"]) {
        const fid = id(),
          vid = id(),
          key = `projects/${p.id}/${fid}/${vid}/${name}`,
          body = Buffer.from(
            `# ${name.split(".")[0]}\n\n项目：${p.name}\n\n目标：明确实施范围、任务分工与验收要求。\n\n1. 确认需求与技术方案。\n2. 按计划实施并整理过程资料。\n3. 完成检查后提交验收。\n`,
          );
        await putObject(key, body, "text/plain");
        await project.run(
          "INSERT INTO files(id,project_id,folder_id,name,created_by) VALUES(?,?,?,?,?)",
          [fid, p.id, folder.id, name, admin.id],
        );
        await project.run(
          "INSERT INTO file_versions(id,file_id,version,object_key,mime_type,size,uploaded_by) VALUES(?,?,1,?,?,?,?)",
          [vid, fid, key, "text/plain", body.length, admin.id],
        );
      }
    }
    for (const p of await project.rows(
      "SELECT id,name FROM projects WHERE code LIKE 'PX-2026-%'",
    )) {
      if (
        !(await project.one(
          "SELECT id FROM activities WHERE project_id=? LIMIT 1",
          [p.id],
        ))
      )
        await project.run(
          "INSERT INTO activities(id,project_id,actor_id,action,detail,entity_id) VALUES(?,?,?,'创建项目',?,?)",
          [id(), p.id, admin.id, p.name, p.id],
        );
    }
    const library = dbs.library;
    if (!(await library.one("SELECT id FROM folders LIMIT 1")))
      for (const [i, name] of [
        "制度与流程",
        "常用模板",
        "技术资料",
        "管理资料",
      ].entries()) {
        const fid = id();
        await library.run(
          "INSERT INTO folders(id,name,restricted,created_by) VALUES(?,?,?,?)",
          [fid, name, i === 3, admin.id],
        );
        await library.run(
          "INSERT INTO folder_members(folder_id,user_id,can_write) VALUES(?,?,1)",
          [fid, engineer.id],
        );
        for (let j = 0; j < 2; j++) {
          const file = id(),
            version = id(),
            filename = [
              ["费用报销规范.txt", "文件命名约定.txt"],
              ["技术方案模板.md", "会议纪要模板.md"],
              ["设备选型指南.md", "现场调试清单.txt"],
              ["供应商评估要点.txt", "年度管理计划.md"],
            ][i][j],
            key = `library/${file}/${version}/${filename}`,
            content = Buffer.from(
              `${filename}\n\n${name}\n\n1. 明确责任人与执行日期。\n2. 及时整理原始材料并核对信息。\n3. 提交内部审核，保留确认后的文件版本。\n`,
            );
          await putObject(key, content, "text/plain");
          await library.run(
            "INSERT INTO files(id,folder_id,name,tags,created_by) VALUES(?,?,?,?,?)",
            [file, fid, filename, name, admin.id],
          );
          await library.run(
            "INSERT INTO file_versions(id,file_id,version,object_key,mime_type,size,uploaded_by) VALUES(?,?,1,?,?,?,?)",
            [version, file, key, "text/plain", content.length, admin.id],
          );
        }
      }
    const notices = dbs.notices;
    if (!(await notices.one("SELECT id FROM notices LIMIT 1")))
      for (const [i, title] of [
        "关于第四季度项目计划更新的通知",
        "实验室设备使用与维护安排",
        "费用报销材料提交说明",
        "内部技术分享活动安排",
      ].entries()) {
        const nid = id(),
          body = [
            "请各项目负责人更新第四季度任务计划，确认负责人、验收人与起止日期。\n\n本周五前完成本轮计划确认；项目讨论请在对应项目聊天中进行。",
            "实验室设备维护安排在本周末进行。请提前登记使用需求，完成后填写设备使用记录。",
            "请按材料、设备、差旅等类别填写费用明细，并上传相应凭证。提交后进入审核，审核通过后由财务办理报销。",
            "下周三下午举行技术分享会，请有意分享的同事提前准备主题与材料。",
          ][i];
        await notices.run(
          "INSERT INTO notices(id,title,body,author_id,status,audience,pinned,revision,published_at) VALUES(?,?,?,?,'published','all',?,1,NOW())",
          [nid, title, body, admin.id, i === 0],
        );
        await notices.run(
          "INSERT INTO publications(notice_id,revision,snapshot,actor_id) VALUES(?,1,?,?)",
          [nid, JSON.stringify({ title, body }), admin.id],
        );
      }
    const finance = dbs.finance;
    if (!(await finance.one("SELECT id FROM categories LIMIT 1")))
      for (const name of ["材料费", "设备费", "差旅费", "办公费", "其他费用"])
        await finance.run("INSERT INTO categories(id,name) VALUES(?,?)", [
          id(),
          name,
        ]);
    if (!(await finance.one("SELECT id FROM expenses LIMIT 1"))) {
      const categories = await finance.rows(
        "SELECT * FROM categories ORDER BY name",
      );
      const cats = [
        "材料费",
        "设备费",
        "差旅费",
        "办公费",
        "差旅费",
        "材料费",
      ].map((name) => categories.find((c) => c.name === name));
      for (let i = 0; i < 6; i++) {
        const eid = id(),
          status = [
            "draft",
            "submitted",
            "supplement",
            "approved",
            "posted",
            "archived",
          ][i],
          amount = [
            "286.50",
            "1580.00",
            "936.80",
            "2400.00",
            "680.30",
            "320.00",
          ][i];
        await finance.run(
          "INSERT INTO expenses(id,code,title,description,applicant_id,status,total) VALUES(?,?,?,?,?,?,?)",
          [
            eid,
            "BX-20261009-EX0" + i,
            [
              "传感器试验材料采购",
              "研发设备配件采购",
              "客户现场差旅费用",
              "实验室办公设备",
              "现场技术服务交通费",
              "测试耗材采购",
            ][i],
            "费用明细及原始凭证已整理。",
            engineer.id,
            status,
            amount,
          ],
        );
        const itemId = id();
        await finance.run(
          "INSERT INTO expense_items(id,expense_id,category_id,category_name,expense_date,description,amount,position) VALUES(?,?,?,?,?,?,?,0)",
          [
            itemId,
            eid,
            cats[i % cats.length].id,
            cats[i % cats.length].name,
            localDay(),
            "项目工作费用",
            amount,
          ],
        );
        const rid = id(),
          name = "费用凭证.txt",
          key = `finance/${eid}/${rid}/${name}`,
          body = Buffer.from(
            `费用凭证\n业务：项目工作费用\n金额：${amount} 元\n`,
          );
        await putObject(key, body, "text/plain");
        await finance.run(
          "INSERT INTO receipts(id,expense_id,expense_item_id,name,object_key,mime_type,size,uploaded_by) VALUES(?,?,?,?,?,?,?,?)",
          [rid, eid, itemId, name, key, "text/plain", body.length, engineer.id],
        );
        if (i === 2)
          await finance.run(
            "UPDATE expenses SET supplement_round=1,return_reason='请补充交通费用说明' WHERE id=?",
            [eid],
          );
        if (i >= 2)
          await finance.run(
            "UPDATE expenses SET reviewed_by=?,reviewed_at=NOW() WHERE id=?",
            [reviewer.id, eid],
          );
        const applicant = engineer.id;
        const events = [
          [applicant, "创建报销单", ""],
          [applicant, "上传凭证", name],
          ...(i > 0 ? [[applicant, "提交审核", ""]] : []),
          ...(i === 2
            ? [
                [reviewer.id, "审核通过", "费用及凭证已核对"],
                [
                  accountant.id,
                  "财务退回补充材料（无需重审）",
                  "请补充交通费用说明",
                ],
              ]
            : []),
          ...(i >= 3 ? [[reviewer.id, "审核通过", "费用及凭证已核对"]] : []),
          ...(i >= 4
            ? [[accountant.id, "完成报销并记账", "费用已支付并登记"]]
            : []),
          ...(i === 5 ? [[applicant, "申请人确认到账，单据归档", ""]] : []),
        ];
        for (const [actor, action, note] of events) {
          const snapshot =
            action === "提交审核"
              ? JSON.stringify({
                  ...(await finance.one("SELECT * FROM expenses WHERE id=?", [
                    eid,
                  ])),
                  status: "draft",
                  items: await finance.rows(
                    "SELECT * FROM expense_items WHERE expense_id=?",
                    [eid],
                  ),
                  receipts: await finance.rows(
                    "SELECT * FROM receipts WHERE expense_id=?",
                    [eid],
                  ),
                })
              : null;
          await finance.run(
            "INSERT INTO expense_history(id,expense_id,actor_id,action,note,snapshot) VALUES(?,?,?,?,?,?)",
            [id(), eid, actor, action, note, snapshot],
          );
        }
        if (i >= 4) {
          const lid = id();
          await finance.run(
            "INSERT INTO ledger(id,expense_id,kind,amount,posting_date,actor_id) VALUES(?,?,'posting',?,?,?)",
            [lid, eid, amount, localDay(), accountant.id],
          );
          await finance.run(
            "UPDATE expenses SET payment_date=?,payment_reference='示例付款记录',paid_at=NOW(),paid_by=?,confirmed_at=IF(?=5,NOW(),NULL) WHERE id=?",
            [localDay(), accountant.id, i, eid],
          );
        }
      }
    }
    const taskCenter = dbs["task-center"];
    if (!(await taskCenter.one("SELECT id FROM tasks LIMIT 1"))) {
      const titles = [
        "完成实验室设备维护",
        "整理研发设备台账",
        "准备内部技术分享",
        "更新常用资料模板",
        "清点办公耗材",
        "核对仪器校准记录",
        "整理会议室设备",
        "准备新员工入职材料",
        "检查数据备份结果",
        "更新测试设备使用规范",
        "整理差旅费用材料",
        "核对供应商资料",
        "完成消防设备巡检",
        "安排办公网络检查",
        "整理部门培训资料",
        "确认设备借用归还",
        "更新公共通讯录",
        "盘点实验室工具",
        "整理技术文档目录",
        "确认年度维护安排",
      ];
      for (let i = 0; i < titles.length; i++) {
        const tid = id(),
          status = ["todo", "doing", "review", "done", "cancelled"][i % 5],
          owner = users[i % users.length],
          acceptor = users[(i + 1) % users.length],
          creator = users[(i + 2) % users.length];
        const start = new Date(localDay() + "T00:00:00Z"),
          late = i === 0 || i === 6 || i === 12;
        if (late) start.setUTCDate(start.getUTCDate() - 7);
        const dateStart = start.toISOString().slice(0, 10),
          due = new Date(start);
        due.setUTCDate(
          due.getUTCDate() + (late ? 5 : i % 4 === 0 ? 0 : 3 + (i % 7)),
        );
        const end = due.toISOString().slice(0, 10);
        await taskCenter.run(
          "INSERT INTO tasks(id,code,title,description,creator_id,owner_id,reviewer_id,status,priority,start_date,due_date,submitted_at,completed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,IF(? IN ('review','done'),NOW(),NULL),IF(?='done',NOW(),NULL))",
          [
            tid,
            "RW-DEMO-" + String(i + 1).padStart(3, "0"),
            titles[i],
            "完成所列工作事项，整理执行结果，由验收人核对确认。",
            creator.id,
            owner.id,
            acceptor.id,
            status,
            ["normal", "high", "urgent"][i % 3],
            dateStart,
            end,
            status,
            status,
          ],
        );
        for (let j = 0; j < 3; j++)
          await taskCenter.run(
            "INSERT INTO checklist_items(id,task_id,title,done,position) VALUES(?,?,?,?,?)",
            [
              id(),
              tid,
              ["确认工作要求", "完成执行并整理材料", "核对执行结果"][j],
              ["review", "done"].includes(status) ||
                (status === "doing" && j === 0),
              j,
            ],
          );
        const aid = id(),
          name = "工作要求.txt",
          key = `task-center/${tid}/${aid}/${name}`,
          body = Buffer.from(
            `任务：${titles[i]}\n\n1. 确认范围与要求。\n2. 完成检查清单，整理结果。\n3. 提交验收人确认。\n`,
          );
        await putObject(key, body, "text/plain");
        await taskCenter.run(
          "INSERT INTO attachments(id,task_id,name,purpose,object_key,mime_type,size,uploaded_by) VALUES(?,?,?,'requirement',?,'text/plain',?,?)",
          [aid, tid, name, key, body.length, creator.id],
        );
        const events = [
          [creator.id, "创建任务", ""],
          [creator.id, "上传任务要求", name],
          ...(["doing", "review", "done"].includes(status)
            ? [[owner.id, "开始执行", ""]]
            : []),
          ...(["review", "done"].includes(status)
            ? [[owner.id, "提交验收", "检查项与执行结果已核对"]]
            : []),
          ...(status === "done"
            ? [[acceptor.id, "验收通过", "已确认执行结果"]]
            : []),
          ...(status === "cancelled"
            ? [[creator.id, "取消任务", "工作安排已调整"]]
            : []),
        ];
        for (const [actor, action, note] of events)
          await taskCenter.run(
            "INSERT INTO history(id,task_id,actor_id,action,note,snapshot) VALUES(?,?,?,?,?,?)",
            [
              id(),
              tid,
              actor,
              action,
              note,
              action === "提交验收"
                ? JSON.stringify({
                    task: await taskCenter.one(
                      "SELECT * FROM tasks WHERE id=?",
                      [tid],
                    ),
                    checklist: await taskCenter.rows(
                      "SELECT * FROM checklist_items WHERE task_id=?",
                      [tid],
                    ),
                    attachments: await taskCenter.rows(
                      "SELECT * FROM attachments WHERE task_id=?",
                      [tid],
                    ),
                  })
                : null,
            ],
          );
        await taskCenter.run(
          "INSERT INTO comments(id,task_id,author_id,body) VALUES(?,?,?,?)",
          [
            id(),
            tid,
            creator.id,
            "请在任务中更新执行进展，相关材料上传到本任务附件。",
          ],
        );
      }
    }
  } finally {
    for (const db of Object.values(dbs)) await db.pool.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { initStorage } = await import("../packages/server/storage.ts");
  await initStorage();
  try {
    await seed();
  } finally {
    const { pool } = await import("../apps/project/server/db.ts");
    await pool.end();
  }
}
