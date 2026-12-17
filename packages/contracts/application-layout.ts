/** Personal navigation metadata only; application visibility comes from authorization. */
export const ungroupedId = "ungrouped";
export type ApplicationGroup = {
  id: string;
  name: string;
  collapsed: boolean;
  applications: string[];
};
export type HomeLayout = { groups: ApplicationGroup[]; revision: number };
export function reconcileGroups(
  applications: { id: string }[],
  saved: ApplicationGroup[] = [],
): ApplicationGroup[] {
  const remaining = new Set(applications.map((app) => app.id));
  const take = (ids: string[]) => ids.filter((id) => remaining.delete(id));
  const groups = saved
    .filter((group) => group.id !== ungroupedId)
    .map((group) => ({
      ...group,
      applications: take(group.applications),
    }));
  const ungrouped = saved.find((group) => group.id === ungroupedId);
  groups.push({
    id: ungroupedId,
    name: "未分组",
    collapsed: ungrouped?.collapsed ?? false,
    applications: [...take(ungrouped?.applications || []), ...remaining],
  });
  return groups;
}
export function layoutApplications<T extends { id: string }>(
  applications: T[],
  groups: ApplicationGroup[],
): T[] {
  const byId = new Map(applications.map((app) => [app.id, app]));
  return reconcileGroups(applications, groups).flatMap((group) =>
    group.applications.map((id) => byId.get(id)!),
  );
}
export function moveApplication(
  groups: ApplicationGroup[],
  id: string,
  groupId: string,
  index: number,
): ApplicationGroup[] {
  const next = groups.map((group) => ({
    ...group,
    applications: group.applications.filter((value) => value !== id),
  }));
  const target = next.find((group) => group.id === groupId)!;
  target.applications.splice(index, 0, id);
  return next;
}
export function removeGroup(
  groups: ApplicationGroup[],
  id: string,
): ApplicationGroup[] {
  const removed = groups.find((group) => group.id === id)!;
  return groups
    .filter((group) => group.id !== id)
    .map((group) =>
      group.id === ungroupedId
        ? {
            ...group,
            applications: [...group.applications, ...removed.applications],
          }
        : group,
    );
}
