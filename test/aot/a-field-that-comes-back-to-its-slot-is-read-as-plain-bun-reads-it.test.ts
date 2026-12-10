// A field that is given a value of another type leaves its slot, and comes back with the next value that fits. The object answers as under plain Bun on the
// way out, outside and back, also where it is frozen, sealed or copied, a field of it is deleted, or a getter is laid on it meanwhile.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { run } from "./harness/run";
import { test } from "./supported";

const program = `
class P { x = 0; y = 0; name = "p"; next = null; z; constructor(i) { this.x = i | 0; this.y = -i; } sum() { return this.x + this.y; } init(v) { this.z = v; } }
class Q extends P { w = 1.5; tag = "q"; constructor(i) { super(i); } all() { return [this.x, this.y, this.w, this.z, this.tag].join(); } }
class R { #a = 0; b = 1; c = true; set(v) { this.#a = v; } get a() { return this.#a; } put(k) { this.b = k; } flag(v) { this.c = v; } }
class S { i = 0; j = 0; a; b; n; start(n) { this.a = n; this.b = n + 1; this.n = { n }; } step(k) { this.i = k; this.j = this.i - this.a; return this.j + this.b + this.n.n; } }
let seed = 7; const rnd = n => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
const odd = [-0, 1.5, NaN, "s", null, undefined, true, 2 ** 40, {}, [1], Symbol.iterator, 12n, -1, 0, 5, () => 1];
const show = v => typeof v === "bigint" ? v + "n" : typeof v === "symbol" ? "sym" : typeof v === "function" ? "fn" : Object.is(v, -0) ? "-0" : typeof v === "object" && v ? Array.isArray(v) ? "[]" : "{}" : String(v);
const look = o => Reflect.ownKeys(o).map(k => String(k) + "=" + show(o[k])).join(" ") + " " + (Object.isFrozen(o) ? "F" : "") + (Object.isSealed(o) ? "S" : "") + Object.entries(Object.getOwnPropertyDescriptors(o)).map(([k, d]) => k[0] + (d.writable ? "w" : "") + (d.get ? "g" : "") + (d.enumerable ? "e" : "")).join("");
let out = 0; const mix = t => { for (let i = 0; i < t.length; i++) out = (Math.imul(out, 31) + t.charCodeAt(i)) | 0; };
function run(turns, loud) {
  for (let t = 0; t < turns; t++) {
    const o = rnd(2) ? new P(rnd(5)) : new Q(rnd(5)); const r = new R(), s = new S();
    for (let k = 0, n = rnd(14); k < n; k++) {
      try {
        switch (rnd(22)) {
          case 0: o.x = odd[rnd(odd.length)]; break;
          case 1: o.x = rnd(9); break;
          case 2: o.y = odd[rnd(odd.length)]; break;
          case 3: o.y = rnd(9); break;
          case 4: o.name = odd[rnd(odd.length)]; break;
          case 5: o.name = "n" + rnd(3); break;
          case 6: o.next = rnd(2) ? o : null; break;
          case 7: o.next = rnd(9); break;
          case 8: delete o[["x", "y", "name"][rnd(3)]]; break;
          case 9: o.extra = rnd(5); break;
          case 10: Object.defineProperty(o, "x", { get() { return 41; }, configurable: true, enumerable: true }); break;
          case 11: Object.defineProperty(o, "y", { value: rnd(5), writable: !!rnd(2), configurable: true, enumerable: !!rnd(2) }); break;
          case 12: if (!rnd(4)) Object.freeze(o); break;
          case 13: if (!rnd(4)) Object.seal(o); break;
          case 14: o.init(odd[rnd(odd.length)]); break;
          case 15: mix(show(o.sum())); break;
          case 16: r.set(odd[rnd(odd.length)]); mix(show(r.a)); break;
          case 17: r.put(odd[rnd(odd.length)]); r.flag(odd[rnd(odd.length)]); mix(look(r)); r.put(3); r.flag(false); mix(look(r)); break;
          case 18: mix(look({ ...o })); break;
          case 19: mix(look(Object.assign(new P(1), o))); break;
          case 20: if (o.all) mix(o.all()); break;
          case 21: s.start(rnd(4)); mix(show(s.step(rnd(3) ? rnd(9) : odd[rnd(odd.length)]))); mix(show(s.step(rnd(9)))); mix(look(s)); break;
        }
      } catch (e) { mix(e.constructor.name + (loud ? "" : "")); }
      mix(look(o));
    }
    if (loud && t % 500 == 0) console.log(t, out, look(o));
  }
}
run(3000, true);
function toggle(o, n) { let s = 0; for (let i = 0; i < n; i++) { o.x = -0; s += 1 / o.x; o.x = i; s += o.x; o.y = "a"; s += o.y.length; o.y = i; s += o.y; } return s; }
const many = Array.from({ length: 50 }, (_, i) => new P(i)); let total = 0;
for (let k = 0; k < 400; k++) for (const o of many) { const q = toggle(o, 3); if (q !== -Infinity) total++; total += o.sum() | 0; }
class Counts { i = 0; j = 0; k = 0; s = "t"; sum() { let r = 0; for (let t = 0; t < 4; t++) { this.i = (this.i + 1) & 1023; r = (r + this.i + this.j + this.k + this.s.length) | 0; } return r; } }
function leave(o, n, v) { if (n === 0) o.i = v; else if (n === 1) o.j = v; else o.k = v; }
for (let t = 0; t < 6000; t++) {
  const o = t % 3 ? new Counts() : Object.assign(new Counts(), { i: -0, j: -0, before: 1 });
  for (let k = 0, n = 2 + rnd(6); k < n; k++) {
    try {
      const name = "ijk"[rnd(3)];
      switch (rnd(12)) {
        case 0: case 1: case 2: case 3: leave(o, rnd(3), odd[rnd(4)]); break;
        case 4: case 5: leave(o, rnd(3), rnd(9)); break;
        case 6: o["more" + rnd(3)] = rnd(5); break;
        case 7: o[Symbol.iterator] = rnd(5); break;
        case 8: delete o["more" + rnd(3)]; break;
        case 9: if (!rnd(3)) Object.defineProperty(o, name, { get() { return 7; }, configurable: true, enumerable: true }); else if (rnd(2)) Object.defineProperty(o, name, { value: rnd(4), writable: false, configurable: true, enumerable: true }); break;
        case 10: if (!rnd(4)) Object.freeze(o); else if (!rnd(3)) delete o[name]; break;
        case 11: mix(show(o.sum())); break;
      }
    } catch (e) { mix(e.constructor.name); }
  }
  for (const n of t & 1 ? [0, 1, 2] : [2, 0, 1]) { try { leave(o, n, rnd(9)); } catch (e) { mix(e.constructor.name); } mix(look(o)); }
  try { mix(show(o.sum())); mix(show(o.sum())); leave(o, rnd(3), -0); mix(look(o)); mix(look({ ...o })); } catch (e) { mix(e.constructor.name); }
  if (t % 1000 === 0) console.log(t, out, look(o));
}
console.log(total, many.map(look).join("|").length, out);
`;

test("a field that comes back to its slot is read as plain Bun reads it", async () => {
  using folder = tempDir("a-field-that-comes-back-to-its-slot-is-read-as-plain-bun-rea", { "app.mjs": program });
  const cwd = String(folder);
  const executable = join(cwd, isWindows ? "app.exe" : "app");
  const built = await run([bunExe(), "build", "--compile", "--aot", "app.mjs", "--outfile", executable], cwd, bunEnv);
  expect({ stderr: built.stderr, exitCode: built.exitCode }).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([run([bunExe(), "app.mjs"], cwd), run([executable], cwd)]);
  expect(plain.exitCode).toBe(0);
  expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
});
