// Fields under symbols that a class sets to true and false, and fields beside them that start as numbers, as null or as nothing: whatever is stored in them
// later, also under a key that is only known at run time, by Reflect.set, on a copy or on a frozen object, is read as plain Bun reads it.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { run } from "./harness/run";
import { test } from "./supported";

const program = `
const OPEN = Symbol("open"), ENDED = Symbol.for("test.ended"), LAST = Symbol("last"), COUNT = Symbol("count"), LATE = Symbol(), OTHER = Symbol("other");
class Stream { [OPEN] = true; [ENDED] = false; [LAST] = false; [COUNT] = 5; [LATE]; plain = false; constructor(v) { this[OTHER] = !v; } end() { this[ENDED] = true; return this; } get open() { return this[OPEN] && !this[ENDED]; } set(v) { this[LAST] = v; } flip() { this[COUNT] = !this[COUNT]; this[LATE] = !this[LATE]; return this; } state() { return (this[OPEN] ? 1 : 0) + (this[ENDED] ? 2 : 0) + (this[LAST] ? 4 : 0) + (this[COUNT] ? 8 : 0) + (this[LATE] ? 16 : 0) + (this[OTHER] ? 32 : 0); } }
class Heir extends Stream { [LAST] = true; [OPEN] = null; }
class Unread { [OPEN] = true; stop() { this[OPEN] = false; } }
const said = []; const note = v => said.push(typeof v === "object" && v ? "o" : String(v));
const show = o => Reflect.ownKeys(o).map(k => String(k) + "=" + (Object.is(o[k], -0) ? "-0" : String(o[k]))).join();
const odd = [true, 1, 0, -0, 0.5, "", "x", null, undefined, 10n, NaN, false, [1]];
let sum = 0; const kept = [];
for (let k = 0; k < 4000; k++) {
  const s = k % 3 ? new Stream(k & 1) : new Heir(k & 1), u = new Unread(); sum += s.state(); if (s.open) sum++; if (k % 2) s.end(); sum += s.flip().state(); if (s.open) sum++; u.stop(); sum += u[OPEN] === false ? 1 : 0;
  s.set(odd[k % odd.length]); sum += s.state(); if (k < 40) { note(typeof s[LAST]); note(show(s)); }
  if (k % 5 === 0) { const key = [OPEN, ENDED, LAST, COUNT, OTHER][k % 25 / 5]; s[key] = odd[(k * 7) % odd.length]; sum += s.state(); s[key] = true; sum += s.state(); Reflect.set(u, OPEN, odd[k % odd.length]); sum += u[OPEN] ? 1 : 0; u[OPEN] = true; if (u[OPEN] !== true) note("wrong"); }
  if (k % 400 === 0) { kept.push(s); note(show({ ...s })); note(show(Object.assign(new Stream(0), s))); delete s[ENDED]; note(s.open); s[ENDED] = 0; note(s.state()); Object.freeze(s); try { s[LAST] = 1; note("no"); } catch (e) { note(e.name); } }
}
Object.defineProperty(Stream.prototype, OTHER, { get() { return "above"; }, set(v) { note("set"); }, configurable: true }); const t = new Stream(1); note(t[OTHER]); note(t.state()); delete Stream.prototype[OTHER]; note(new Stream(0).state());
note(sum); console.log(said.join(" "));
`;

test("flags under symbols are read as plain Bun reads them", async () => {
  using folder = tempDir("flags-under-symbols-", { "app.mjs": program });
  const cwd = String(folder);
  const executable = join(cwd, isWindows ? "app.exe" : "app");
  const built = await run([bunExe(), "build", "--compile", "--aot", "app.mjs", "--outfile", executable], cwd, bunEnv);
  expect({ stderr: built.stderr, exitCode: built.exitCode }).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([run([bunExe(), "app.mjs"], cwd), run([executable], cwd)]);
  expect(plain.exitCode).toBe(0);
  expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
});
