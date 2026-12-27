// The named exports of a module are what it had when it was first imported, by whichever code.
import events from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import util from "node:util";

const mine = () => "mine";
os.hostname = util.styleText = path.extname = events.getMaxListeners = fs.statSync = mine;
os.added = fs.added = mine;
// Nothing has imported this one.
process.getBuiltinModule("node:v8").added = mine;

const file = process.argv[2] + ".mjs";
const members = "os.hostname util.styleText path.extname events.getMaxListeners fs.statSync os.added fs.added v8.added";
const lines = members.split(" ").map((member, n) => {
  const [name, key] = member.split(".");
  return `import * as all${n} from "node:${name}"; found.push(all${n}.${key});`;
});
fs.writeFileSync(file, `export const found = []; ${lines.join("\n")} export { default } from "node:os";`);
const other = await import(file);
other.found.forEach((f, n) => console.log(members.split(" ")[n], typeof f, f === mine));
console.log(other.default.hostname(), other.default.added());
