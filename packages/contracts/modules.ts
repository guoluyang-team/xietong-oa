export const modules = {
  project: {
    name: "项目管理",
    description: "项目、任务、资料与团队协作",
    path: "/project/",
    color: "#2563eb",
    roles: { admin: "项目管理员", manager: "项目管理者", member: "项目成员" },
  },
  library: {
    name: "资料中心",
    description: "公共资料、文件版本与访问权限",
    path: "/library/",
    color: "#0891b2",
    roles: { admin: "资料管理员", member: "资料使用者" },
  },
  notices: {
    name: "通知公告",
    description: "公司公告、通知发布与阅读记录",
    path: "/notices/",
    color: "#d97706",
    roles: { admin: "公告管理员", publisher: "公告发布人", member: "公告读者" },
  },
  finance: {
    name: "智慧财务",
    description: "费用报销、审核与记账台账",
    path: "/finance/",
    color: "#059669",
    roles: {
      admin: "财务管理员",
      reviewer: "报销审核人",
      accountant: "财务记账人",
      member: "报销申请人",
    },
  },
  "task-center": {
    name: "任务中心",
    description: "日常任务、工作分配与验收",
    path: "/task-center/",
    color: "#7c3aed",
    roles: { admin: "任务管理员", member: "任务成员" },
  },
} as const;
export type ModuleId = keyof typeof modules;
export const moduleIds = Object.keys(modules) as ModuleId[];
export type Person = {
  id: string;
  name: string;
  email: string;
  title: string;
  color: string;
  active: number;
  notify_enabled: number;
  role: string;
  platform_role?: string;
};

export const serviceIds = ["platform", ...moduleIds];
export const envName = (name: string) =>
  name.toUpperCase().replaceAll("-", "_");
