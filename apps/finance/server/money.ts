import { assert } from "../../../packages/server/core.ts";
export function cents(value: string) {
  assert(
    /^\d{1,10}(\.\d{1,2})?$/.test(value),
    "金额须为最多两位小数的非负数字",
  );
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}
export function money(value: bigint) {
  return (
    (value < 0n ? "-" : "") +
    (value < 0n ? -value : value) / 100n +
    "." +
    ((value < 0n ? -value : value) % 100n).toString().padStart(2, "0")
  );
}
