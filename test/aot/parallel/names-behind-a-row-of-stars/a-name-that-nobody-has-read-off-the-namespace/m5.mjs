export * from "./m4.mjs";
export const v5 = "v5";
export function f5() {
  return this === undefined ? "f5" : Object.keys(this).length;
}
