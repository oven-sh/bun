// node golden.mjs cases/<file>: runs the case's 8 thread functions one after another under node and writes golden/<name>.json.
import fs from "node:fs";
import path from "node:path";

const file = path.resolve(process.argv[2]);
const golden = path.join(import.meta.dirname, "golden", path.parse(file).name + ".json");
if (!fs.existsSync(golden)) fs.writeFileSync(golden, "[[]]");
Object.assign(process.env, { GOLDEN: "1", THREADS: "8", SERIAL: "1" });
let last = Promise.resolve();
globalThis.Thread = class {
  static current = { id: 0 };
  constructor(fn, ...args) { this.result = last = last.then(() => fn(...args)); }
  asyncJoin() { return this.result; }
};
console.log = line => (line.startsWith("[") ? fs.writeFileSync(golden, line + "\n") : console.error(line));
await import(file);
