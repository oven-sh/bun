// What looks as if it ran once lets go of its caches, and may run again all the same.
const many = n => Array.from({ length: n }, (_, i) => `o.p${i} = (o.p${i} | 0) + 1`).join(";");
const compiles = () => { for (let i = 0; i < 200; i++) new Function(`return ${i} + ${Math.random()}`)(); };
const key = Symbol("key");
const factory = new Function("module", "exports", "more", "key", `const o = exports; ${many(40)}; more(); ${many(40)};
  class A { #own = 1; static read(a) { return a.#own; } } o[key] = A.read(new A()) + (o[key] | 0);
  switch (String(o.p0)) { case "2": o.word = "two"; break; case "4": o.word = "four"; break; case "6": o.word = "six"; break; case "8": o.word = "eight"; break; default: o.word = "many"; }
  o.later = () => new Error("x").stack.split("\\n").length > 1; o.made = { a: 1, b: { a: 2 }, c: Math.max(1, 2) }; o.early = new Error("early"); return typeof missing + o.p39;`);
const all = {};
for (let round = 0; round < 6; round++) {
  console.log(factory({}, all, round === 2 ? () => (compiles(), factory({}, all, compiles, key)) : compiles, key), all.word, all[key], all.later(), JSON.stringify(all.made));
  compiles();
  Bun.gc(true);
  console.log(all.early.stack.split("\n")[0]);
}
let again;
new Function("keep", "more", `(function (o) { ${many(30)}; keep(arguments.callee); more(); ${many(30)}; console.log(o.p29); })({});`)(f => (again = f), compiles);
compiles();
again({ p29: 5 });
for (let i = 0; i < 3000; i++) factory({}, all, () => {}, key);
console.log(all.p0, all.word, all[key]);
setTimeout(() => console.log(factory({}, {}, compiles, key), again({})), 2);
