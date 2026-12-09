// Every way to leave a generator early, around every kind of inner iterator
const out = [];
const inners = {
  object: log => ({ [Symbol.iterator]() { return this; }, next() { return { value: 1, done: false }; }, return(v) { log.push("r" + v); return { done: true, value: "x" }; }, throw(e) { log.push("t" + e); return { done: true, value: "y" }; } }),
  stubborn: log => { let n = 0; return { [Symbol.iterator]() { return this; }, next() { return { value: 1, done: false }; }, return(v) { log.push("r" + v); return { done: ++n > 1, value: "x" }; } }; },
  bare: log => ({ [Symbol.iterator]() { return this; }, next() { return { value: 1, done: false }; } }),
  gen: log => (function* () { try { for (;;) yield 1; } finally { log.push("f"); } })(),
  genOwn: log => { const g = (function* () { try { for (;;) yield 1; } finally { log.push("f"); } })(); const n = g.next; g.next = function (v) { return n.call(this, v); }; return g; },
  helper: log => (function* () { try { for (;;) yield 1; } finally { log.push("f"); } })().map(x => x),
  array: log => [1, 1, 1],
  set: log => new Set([1, 2, 3]),
  text: log => "abc",
};
const outers = {
  plain: it => (function* () { return yield* it; })(),
  twice: it => (function* () { return yield* (function* () { return yield* it; })(); })(),
  after: it => (function* () { yield 0; yield* it; })(),
  guarded: (it, log) => (function* () { try { yield* it; } finally { log.push("o"); } })(),
  loop: it => (function* () { for (const x of it) yield x; })(),
  sw: it => (function* () { const i = it[Symbol.iterator](); for (;;) { const m = yield i.next().value; switch (m) { case 2: return; case 1: continue; } } })(),
};
const ways = {
  brk: g => { let n = 0; for (const x of g) if (++n === 2) break; },
  ret: g => { g.next(); g.next(); return [g.return(7), g.return(8), g.next()]; },
  thr: g => { g.next(); g.next(); try { return g.throw(9); } catch (e) { return "caught " + (e.message ?? e); } },
  des: g => { const [a, b] = g; return [a, b, g.next()]; },
  take: g => [g.take(2).toArray(), g.next()],
  from: g => { let n = 0; try { Array.from(g, () => { if (++n === 2) throw 1; }); } catch {} return g.next(); },
  fresh: g => [g.return(1), g.next()],
};
for (const o in outers) for (const i in inners) for (const w in ways) { const seen = new Set(); for (let k = 0; k < 300; k++) { const log = []; const r = ways[w](outers[o](inners[i](log), log)); seen.add(JSON.stringify([r, log])); } out.push(o + " " + i + " " + w + " " + [...seen].join(" | ")); }
(async () => {
  for (const i in inners) { const seen = new Set(); for (let k = 0; k < 100; k++) { const log = []; const g = (async function* () { yield* inners[i](log); })(); let n = 0; for await (const x of g) if (++n === 2) break; const h = (async function* () { yield* inners[i](log); })(); await h.next(); seen.add(JSON.stringify([await h.return(3), log])); } out.push("async " + i + " " + [...seen].join(" | ")); }
  console.log(out.join("\n"));
})();
