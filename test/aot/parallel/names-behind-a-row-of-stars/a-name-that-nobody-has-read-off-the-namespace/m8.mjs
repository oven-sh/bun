export * from "./m7.mjs";
export const v8 = "v8";
export function f8() {
  return this === undefined ? "f8" : Object.keys(this).length;
}
