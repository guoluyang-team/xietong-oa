import type { Person } from "../contracts/modules";
import { currentTeamId } from "./team-navigation";
export type Stage = { role: string; label: string };
export function stageHandlers(
  stage: Stage,
  applicantId: string,
  people: Person[],
  canApply: (person: Person) => boolean,
) {
  return people.filter(
    (p) =>
      p.active &&
      (stage.role === "applicant"
        ? p.id === applicantId && canApply(p)
        : p.role === stage.role),
  );
}
export function WorkflowNotice({
  stage,
  applicantId,
  people,
  canApply,
  note,
}: {
  stage?: Stage;
  applicantId: string;
  people: Person[];
  canApply: (person: Person) => boolean;
  note?: string;
}) {
  if (!stage) return null;
  const handlers = stageHandlers(stage, applicantId, people, canApply);
  return (
    <section
      className={"oa-workflow-notice " + (!handlers.length ? "blocked" : "")}
      aria-label="当前处理事项"
    >
      <strong>{stage.label}</strong>
      {note && <p>{note}</p>}
      {handlers.length ? (
        <p>
          处理人：
          {handlers
            .slice(0, 4)
            .map((p) => p.name)
            .join("、")}
          {handlers.length > 4 ? ` 等 ${handlers.length} 人` : ""}
        </p>
      ) : (
        <p>
          {stage.role === "applicant"
            ? "申请人当前无法访问此应用。请联系团队管理员恢复应用访问，由原申请人完成。"
            : "尚无可办理此单的有效人员。请联系团队管理员配置对应应用岗位。"}
        </p>
      )}
      {!handlers.length && (
        <a className="oa-text-link" href={`/t/${currentTeamId}/team/#contacts`}>
          查看团队管理联系人
        </a>
      )}
    </section>
  );
}

/** Only the current module's authorized directory is used, never another module's records. */
export function WorkflowReadiness({
  people,
  canApply,
  applicantId,
  roles,
}: {
  people: Person[];
  canApply: (person: Person) => boolean;
  applicantId: string;
  roles: { role: string; label: string }[];
}) {
  const missing = roles.filter(
    (stage) => !stageHandlers(stage, applicantId, people, canApply).length,
  );
  if (!missing.length) return null;
  return (
    <section className="oa-workflow-notice blocked" aria-label="处理岗位检查">
      <strong>
        您的申请尚缺处理岗位：{missing.map((r) => r.label).join("、")}
      </strong>
      <p>可先保存草稿。提交前请联系团队管理员配置对应应用岗位。</p>
      <a className="oa-text-link" href={`/t/${currentTeamId}/team/#contacts`}>
        查看团队管理联系人
      </a>
    </section>
  );
}
