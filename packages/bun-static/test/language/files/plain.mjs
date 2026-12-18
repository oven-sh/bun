export const file = import.meta.file;
export const url = import.meta.url;

import { createRequire } from "node:module";
const load = createRequire(import.meta.url);
export const loaded = [load("./marked.cjs").default, import.meta.require("./umd.cjs").marked, load("path").sep];
// The build postpones this, and so cannot make the class.
const key = "key" + process.argv.length;
export class Keyed {
  [key] = String.raw`é\n`;
}
