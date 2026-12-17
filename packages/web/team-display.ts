export const teamRoleNames: Record<string, string> = {
  owner: "所有者",
  admin: "管理员",
  member: "成员",
};
export function teamColor(id: string) {
  const colors = [
    "#2563eb",
    "#7c3aed",
    "#087f8c",
    "#a64b16",
    "#176453",
    "#be185d",
  ];
  let sum = 0;
  for (const c of id) sum = (sum * 31 + c.charCodeAt(0)) >>> 0;
  return colors[sum % colors.length];
}
