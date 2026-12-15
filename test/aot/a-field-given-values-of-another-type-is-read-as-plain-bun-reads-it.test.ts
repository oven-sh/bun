// A field that a class sets to false holds what is stored in it through an object of unknown class, and a field whose name a typed class of the program has
// too holds objects of other kinds: both are read as plain Bun reads them.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { run } from "./harness/run";
import { test } from "./supported";

const program = `
class Link { items: number[] = []; next: Link | null = null; count: number = 0; }
class Queue { head: Link | null = null; tail: Link | null = null; put(x: number) { const l = new Link(); l.items.push(x); l.count = x; if (this.tail) this.tail.next = l; else this.head = l; this.tail = l; } total() { let s = 0; for (let l = this.head; l; l = l.next) s += l.count; return s; } }
class List { head: any; tail: any; constructor() { this.head = null; this.tail = null; } insert(item: any) { if (this.tail !== null) { this.tail.next = item; item.prev = this.tail; } else this.head = item; this.tail = item; return this; } shift() { const h = this.head; if (h) { this.head = h.next; if (this.head === null) this.tail = null; } return h; } each(f: any) { for (let c = this.head; c !== null && c !== undefined; c = c.next) f.call(this, c.data); } }
function Inflate(this: any) { this.mode = 0; this.last = false; this.done = false; this.flags = 0; this.open = true; this.head = null; this.extra = undefined; }
const said: string[] = []; const note = (v: any) => said.push(String(v));
const given: any = JSON.parse('{"one":1,"s":"text","o":{"k":[1,2]},"z":null,"f":0.5,"t":true}');
function step(strm: any, hold: number) { const state = strm.state; state.mode = hold & 3; state.last = hold & 1; state.total = (state.total || 0) + state.mode + (state.last ? 1 : 0); return state.last; }
function end(strm: any, value: any) { strm.state.done = value; return strm.state.done; }
function kinds(o: any) { return Object.keys(o).map(k => k + ":" + typeof o[k] + ":" + JSON.stringify(o[k])).join(); }
let sum = 0;
for (let k = 0; k < 3000; k++) {
  const strm: any = { state: new (Inflate as any)() }; if (strm.state.last === false && strm.state.open === true) sum++;
  for (let n = 0; n < 5; n++) sum += step(strm, k + n);
  if (k % 600 === 0) { note(strm.state.last); for (const v of [true, 1, 0, -0, 0.5, "x", null, undefined, given.o, 10n, NaN, false]) { const got = end(strm, v); note(typeof got + (Object.is(got, v) ? "=" : "!")); if (strm.state.done) note("set"); } note(kinds({ ...strm.state, done: 0 })); }
}
note(sum);
const q = new Queue(); for (let k = 0; k < 50; k++) q.put(k); note(q.total());
for (let k = 0; k < 2000; k++) {
  const l = new List(); for (const v of [given.one, given.s, given.o, given.z, given.f, given.t, k]) l.insert({ prev: null, next: null, data: v });
  if (k % 500 === 0) { l.each(function (this: any, d: any) { note(typeof d + (this === l)); }); l.insert(given); l.head = q.head; note(l.head.count); l.head = given.s; note(l.head.length); l.head = 5; note(l.head + 1); l.head = undefined; note(l.shift()); l.head = { data: 1, next: null }; note(l.shift().data); note(l.tail); Object.freeze(l); try { l.head = 1; } catch (e: any) { note(e.name); } note(Object.keys(l)); }
  else { let c = 0; while (l.shift()) c++; sum += c; }
}
note(sum); console.log(said.join(" "));
`;

test("a field given values of another type is read as plain Bun reads it", async () => {
  using folder = tempDir("a-field-given-values-of-another-type-", { "app.ts": program });
  const cwd = String(folder);
  const executable = join(cwd, isWindows ? "app.exe" : "app");
  const built = await run([bunExe(), "build", "--compile", "--aot", "app.ts", "--outfile", executable], cwd, bunEnv);
  expect({ stderr: built.stderr, exitCode: built.exitCode }).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([run([bunExe(), "app.ts"], cwd), run([executable], cwd)]);
  expect(plain.exitCode).toBe(0);
  expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
});
