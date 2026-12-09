// In which turn async generators and `Array.fromAsync` do what. Prints the same in Bun. node 24 differs for some rejections, and does not end.
const say = typeof print === "function" ? print : console.log;
const values = {
  plain: () => 1,
  ok: () => Promise.resolve(2),
  no: () => Promise.reject(3),
  thenable: () => ({ then(r) { r(4); } }),
  broken: () => Object.defineProperty(Promise.resolve(5), "constructor", { get() { throw 6; } }),
};
const results = { ...values, broken: () => { throw 5; } };
const bodies = {
  empty: async function* (v, log) {},
  one: async function* (v, log) { log("y" + (yield v())); },
  two: async function* (v, log) { log("y" + (yield v())); log("z" + (yield v())); },
  ret: async function* (v, log) { return v(); },
  fin: async function* (v, log) { try { yield v(); } finally { log("f"); } },
  finAwait: async function* (v, log) { try { yield 1; } finally { log("f"); await v(); log("g"); } },
  cat: async function* (v, log) { try { yield 1; } catch (e) { log("c" + (e.name ?? e)); yield v(); } },
  starArr: async function* (v, log) { try { log("r" + (yield* [v(), v()])); } finally { log("f"); } },
  starGen: async function* (v, log) { try { log("r" + (yield* (async function* () { try { yield v(); yield 7; return 8; } finally { log("i"); } })())); } finally { log("f"); } },
  starSync: async function* (v, log) { try { log("r" + (yield* (function* () { try { yield v(); yield 7; return 8; } finally { log("i"); } })())); } finally { log("f"); } },
  thr: async function* (v, log) { throw 9; },
};
const sources = {
  arr: (v, log) => [1, v()], like: (v, log) => ({ length: 2, 0: 1, 1: v() }), empty: () => [],
  gen: (v, log) => (function* () { try { yield 1; yield v(); } finally { log("f"); } })(),
  agen: (v, log) => (async function* () { try { yield 1; yield v(); } finally { log("f"); } })(),
  custom: (v, log) => ({ [Symbol.asyncIterator]() { let n = 0; return { next() { log("n"); return n++ ? (n > 2 ? { done: true } : v()) : { value: 1, done: false }; }, return() { log("r"); return v(); } }; } }),
};
async function watch(start) {
  let tick = 0;
  const seen = [];
  try { start(t => seen.push(tick + ":" + t)); } catch { return "threw"; }
  for (; tick < 30; tick++) await 0;
  return seen.join(" ");
}
function ask(g, ops, value, log) {
  ops.forEach((op, i) => {
    const v = value();
    if (v instanceof Promise && value !== values.broken) v.catch(() => {});
    g[op](v).then(r => log(i + "=" + r.value + r.done), e => log(i + "!" + (e.name ?? e)));
  });
}
const ops = ["next", "return", "throw"];
(async () => {
  for (const b in bodies) for (const v in values) for (const w in values) {
    let digest = 0;
    for (const x of ops) for (const y of ops) for (const z of ops) {
      for (const c of await watch(log => ask(bodies[b](values[v], log), [x, y, z], values[w], log))) digest = (digest * 31 + c.charCodeAt(0)) | 0;
    }
    say([b, v, w, digest].join(" "));
  }
  for (const s in sources) for (const v in results) for (const m of ["none", ...Object.keys(results)]) {
    const map = log => (m === "none" ? undefined : () => { log("m"); return results[m](); });
    say([s, v, m, await watch(log => Array.fromAsync(sources[s](results[v], log), map(log)).then(r => log("=" + r), e => log("!" + (e.name ?? e))))].join(" "));
  }
})();
if (typeof process === "object") process.on("unhandledRejection", () => {});
