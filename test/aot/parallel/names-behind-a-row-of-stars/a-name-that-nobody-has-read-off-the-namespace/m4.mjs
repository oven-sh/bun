export * from "./m3.mjs";
export const v4 = "v4";
export function f4() {
  return this === undefined ? "f4" : Object.keys(this).length;
}
