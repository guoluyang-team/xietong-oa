import { randomUUID } from "node:crypto";
import { z } from "zod";
export const id = () => randomUUID();
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function assert(
  condition: unknown,
  message: string,
  status = 400,
): asserts condition {
  if (!condition) throw new HttpError(status, message);
}
export const textField = (max: number) => z.string().trim().min(1).max(max);
export const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式应为 YYYY-MM-DD")
  .refine(
    (v) =>
      v >= "1000-01-01" &&
      !Number.isNaN(Date.parse(v)) &&
      new Date(v).toISOString().slice(0, 10) === v,
    "日期无效",
  );
export const localDay = () =>
  new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
