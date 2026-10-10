export type Row = { id: string; [key: string]: any };
export interface User extends Row {
  name: string;
  email: string;
  role: "admin" | "manager" | "member";
  title: string;
  color: string;
  active: number;
  notify_enabled: number;
}
export interface Project extends Row {
  name: string;
  code: string;
  template_id: string;
  template_version_id: string;
  template_version: number;
  category_name: string;
  status_id: string;
  status_name: string;
  status_color: string;
  status_kind: "active" | "completed" | "cancelled";
  archived_at: string | null;
  description: string;
  organization: string;
  owner_id: string;
  status: string;
  start_date: string;
  due_date: string;
  color: string;
}
export interface Task extends Row {
  project_id: string;
  title: string;
  description: string;
  owner_id: string;
  reviewer_id: string;
  status: string;
  priority: string;
  start_date: string;
  due_date: string;
  blocked: number;
  blocked_reason: string;
  created_at: string;
}
export interface FileRecord extends Row {
  project_id: string | null;
  folder_id: string;
  task_id: string | null;
  name: string;
  tags: string;
  official: number;
  created_by: string;
  deleted_at: string | null;
  updated_at: string;
}
export interface Version extends Row {
  file_id: string;
  version: number;
  mime_type: string;
  size: number;
  note: string;
  uploaded_by: string;
  created_at: string;
  has_preview: number;
}
export interface Workspace {
  user: User;
  users: User[];
  projects: Project[];
  members: { project_id: string; user_id: string }[];
  tasks: Task[];
  folders: Row[];
  folderMembers: Row[];
  files: FileRecord[];
  versions: Version[];
  comments: Row[];
  activities: Row[];
  checklist: Row[];
  collaborators: { task_id: string; user_id: string }[];
  templates: ProjectTemplate[];
  config: { storage: string; officePreview: boolean; demo: boolean };
}
export interface TemplateStatus {
  id: string;
  name: string;
  color: string;
  kind: "active" | "completed" | "cancelled";
  position: number;
}
export interface PresetTask {
  id: string;
  title: string;
  description: string;
  priority: string;
  position: number;
}
export interface TemplateVersion {
  id: string;
  template_id: string;
  version_number: number;
  description: string;
  notes: string;
  color: string;
  created_at: string;
  created_by: string;
  statuses: TemplateStatus[];
  tasks: PresetTask[];
}
export interface ProjectTemplate {
  id: string;
  name: string;
  created_at: string;
  created_by: string;
  versions: TemplateVersion[];
}
export const statusKinds: Record<string, string> = {
  active: "进行中",
  completed: "已完成",
  cancelled: "已取消",
};
export const taskStatuses: Record<string, string> = {
  todo: "未开始",
  doing: "进行中",
  review: "待验收",
  done: "已完成",
  cancelled: "已取消",
};
export const priorities: Record<string, string> = {
  low: "低优先级",
  medium: "普通",
  high: "高优先级",
  urgent: "紧急",
};
