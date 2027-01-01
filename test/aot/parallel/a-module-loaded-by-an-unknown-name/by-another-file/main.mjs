import { load } from "./loader.cjs";
const name = process.argv.length > 99 ? process.argv[99] : ["node", "os"].join(":");
const shown = os => console.log(typeof os.platform);
shown(load(name));
