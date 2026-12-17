// Each browser document is bound to its original URL, independent of other tabs.
export const currentTeamId =
  typeof location === "undefined"
    ? ""
    : location.pathname.match(/^\/t\/([0-9a-f-]{36})(?:\/|$)/i)?.[1] || "";
export const teamHome = (teamId: string) => `/t/${teamId}/`;
