// Prints the same in node 24. Bun runs some of the jobs in another order.
"use strict";
const say = typeof print === "function" ? print : console.log;
let seed = 3;
const random = n => (seed = (seed * 48271) % 2147483647) % n;
const pick = list => list[random(list.length)];
let digest = 0, next = 0;
function note(text) {
  for (let i = 0; i < text.length; i++) digest = (digest * 31 + text.charCodeAt(i)) | 0;
}
function show(v) {
  if (Array.isArray(v)) return "[" + v.map(show).join() + "]";
  if (v instanceof AggregateError) return "all" + show(v.errors);
  if (v instanceof SuppressedError) return show(v.error) + "<" + show(v.suppressed);
  if (v instanceof Error || typeof v === "function") return v.name;
  return typeof v === "object" && v !== null ? "{" + Object.keys(v).map(k => k + show(v[k])).join() + "}" : String(v);
}
class Sub extends Promise {}
let pool, later;
const some = () => Array.from({ length: random(4) }, thing);
function handler() {
  const id = next++, kind = random(8);
  if (kind === 0) return undefined;
  return v => {
    note(id + show(v));
    if (kind === 1) throw id;
    if (kind === 2 && later.length) later.pop()();
    return kind < 5 ? thing() : id;
  };
}
function thing() {
  const id = next++;
  switch (random(9)) {
    case 0: return id;
    case 1: return { then(ok, no) { note("t" + id); pick([ok, no, ok])(random(3) ? id : pick(pool)); if (random(4) === 0) throw id; } };
    case 2: return { get then() { note("g" + id); if (random(3) === 0) throw id; return undefined; } };
    case 3: return [id];
    case 4: return { value: id, done: false };
    default: return pick(pool);
  }
}
async function task(depth) {
  const id = next++;
  for (let i = random(3); i > 0; i--) {
    try { note(id + show(await thing())); } catch (e) { note(id + "!" + show(e)); }
  }
  if (random(4) === 0) throw id;
  return depth && random(2) ? task(depth - 1) : thing();
}
async function* stream() {
  const id = next++;
  try {
    for (let i = random(4); i > 0; i--) {
      if (random(4) === 0) note(id + show(yield* pick([stream(), some()])));
      else note(id + show(yield thing()));
    }
    if (random(4) === 0) throw id;
    return thing();
  } finally {
    note("f" + id);
    if (random(4) === 0) await thing();
  }
}
const makers = [
  () => Promise.resolve(thing()), () => Promise.reject(next++), () => Sub.resolve(thing()),
  () => new Promise((ok, no) => later.push(() => pick([ok, no])(thing()))), () => new Promise(ok => ok(thing())),
  () => pick(pool).then(handler(), handler()), () => pick(pool).then(handler()), () => pick(pool).catch(handler()), () => pick(pool).finally(handler()),
  () => pick([Promise, Sub])[pick(["all", "allSettled", "any", "race"])](some()), () => task(2),
  async () => { for await (const v of pick([stream(), some()])) { note(show(v)); if (random(4) === 0) break; } },
  () => { const s = new AsyncDisposableStack(); for (let i = random(4); i > 0; i--) random(3) ? s.defer(handler() ?? task) : s.use(null); return s.disposeAsync(); },
];
async function round() {
  pool = [Promise.resolve(0)];
  later = [];
  for (let i = random(30); i > 0; i--) {
    const p = pick(makers)(), id = next++;
    p.then(v => note(id + show(v)), e => note(id + "!" + show(e)));
    pool.push(p);
    if (random(6) === 0) await 0;
  }
  while (later.length) { later.pop()(); await 0; }
  for (let i = 0; i < 150; i++) await 0;
}
(async () => {
  for (let i = 0; i < 3000; i++) {
    await round();
    if (i % 100 === 99) say(i + " " + digest);
  }
})();
if (typeof process === "object") process.on("unhandledRejection", () => {});
