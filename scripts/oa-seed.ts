import { fileURLToPath } from "node:url";
import "dotenv/config";
import bcrypt from "bcryptjs";
import { createDatabase } from "../packages/server/db.ts";
import { id, localDay } from "../packages/server/core.ts";
import { putObject } from "../packages/server/storage.ts";
import { libraryDocuments, noticeExamples } from "./oa-demo-content.ts";

function dayOffset(days: number) {
  const date = new Date(localDay() + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
export async function seed(
  targets = ["project", "library", "notices", "finance", "task-center"],
) {
  const selected = new Set(targets);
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
    const project = dbs.project;
    if (
      selected.has("project") &&
      !(await project.one("SELECT id FROM project_templates LIMIT 1"))
    ) {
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
          "INSERT INTO projects(id,code,name,template_version_id,status_id,description,organization,owner_id,start_date,due_date,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
          [
            pid,
            `PX-${localDay().slice(0, 4)}-${String(i + 1).padStart(3, "0")}`,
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
            dayOffset(-24),
            dayOffset(36),
            dayOffset(-25) + " 09:00:00",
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
            "INSERT INTO tasks(id,project_id,title,description,owner_id,reviewer_id,status,priority,start_date,due_date,created_by,completed_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [
              tid,
              pid,
              t.title,
              t.description,
              j % 2 ? engineer.id : admin.id,
              reviewer.id,
              ["done", "done", "doing", "review", "todo"][j],
              t.priority,
              dayOffset(-24 + j * 6),
              dayOffset(-10 + j * 10),
              admin.id,
              j < 2 ? dayOffset(-12 + j * 6) + " 16:00:00" : null,
              dayOffset(-24) + " 09:00:00",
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
        const projectName = (
          await project.one("SELECT name FROM projects WHERE id=?", [pid])
        ).name;
        for (const name of ["实施方案.md", "工作进度清单.txt"]) {
          const fileId = id(),
            vid = id(),
            key = `projects/${pid}/${fileId}/${vid}/${name}`,
            body = Buffer.from(
              `# ${name.split(".")[0]}\n\n项目：${projectName}\n\n目标：明确实施范围、任务分工与验收要求。\n\n1. 确认需求与技术方案。\n2. 按计划实施并整理过程资料。\n3. 完成检查后提交验收。\n`,
            );
          await putObject(key, body, "text/plain");
          await project.run(
            "INSERT INTO files(id,project_id,folder_id,name,created_by) VALUES(?,?,?,?,?)",
            [fileId, pid, fid, name, admin.id],
          );
          await project.run(
            "INSERT INTO file_versions(id,file_id,version,object_key,mime_type,size,uploaded_by) VALUES(?,?,1,?,?,?,?)",
            [vid, fileId, key, "text/plain", body.length, admin.id],
          );
        }

        await project.run(
          "INSERT INTO activities(id,project_id,actor_id,action,detail,entity_id,created_at) VALUES(?,?,?,'创建项目',?,?,?)",
          [id(), pid, admin.id, projectName, pid, dayOffset(-25) + " 09:00:00"],
        );
      }
    }
    const library = dbs.library;
    if (
      selected.has("library") &&
      !(await library.one("SELECT id FROM folders LIMIT 1"))
    )
      for (const folder of libraryDocuments) {
        const fid = id();
        await library.run(
          "INSERT INTO folders(id,name,restricted,created_by) VALUES(?,?,?,?)",
          [fid, folder.folder, folder.restricted, admin.id],
        );
        await library.run(
          "INSERT INTO folder_members(folder_id,user_id,can_write) VALUES(?,?,1)",
          [fid, engineer.id],
        );
        for (const document of folder.files) {
          const file = id(),
            version = id(),
            key = `library/${file}/${version}/${document.name}`,
            content = Buffer.from(document.body + "\n");
          await putObject(key, content, "text/plain");
          await library.run(
            "INSERT INTO files(id,folder_id,name,tags,created_by) VALUES(?,?,?,?,?)",
            [file, fid, document.name, folder.folder, admin.id],
          );
          await library.run(
            "INSERT INTO file_versions(id,file_id,version,object_key,mime_type,size,uploaded_by) VALUES(?,?,1,?,?,?,?)",
            [version, file, key, "text/plain", content.length, admin.id],
          );
        }
      }
    const notices = dbs.notices;
    if (
      selected.has("notices") &&
      !(await notices.one("SELECT id FROM notices LIMIT 1"))
    )
      for (const notice of noticeExamples) {
        const nid = id(),
          status = notice.draft ? "draft" : "published",
          audience = notice.selected ? "selected" : "all",
          recipients = notice.selected ? [engineer.id, reviewer.id] : [];
        await notices.run(
          "INSERT INTO notices(id,title,body,author_id,status,audience,pinned,revision,published_at) VALUES(?,?,?,?,?,?,?,?,?)",
          [
            nid,
            notice.title,
            notice.body,
            admin.id,
            status,
            audience,
            notice.pinned,
            notice.draft ? 0 : 1,
            notice.draft ? null : new Date(),
          ],
        );
        for (const uid of recipients)
          await notices.run(
            "INSERT INTO recipients(notice_id,user_id) VALUES(?,?)",
            [nid, uid],
          );
        await notices.run(
          "INSERT INTO audit_log(id,notice_id,actor_id,action) VALUES(?,?,?,'创建草稿')",
          [id(), nid, admin.id],
        );
        if (!notice.draft) {
          await notices.run(
            "INSERT INTO publications(notice_id,revision,snapshot,actor_id) VALUES(?,1,?,?)",
            [
              nid,
              JSON.stringify({
                ...(await notices.one("SELECT * FROM notices WHERE id=?", [
                  nid,
                ])),
                status: "draft",
                revision: 0,
                published_at: null,
                recipients: recipients.map((user_id) => ({ user_id })),
                attachments: [],
              }),
              admin.id,
            ],
          );
          await notices.run(
            "INSERT INTO audit_log(id,notice_id,actor_id,action) VALUES(?,?,?,'发布公告')",
            [id(), nid, admin.id],
          );
        }
      }
    const { seedFinance } = await import("./oa-finance-seed.ts");
    if (selected.has("finance"))
      await seedFinance(dbs.finance, {
        applicant: engineer.id,
        reviewer: reviewer.id,
        accountant: accountant.id,
      });
    const taskCenter = dbs["task-center"];
    if (
      selected.has("task-center") &&
      !(await taskCenter.one("SELECT id FROM tasks LIMIT 1"))
    ) {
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
        const late = i === 0 || i === 6 || i === 12,
          dateStart = dayOffset(late ? -7 : -5),
          end = dayOffset(
            late ? -2 : status === "done" ? -1 : i % 4 === 0 ? 0 : 3 + (i % 7),
          ),
          createdAt = dayOffset(-8) + " 09:00:00",
          submittedAt = ["review", "done"].includes(status)
            ? dayOffset(-2) + " 11:00:00"
            : null,
          completedAt = status === "done" ? dayOffset(-1) + " 16:00:00" : null;
        await taskCenter.run(
          "INSERT INTO tasks(id,code,title,description,creator_id,owner_id,reviewer_id,status,priority,start_date,due_date,submitted_at,completed_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          [
            tid,
            `RW-${localDay().slice(0, 4)}-${String(i + 1).padStart(3, "0")}`,
            titles[i],
            "完成所列工作事项，整理执行结果，由验收人核对确认。",
            creator.id,
            owner.id,
            acceptor.id,
            status,
            ["normal", "high", "urgent"][i % 3],
            dateStart,
            end,
            submittedAt,
            completedAt,
            createdAt,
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
        for (const purpose of [
          "requirement",
          ...(["review", "done"].includes(status) ? ["result"] : []),
        ]) {
          const aid = id(),
            name = purpose === "requirement" ? "工作要求.txt" : "执行结果.txt",
            key = `task-center/${tid}/${aid}/${name}`,
            body = Buffer.from(
              purpose === "requirement"
                ? `任务：${titles[i]}\n\n1. 确认范围与要求。\n2. 完成检查清单，整理结果。\n3. 提交验收人确认。\n`
                : `任务：${titles[i]}\n\n检查清单已逐项完成，执行结果与要求一致，请验收人核对。\n`,
            );
          await putObject(key, body, "text/plain");
          await taskCenter.run(
            "INSERT INTO attachments(id,task_id,name,purpose,object_key,mime_type,size,uploaded_by,created_at) VALUES(?,?,?,?,?,'text/plain',?,?,?)",
            [
              aid,
              tid,
              name,
              purpose,
              key,
              body.length,
              purpose === "requirement" ? creator.id : owner.id,
              purpose === "requirement" ? createdAt : submittedAt,
            ],
          );
        }
        const events = [
          [creator.id, "创建任务", "", createdAt],
          [creator.id, "上传任务要求", "工作要求.txt", createdAt],
          ...(["doing", "review", "done"].includes(status)
            ? [[owner.id, "开始执行", "", dateStart + " 10:00:00"]]
            : []),
          ...(["review", "done"].includes(status)
            ? [
                [owner.id, "上传完成材料", "执行结果.txt", submittedAt!],
                [owner.id, "提交验收", "检查项与执行结果已核对", submittedAt!],
              ]
            : []),
          ...(status === "done"
            ? [[acceptor.id, "验收通过", "已确认执行结果", completedAt!]]
            : []),
          ...(status === "cancelled"
            ? [
                [
                  creator.id,
                  "取消任务",
                  "工作安排已调整",
                  dayOffset(-3) + " 15:00:00",
                ],
              ]
            : []),
        ];
        for (const [actor, action, note, created_at] of events)
          await taskCenter.run(
            "INSERT INTO history(id,task_id,actor_id,action,note,snapshot,created_at) VALUES(?,?,?,?,?,?,?)",
            [
              id(),
              tid,
              actor,
              action,
              note,
              action === "提交验收"
                ? JSON.stringify({
                    ...(await taskCenter.one("SELECT * FROM tasks WHERE id=?", [
                      tid,
                    ])),
                    status: "doing",
                    submitted_at: null,
                    completed_at: null,
                    checklist: await taskCenter.rows(
                      "SELECT id,title,done FROM checklist_items WHERE task_id=? ORDER BY position",
                      [tid],
                    ),
                    attachments: await taskCenter.rows(
                      "SELECT id,name,purpose,object_key,preview_key,mime_type,size FROM attachments WHERE task_id=? AND deleted_at IS NULL",
                      [tid],
                    ),
                  })
                : null,
              created_at,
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
