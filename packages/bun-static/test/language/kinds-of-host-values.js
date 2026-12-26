import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
process.argv = ["bun", "tool", "--quiet"];
console.log(parseArgs({ strict: false }).values.quiet, "prototype" in readFileSync);
console.log([new Blob([]), Bun.file("/none"), new File([], "name")].map(x => x instanceof File).join());
function Heir() {}
Heir.prototype = Object.create(File.prototype);
console.log(new Heir() instanceof Object.setPrototypeOf(Heir, File));
