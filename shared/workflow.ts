export type ModalSpec = { kind: string; [key: string]: any };
export function updateModalStack(
  stack: ModalSpec[],
  spec: ModalSpec | null,
  push = false,
) {
  if (!spec) return stack.slice(0, -1);
  return push ? [...stack, spec] : [...stack.slice(0, -1), spec];
}
export function canTransitionTask(from: string, to: string) {
  if (from === to) return true;
  const transitions: Record<string, string[]> = {
    todo: ["doing", "cancelled"],
    doing: ["todo", "review", "cancelled"],
    review: ["doing", "done", "cancelled"],
    done: ["todo"],
    cancelled: ["todo"],
  };
  return transitions[from]?.includes(to) || false;
}
