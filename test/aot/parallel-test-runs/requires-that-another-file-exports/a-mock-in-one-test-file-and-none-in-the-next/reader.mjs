import { fetch_ } from "./own-require.mjs";
export function read() {
  return fetch_("./shelf.cjs");
}
