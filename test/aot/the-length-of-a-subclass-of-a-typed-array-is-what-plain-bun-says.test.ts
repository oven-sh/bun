// The length of an object of a class that extends a typed array, or of one whose prototype was set, is what plain Bun says: also where the array shrinks or is
// moved, a getter or a value named length is laid on it or above it and taken away again, its prototype changes, or a proxy stands above it.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { run } from "./harness/run";
import { test } from "./supported";

const program = `
class Bytes extends Uint8Array { first() { return this[0]; } }
class Longer extends Bytes { get size() { return this.length; } }
class Doubles extends Float64Array {}
function Old(n) { const made = new Uint8Array(n); Object.setPrototypeOf(made, Old.prototype); return made; }
Old.prototype = Object.create(Uint8Array.prototype); Object.setPrototypeOf(Old, Uint8Array);
const said = []; const note = v => said.push(String(v));
function lengthOf(o) { return o.length; }
function sum(list) { let s = 0; for (let k = 0; k < list.length; k++) s += lengthOf(list[k]); return s; }
function isEmpty(o) { return o.length === 0; }
const mixed = [new Bytes(3), new Longer(4), new Doubles(5), Old(6), Buffer.from("seven77"), new Uint8Array(8), [1], "ab", new String("abc"), { length: 9 }, new Bytes(0), Old(0)];
for (let k = 0; k < 3000; k++) { const got = sum(mixed); if (k % 500 === 0) note(got); }
note(mixed.map(isEmpty)); note(mixed[1].size);
const shrinking = new ArrayBuffer(8, { maxByteLength: 16 }); const view = new Bytes(shrinking); note(lengthOf(view)); shrinking.resize(16); note(lengthOf(view)); shrinking.resize(2); note(lengthOf(view));
const given = new Bytes(10); note(lengthOf(given)); const moved = given.buffer.transfer(); note(lengthOf(given)); note(moved.byteLength);
const named = new Bytes(2); Object.defineProperty(named, "length", { value: 77 }); note(lengthOf(named)); note(lengthOf(new Bytes(2)));
const other = new Longer(3); Object.setPrototypeOf(other, null); note(lengthOf(other)); Object.setPrototypeOf(other, Bytes.prototype); note(lengthOf(other));
for (let k = 0; k < 200; k++) sum(mixed);
Object.defineProperty(Longer.prototype, "length", { get() { return 1000; }, configurable: true }); note(sum(mixed)); note(lengthOf(new Bytes(5)) + lengthOf(new Longer(5))); note(isEmpty(new Longer(0)));
delete Longer.prototype.length; note(sum(mixed)); note(lengthOf(new Longer(5)));
for (let k = 0; k < 200; k++) sum(mixed);
try { Old.prototype.length = 5; } catch (e) { note(e.name); } try { Object.defineProperty(Old.prototype, "length", { value: 50, configurable: true }); } catch (e) { note(e.name); } note(sum(mixed)); delete Old.prototype.length; note(sum(mixed));
for (let k = 0; k < 200; k++) sum(mixed);
Object.setPrototypeOf(Bytes.prototype, Float64Array.prototype); note(sum(mixed)); Object.setPrototypeOf(Bytes.prototype, { length: 3 }); note(sum(mixed)); Object.setPrototypeOf(Bytes.prototype, Uint8Array.prototype); note(sum(mixed));
for (let k = 0; k < 200; k++) sum(mixed);
const proxied = new Proxy(new Bytes(4), { get(t, k) { return k === "length" ? 11 : t[k]; } }); note(lengthOf(proxied));
Object.setPrototypeOf(Doubles.prototype, new Proxy(Float64Array.prototype, { get(t, k, r) { return k === "length" ? 12 : Reflect.get(t, k, r); } })); note(lengthOf(mixed[2])); note(sum(mixed));
for (let k = 0; k < 200; k++) sum(mixed);
console.log(said.join(" "));
`;

test("the length of a subclass of a typed array is what plain Bun says", async () => {
  using folder = tempDir("the-length-of-a-subclass-of-a-typed-array-is-what-plain-bun-", { "app.mjs": program });
  const cwd = String(folder);
  const executable = join(cwd, isWindows ? "app.exe" : "app");
  const built = await run([bunExe(), "build", "--compile", "--aot", "app.mjs", "--outfile", executable], cwd, bunEnv);
  expect({ stderr: built.stderr, exitCode: built.exitCode }).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([run([bunExe(), "app.mjs"], cwd), run([executable], cwd)]);
  expect(plain.exitCode).toBe(0);
  expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
});
