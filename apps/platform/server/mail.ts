import { sendMail } from "../../../packages/server/mail.ts";
const accountLink = (path: string, token: string) =>
  `${process.env.APP_ORIGIN || "http://localhost:5173"}/${path}?token=${encodeURIComponent(token)}`;
export function sendVerification(email: string, token: string) {
  return sendMail({
    to: email,
    subject: "验证您的办公平台邮箱",
    text: `请在 24 小时内打开链接完成邮箱验证：\n${accountLink("verify-email", token)}\n如非本人操作，请忽略。`,
  });
}
export function sendPasswordReset(email: string, token: string) {
  return sendMail({
    to: email,
    subject: "重置您的办公平台密码",
    text: `请在 30 分钟内打开链接设置新密码：\n${accountLink("reset-password", token)}\n重置后需重新登录。如非本人操作，请忽略。`,
  });
}
export function sendTeamInvitation(
  email: string,
  token: string,
  team: { name: string; code: string },
  inviter: string,
) {
  return sendMail({
    to: email,
    subject: `邀请加入 ${team.name}`,
    text: `${inviter} 邀请您加入 ${team.name}（${team.code}）。\n请使用 ${email} 登录并验证邮箱，核对团队与应用权限后接受邀请。邀请有效期为创建后的7天。\n${accountLink("invite", token)}\n如不认识邀请人，请忽略此邮件。`,
  });
}
