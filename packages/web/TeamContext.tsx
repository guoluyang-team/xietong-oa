import { createContext, useContext, type ReactNode } from "react";
import { teamColor } from "./team-display";
export type VisibleTeam = { id: string; name: string };
const Context = createContext<VisibleTeam | null>(null);
export function VisibleTeamProvider({
  team,
  children,
}: {
  team: VisibleTeam | null;
  children: ReactNode;
}) {
  return <Context.Provider value={team}>{children}</Context.Provider>;
}
export function TeamLabel() {
  const team = useContext(Context);
  return team ? (
    <span className="oa-dialog-team">
      <span
        className="oa-team-dot"
        style={{ background: teamColor(team.id) }}
      />
      {team.name}
    </span>
  ) : null;
}
