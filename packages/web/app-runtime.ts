export type AppRuntimeContext = {
  installation_id: string;
  generation: number;
  app_id: string;
  api_key: string;
  team_id: string;
  token: string;
  platform_origin: string;
  extension_id?: string;
};
declare global {
  interface Window {
    __OA_APP__?: AppRuntimeContext;
  }
}
export const appRuntime = () =>
  typeof window === "undefined" ? undefined : window.__OA_APP__;

const formStates = new Map<string, { dirty: boolean; submitting: boolean }>();
function sendFormState() {
  const runtime = appRuntime();
  if (!runtime) return;
  window.parent.postMessage(
    {
      type: "oa.app.form-state",
      installation_id: runtime.installation_id,
      generation: runtime.generation,
      dirty: [...formStates.values()].some((s) => s.dirty),
      submitting: [...formStates.values()].some((s) => s.submitting),
    },
    runtime.platform_origin,
  );
}
export function publishFormState(
  id: string,
  dirty: boolean,
  submitting: boolean,
) {
  formStates.set(id, { dirty, submitting });
  sendFormState();
}
export function removeFormState(id: string) {
  formStates.delete(id);
  sendFormState();
}
