// Plaits take the variables of modules and what these import for constants, until they change.
const fs = require("fs"), os = require("os"), path = require("path"), { mock } = require("bun:test");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plaited-"));
const files = {
  "a.mjs": `export const settings = { n: 1 }, three = Number("3"); export let turns = 0, late; export function f() { return 2; } export class K { static v = 4; }
    export function swap(g) { f = g; } export function turn() { turns++; } export function arrive(v) { late = v; } export { f as same };
    const hidden = { n: 5 }; let seldom = () => 6; export const change = g => { seldom = g; };
    export const own = () => settings.n + three + f() + K.v, make = k => () => k + hidden.n + seldom() + settings.n + f();`,
  "b.cjs": `exports.n = 7; exports.g = () => 8;`,
  "c.mjs": `import { early } from "./main.mjs"; export let first; try { early(); } catch { first = 9; } export const after = () => early();`,
  "main.mjs": `import { settings, three, turns, late, f, same, K, swap, turn, arrive, change, own, make } from "./a.mjs"; import * as all from "./a.mjs";
    import b, { n, g } from "./b.cjs"; import { first, after } from "./c.mjs"; import { sep, join } from "path";
    export function early() { return ten; } const ten = 10, made = [make(1), make(2)];
    const one = i => settings.n + three + turns + (late?.n ?? 0) + f() + same() + K.v + own() + made[i & 1]() + all.f() + b.n + n + g() + first + after() + sep.length + join.length;
    export function round() { let s = 0; for (let i = 0; i < 3000; i++) s = (s * 3 + one(i)) % 1000003; return s; }
    export { swap, turn, arrive, change };`,
};
for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
(async () => {
  const m = await import(path.join(dir, "main.mjs"));
  const steps = [() => {}, () => m.swap(() => 20), () => m.turn(), () => m.arrive({ n: 30 }), () => m.arrive({ n: 31 }), () => m.change(() => 40), () => m.swap(() => 21),
    () => mock.module(path.join(dir, "a.mjs"), () => ({ settings: { n: 50 }, three: 51, K: class { static v = 52; } })), () => mock.module(path.join(dir, "b.cjs"), () => ({ n: 60, g: () => 61, default: { n: 62 } }))];
  for (const step of steps) step(), console.log(m.round());
  fs.rmSync(dir, { recursive: true });
})();
