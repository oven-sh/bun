import { load } from "./loader.mjs";
export function never(which) {
  return import(which);
}
const name = process.argv.length > 99 ? process.argv[99] : ["node", "os"].join(":");
const shown = os => console.log(typeof os.platform);
shown(load(name));
