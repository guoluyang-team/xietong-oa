import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import type { Workspace } from "./types";
export const isNative = Capacitor.isNativePlatform();
export async function clearNativeReminders() {
  if (!isNative) return;
  const pending = await LocalNotifications.getPending();
  if (pending.notifications.length)
    await LocalNotifications.cancel({
      notifications: pending.notifications.map((n) => ({ id: n.id })),
    });
}
function notificationId(value: string) {
  let n = 2166136261;
  for (const char of value) n = Math.imul(n ^ char.charCodeAt(0), 16777619);
  return n >>> 1 || 1;
}
export async function syncNativeReminders(data: Workspace) {
  if (!isNative) return;
  const permission = await LocalNotifications.checkPermissions();
  if (permission.display !== "granted") return;
  await clearNativeReminders();
  if (!data.user.notify_enabled) return;
  const reminders = data.tasks
    .filter(
      (t) =>
        t.owner_id === data.user.id &&
        t.due_date &&
        !["done", "cancelled"].includes(t.status) &&
        data.projects.some(
          (p) => p.id === t.project_id && p.status === "active",
        ),
    )
    .map((t) => ({
      id: notificationId(t.id),
      title: "任务今天到期",
      body: t.title,
      schedule: { at: new Date(t.due_date + "T09:00:00+08:00") },
      extra: { taskId: t.id, projectId: t.project_id },
    }))
    .filter((n) => n.schedule.at.getTime() > Date.now())
    .sort((a, b) => a.schedule.at.getTime() - b.schedule.at.getTime())
    .slice(0, 50);
  if (reminders.length)
    await LocalNotifications.schedule({ notifications: reminders });
}
export async function enableNativeReminders(data: Workspace) {
  if (!isNative) throw new Error("请在安装后的手机 App 中开启设备提醒");
  const permission = await LocalNotifications.requestPermissions();
  if (permission.display !== "granted")
    throw new Error("未获得通知权限，可以稍后在系统设置中开启");
  await syncNativeReminders(data);
}
