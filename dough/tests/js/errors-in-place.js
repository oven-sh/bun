// What fails in a generator that runs in place of the call says where.
const names = e => e.stack.split("\n").filter(l => l.startsWith("    at ")).slice(0, 4).map(l => l.trim().split(" (")[0].replace(/ \/.*/, "")).join();
const ways = {
  spread: c => [...(function* one() { for (const v of c) yield v; })()].join(),
  loop: c => { let s = ""; for (const x of (function* two() { for (const v of c) yield v; })()) s += x; return s; },
  next: c => { const g = (function* three() { for (const v of c) yield v; })(); return "" + g.next().value; },
  from: c => "" + Array.from((function* four() { for (const v of c) yield v; })()).length,
  late: c => [...(function* five() { yield 1; for (const v of c) yield v; })()].join(),
  length: c => [...(function* six() { yield c.length.toFixed(); })()].join(),
  inner: c => [...(function* seven() { yield* (function* eight() { yield c.at(0); })(); })()].join(),
};
for (const [name, f] of Object.entries(ways)) {
  for (let i = 0; i < 3000; i++) f([1]);
  for (const bad of [null, 5, "x y"]) try { console.log(name, f(bad)); } catch (e) { console.log(name, e.message, "|", names(e)); }
}
