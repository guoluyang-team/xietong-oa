import type { User } from "./core.ts";
import { transaction } from "./db.ts";
import { createTemplate, type VersionInput } from "./templates.ts";

export const demoTemplates = [
  {
    name: "内部研发项目",
    color: "#7c3aed",
    description: "技术研究、产品开发与测试验证。",
    states: ["待启动", "研发中", "测试中", "已完成", "已取消"],
    tasks: [
      "明确研发目标与需求",
      "完成技术方案设计",
      "实现核心功能",
      "开展测试与问题修复",
      "组织成果验收",
    ],
  },
  {
    name: "技术服务项目",
    color: "#2563eb",
    description: "需求确认、技术实施与客户验收。",
    states: ["待启动", "实施中", "待验收", "已验收", "已取消"],
    tasks: [
      "确认服务范围与需求",
      "编制技术实施方案",
      "开展现场实施",
      "整理测试与服务报告",
      "完成服务验收",
    ],
  },
  {
    name: "施工项目",
    color: "#d97706",
    description: "施工准备、现场实施与竣工验收。",
    states: ["准备中", "施工中", "待验收", "已竣工", "已取消"],
    tasks: [
      "确认施工范围与图纸",
      "完成进场准备",
      "实施现场施工",
      "开展质量检查",
      "完成竣工验收",
    ],
  },
  {
    name: "投标项目",
    color: "#0891b2",
    description: "招标分析、标书编制与投标跟进。",
    states: ["编标中", "内部审核", "已递交", "已中标", "未中标"],
    tasks: [
      "分析招标要求",
      "收集资质与证明材料",
      "编制技术与商务文件",
      "完成投标文件复核",
      "递交标书并跟进结果",
    ],
  },
];
export function demoVersion(
  template: (typeof demoTemplates)[number],
): VersionInput {
  return {
    description: template.description,
    notes: "初始版本",
    color: template.color,
    statuses: template.states.map((name, i) => ({
      name,
      kind: i === 3 ? "completed" : i === 4 ? "cancelled" : "active",
      color: ["#64748b", template.color, "#d97706", "#059669", "#94a3b8"][i],
    })),
    tasks: template.tasks.map((title, i) => ({
      title,
      description: "完成工作并整理相关资料，提交验收人确认。",
      priority: i === 1 ? "high" : "medium",
    })),
  };
}
export async function seedTemplates(actor: User) {
  if (process.env.NODE_ENV === "production")
    throw new Error("生产环境禁止加载演示模板");
  const versions = [];
  for (const template of demoTemplates)
    versions.push(
      await transaction((db) =>
        createTemplate(db, template.name, demoVersion(template), actor),
      ),
    );
  return versions;
}
