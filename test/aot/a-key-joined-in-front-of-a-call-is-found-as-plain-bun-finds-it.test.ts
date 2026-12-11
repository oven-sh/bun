// A text that is joined and handed to a method that reads it as a key is looked up among the keys already made. It finds what plain Bun finds whatever it is
// joined of: names, indices, __proto__, long and wide texts, numbers that are no integers, objects that are asked for their text, and what can't be a text.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { run } from "./harness/run";
import { test } from "./supported";

const program = `
const PREFIX = JSON.parse('"p"'); let prefix = false; if (PREFIX === "q") prefix = "~";
class Table {
  constructor() { this.rows = Object.create(null); this.plain = {}; this.list = []; this.order = new Map(); }
  put(name, value) { const key = prefix ? prefix + name : name; this.rows[key] = value; this.plain[key] = value; return this; }
  get(name) { const key = prefix ? prefix + name : name; if (!this.rows[key]) return "none"; return this.rows[key] + "/" + this.plain[key]; }
  has(name) { return (name in this.plain) + "," + Object.hasOwn(this.plain, name) + "," + (name in this.list); }
  at(name) { const found = this.list[name]; return found === undefined ? "-" : String(found).length; }
  set(name, value) { this.list[name] = value; return this.list.length; }
  drop(name) { return delete this.rows[name] && delete this.plain[name]; }
  remember(name, value) { const key = prefix ? prefix + name : name; this.order.set(key, value); return this.order.get(key); }
}
function Emitter() { this.heard = new Hearers(); }
function Hearers() {}
Hearers.prototype = Object.create(null);
Emitter.prototype.on = function on(name, hearer) { return add(this, name, hearer); };
Emitter.prototype.emit = function emit(name, value) { const key = prefix ? prefix + name : name; if (!this.heard[key]) return false; for (const hearer of this.heard[key]) hearer(value); return true; };
function add(emitter, name, hearer) { const key = prefix ? prefix + name : name; (emitter.heard[key] ??= []).push(hearer); return emitter; }
const parts = ["", "a", "ab", "x", "1", "0", "-", "00", "4294967294", "4294967295", "__pro", "constru", "leng", "to__", "ctor", "th", "é", "\\u{1F600}", "long enough to be no short key at all ", "Ā", " ", "."];
const others = [0, 1, 2, 7, 9, 10, 255, 1023, 1024, -1, 2 ** 31, 1.5, NaN, true, null, undefined, 5n, "", "a", "to__", "ctor", "th", "b".repeat(40), [], [1], { toString() { return "t"; } }, { valueOf() { return 3; } }];
const said = []; const note = value => said.push(typeof value === "symbol" ? "symbol" : String(value));
for (let round = 0; round < 3; round++) {
  const table = new Table(); const emitter = new Emitter(); let heard = 0;
  for (const part of parts) for (const other of others) {
    try {
      table.put(part + other, round + part.length); note(table.get(part + other)); note(table.has(part + other)); note(table.at(part + other));
      note(table.get(other + part)); note(table.get(\`\${part}\${other}\${part}\`)); note(table.remember(part + other, part)); emitter.on(part + other, value => { heard += value; }); note(emitter.emit(part + other, 1)); note(emitter.emit(other + part, 1));
    } catch (error) { note(error.constructor.name + error.message); }
  }
  for (const part of ["0", "1", "x", ""]) for (let k = 0; k < 12; k++) { note(table.set(part + k, part + k)); note(table.at(part + k)); }
  for (const bad of [Symbol("s"), Object.create(null), { toString() { throw new Error("no text"); } }, { toString() { return {}; }, valueOf() { return {}; } }]) {
    try { note(table.get("a" + bad)); } catch (error) { note(error.constructor.name); }
    try { note(emitter.emit("a" + bad, 2)); } catch (error) { note(error.constructor.name); }
  }
  note(heard); note(Object.keys(table.rows).length); note(Object.keys(table.plain).join().length); note(Object.getPrototypeOf(table.plain) === Object.prototype); note(Object.keys(emitter.heard).length);
  for (let k = 0; k < 300; k++) { note(emitter.emit("a" + (k & 7), k)); if (k % 50 === 0) table.drop("a" + (k & 7)); note(table.get("a" + (k & 7))); }
  note(heard);
}
let total = 0, hash = 0; const emitter = new Emitter(); for (let k = 0; k < 4; k++) emitter.on("x" + k, v => { total += v; });
for (let k = 0; k < 20000; k++) emitter.emit("x" + (k & 7), k & 3);
for (const one of said) for (let k = 0; k < one.length; k++) hash = (Math.imul(hash, 31) + one.charCodeAt(k)) | 0;
console.log(said.length, hash, total, said.slice(0, 60).join("|"));
`;

test("a key that is joined in front of a call is found as plain Bun finds it", async () => {
  using folder = tempDir("a-key-joined-in-front-of-a-call-is-found-as-plain-bun-finds-", { "app.mjs": program });
  const cwd = String(folder);
  const executable = join(cwd, isWindows ? "app.exe" : "app");
  const built = await run([bunExe(), "build", "--compile", "--aot", "app.mjs", "--outfile", executable], cwd, bunEnv);
  expect({ stderr: built.stderr, exitCode: built.exitCode }).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([run([bunExe(), "app.mjs"], cwd), run([executable], cwd)]);
  expect(plain.exitCode).toBe(0);
  expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
});
