export * from "./m6.mjs";
export const v7 = "v7";
export function f7() {
  return this === undefined ? "f7" : Object.keys(this).length;
}
