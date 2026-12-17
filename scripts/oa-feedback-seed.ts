import { createHash } from "node:crypto";
import { deleteObject, putObject } from "../packages/server/storage.ts";
import { teamObjectKey } from "../packages/server/team-context.ts";
import { stableId } from "./oa-seed-utils.ts";

export async function seedFeedback(
  db: any,
  applicants: { id: string; name?: string }[],
  operator: { id: string; name?: string },
  team: { name: string; code: string },
) {
  const examples = [
    [
      "suggestion",
      "finance",
      "希望按费用类别快速筛选报销",
      "希望在报销列表中按类别查找本人单据。",
      "pending",
    ],
    [
      "issue",
      "library",
      "文档预览有时无法加载",
      "打开资料后出现加载失败，重新进入后恢复。",
      "pending",
    ],
    [
      "suggestion",
      "task-center",
      "希望保留任务列表的筛选条件",
      "返回任务列表时希望保留刚才选择的状态。",
      "processing",
    ],
    [
      "issue",
      "project",
      "项目文件名称显示不完整",
      "名称较长的文件在列表中难以区分。",
      "processing",
    ],
    [
      "suggestion",
      "notices",
      "公告阅读范围希望更直观",
      "希望在公告详情中更容易辨认阅读范围。",
      "waiting",
    ],
    [
      "issue",
      "seals",
      "扫描件预览偶尔显示空白",
      "打开签章扫描件时预览区域为空白。",
      "waiting",
    ],
    [
      "suggestion",
      "feedback",
      "补充说明时保留未发送的内容",
      "关闭窗口前希望有未保存提示。",
      "closed",
    ],
    [
      "issue",
      "platform",
      "账号登录提示已失效",
      "长时间未使用后重新打开页面，出现请先登录提示。",
      "closed",
    ],
  ];
  for (const [
    i,
    [type, scope, title, description, status],
  ] of examples.entries()) {
    const fid = stableId("feedback-" + i),
      creator = applicants[i % applicants.length].id;
    if (await db.one("SELECT id FROM feedback WHERE id=?", [fid])) continue;
    const aid = stableId("feedback-attachment-" + i),
      key = teamObjectKey("feedback", `${fid}/${aid}/问题说明.txt`);
    const body = Buffer.from(description + "\n反馈人已主动提供此说明。");
    await putObject(key, body, "text/plain");
    try {
      await db.transaction(async (tx: any) => {
        const hash = createHash("sha256").update(fid).digest("hex");
        await db.run(
          "INSERT INTO feedback(id,code,creator_id,type,scope,title,description,create_key,create_hash,creator_name,team_name,team_code) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
          [
            fid,
            `FK-EXAMPLE-${i + 1}`,
            creator,
            type,
            scope,
            title,
            description,
            fid,
            hash,
            applicants[i % applicants.length].name || "示例成员",
            team.name,
            team.code,
          ],
          tx,
        );
        const events: {
          action: string;
          from: string | null;
          to: string;
          body: string;
          actor: string;
          result?: string;
        }[] = [
          {
            action: "created",
            from: null,
            to: "pending",
            body: "",
            actor: creator,
          },
        ];
        if (status !== "pending")
          events.push({
            action: "start",
            from: "pending",
            to: "processing",
            body: "",
            actor: operator.id,
          });
        if (status === "processing")
          events.push({
            action: "reply",
            from: "processing",
            to: "processing",
            body: "已收到反馈，正在确认具体调整方案。",
            actor: operator.id,
          });
        if (status === "waiting")
          events.push({
            action: "request_info",
            from: "processing",
            to: "waiting",
            body: "请补充发生时间和操作步骤，方便进一步排查。",
            actor: operator.id,
          });
        if (status === "closed")
          events.push({
            action: "close",
            from: "processing",
            to: "closed",
            body:
              i === 6
                ? "窗口已提供未保存确认，关闭前可选择继续编辑。"
                : "登录会话过期后需要重新登录，已向您说明操作方法。",
            result: "explained",
            actor: operator.id,
          });
        for (const [n, e] of events.entries()) {
          const mid = stableId(`feedback-${i}-event-${n}`);
          await db.run(
            "INSERT INTO messages(id,feedback_id,author_id,author_role,perspective,action,body,result,resulting_status,revision,request_key,request_hash,author_name) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [
              mid,
              fid,
              e.actor,
              e.actor === creator ? "member" : "admin",
              e.actor === creator ? "submitter" : "operator",
              e.action,
              e.body,
              e.result || null,
              e.to,
              n + 1,
              mid,
              hash,
              e.actor === creator
                ? applicants[i % applicants.length].name || "示例成员"
                : operator.name || "团队运维",
            ],
            tx,
          );
          if (e.from !== e.to)
            await db.run(
              "INSERT INTO history(id,feedback_id,message_id,actor_id,from_status,to_status,actor_name) VALUES(?,?,?,?,?,?,?)",
              [
                stableId(`feedback-${i}-history-${n}`),
                fid,
                mid,
                e.actor,
                e.from,
                e.to,
                e.actor === creator
                  ? applicants[i % applicants.length].name || "示例成员"
                  : operator.name || "团队运维",
              ],
              tx,
            );
        }
        await db.run(
          "INSERT INTO attachments(id,uploaded_by,feedback_id,message_id,name,object_key,mime_type,size) VALUES(?,?,?,?,?,?,?,?)",
          [
            aid,
            creator,
            fid,
            stableId(`feedback-${i}-event-0`),
            "问题说明.txt",
            key,
            "text/plain",
            body.length,
          ],
          tx,
        );
        await db.run(
          "UPDATE feedback SET status=?,result=?,revision=?,handler_id=?,handler_name=?,handler_role=?,handled_at=? WHERE id=?",
          [
            status,
            events.at(-1)?.result || null,
            events.length,
            status === "pending" ? null : operator.id,
            status === "pending" ? null : operator.name || "团队运维",
            status === "pending" ? null : "admin",
            status === "pending" ? null : new Date(),
            fid,
          ],
          tx,
        );
      });
    } catch (error) {
      await deleteObject(key);
      throw error;
    }
  }
}
