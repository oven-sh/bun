import * as b from "./cycle-b.mjs";
export const early = b.look("early");
export const value = "a's";
export const call = () => "a called";
export function hoisted() {
  return "a hoisted";
}
export { b };
