// What modules see of one another before they have ended, and what Bun makes of functions in blocks and behind operators.
const fs = require("fs"), os = require("os"), path = require("path");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "waiting-"));
const ways = {
  plain: "n => import(n)",
  then: "n => Promise.resolve().then(() => import(n))",
  async: "async n => { await 0; return await import(n); }",
  all: "n => Promise.all([Promise.all([import(n)]), 1])",
  settled: "n => Promise.allSettled([import(n)])",
  finally: "n => import(n).finally(() => {})",
  second: "n => { const p = import(n); p.then(() => {}); return p.then(x => x); }",
  each: "async n => { for await (const x of [import(n)]); }",
  timer: "n => new Promise(done => setTimeout(() => done(import(n)), 1))",
  never: "n => { import(n); return new Promise(done => setTimeout(done, 30)); }",
};
const files = {
  "early.mjs": `import d, { seen as below, K as C } from "./late.mjs"; import * as ns from "./late.mjs";
    for (const f of [() => below, () => below.x, () => d, () => new C(), () => ns.seen, () => ns.default, () => ns.other, () => Object.keys(ns)])
      try { f(); } catch (e) { console.log(e.message); }`,
  "late.mjs": `import "./early.mjs"; export let seen = 1; export default class {}; export class K {} export { seen as other };`,
  "open.mjs": `export const a = 1;`,
  "blocks.cjs": `const t = f => console.log(f());
    t(function () { const a = typeof h; { function h() {} } return a + typeof h; });
    t(function () { var h = 1; if (h) { function h() {} } return typeof h; });
    t(function () { switch (1) { case 1: function h() {} } return typeof h; });
    t(function () { { const a = typeof h; function h() {} return a; } });
    t(function () { { function h() {} eval(""); } return typeof h; });
    t(new Function("{ function h() {} } return typeof h;"));
    const a = true && function () {}, b = 0 || (() => {}), c = null ?? class {}, d = 1 ? function () {} : 0, e = (0, function () {}), f = [] && function () {};
    console.log([a, b, c, d, e, f].map(it => it.name).join());`,
};
for (const [name, way] of Object.entries(ways)) {
  files[`f-${name}.mjs`] = `export const f = ${way};`;
  files[`a-${name}.mjs`] = `import { f } from "./f-${name}.mjs"; export let state = "early"; await f("./b-${name}.mjs"); state = "late";`;
  files[`b-${name}.mjs`] = `import { state } from "./a-${name}.mjs"; console.log("${name}", state);`;
}
for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
(async () => {
  for (const name of Object.keys(ways)) await import(path.join(dir, `a-${name}.mjs`)), await import(path.join(dir, `b-${name}.mjs`));
  await import(path.join(dir, "late.mjs"));
  const open = require(path.join(dir, "open.mjs"));
  console.log(Object.isExtensible(open), Reflect.set(open, "b", 1), Reflect.preventExtensions(open), Object.isExtensible(open));
  require(path.join(dir, "blocks.cjs"));
  fs.rmSync(dir, { recursive: true });
})();
