function* upTo(n) { for (let i = 0; i < n; i++) yield i; }
function* two(a, b) { const x = yield a; const y = yield b + (x ?? 0); return y; }
function* guarded(n, log) { try { for (let i = 0; i < n; i++) yield i; } finally { log.push("closed"); } }
function* failing(n) { for (let i = 0; ; i++) { if (i === n) throw new RangeError("at " + i); yield i; } }
function* outer(n) { const r = yield* upTo(n); yield r; yield* [7, 8]; yield* "ab"; yield* new Set([9]); }
function* nested(n) { for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) yield i * 10 + j; }
function* mixed(n) { for (let i = 0; i < n; i++) yield i & 1 ? "s" + i : i % 4 ? i / 4 : { i }; }
function* none(x) { return x + 1; }
function* passes(x) { return yield* none(x); }
function* tree(d) { if (d > 0) { yield* tree(d - 1); yield d; yield* tree(d - 1); } }
function* catches() { for (;;) { try { yield 1; } catch (e) { yield "caught " + e; } } }
function* growing(n) { let x = 2147483600; for (let i = 0; i < n; i++) yield (x += 10); }
function* captures(n) { for (let i = 0; i < n; i++) yield () => i; }

function sum(n) { let s = 0; for (const x of upTo(n)) s += x; return s; }
function breaks(n, log) { for (const x of guarded(n, log)) if (x === 3) break; return log.length; }
function returns(n, log) { for (const x of guarded(n, log)) if (x === 2) return x; return -1; }
function throws(n, log) { try { for (const x of guarded(n, log)) if (x === 1) throw x; } catch (e) { return e; } return -1; }
function fails(n) { let s = 0; try { for (const x of failing(n)) s += x; } catch (e) { return s + e.message; } }
function byHand(a) { const g = two(a, 2); return [g.next().value, g.next(a).value, JSON.stringify(g.next("end")), JSON.stringify(g.next())].join(); }
function all(g) { const seen = []; for (const x of g) seen.push(typeof x === "object" ? x.i : x); return seen.join(); }
function escapes(n, kept) { const g = upTo(n); for (const x of g) { kept.push(g); if (x === 1) break; } return g.next().done; }
function shares(n) { const g = upTo(n); let s = ""; for (const x of g) s += x + ":" + g.next().value + " "; return s; }
function reenters() { function* self() { try { yield it.next(); } catch (e) { yield e.name; } } const it = self(); return it.next().value; }
function local(n) { function* own() { for (let i = 0; i < n; i++) yield i * n; } let s = 0; for (const x of own()) s += x; return s; }
function thrownIn() { const g = catches(); return [g.next().value, g.throw("a").value, g.next().value, g.return(5).value, g.next().done].join(); }
function zip(n) { const a = upTo(n), b = growing(n); let s = 0; for (let x = a.next(); !x.done; x = a.next()) s += x.value * b.next().value; return s; }
function inner(n) { let s = 0; for (const x of upTo(n)) for (const y of upTo(x)) s += y; return s; }
function closes(k) { const log = []; function* o() { yield* guarded(5, log); } const g = o(); g.next(); if (k & 1) g.return(1); else try { g.throw(2); } catch (e) { log.push(e); } return log.join(); }

function carried(n) { let p = { x: 0, y: 1 }; for (let i = 0; i < n; i++) p = { x: p.y, y: p.x + p.y }; return p.x + "," + p.y; }
function chained(n) { let p = null; for (let i = 0; i < n; i++) p = { i, p }; let s = 0; for (; p !== null; p = p.p) s += p.i; return s; }
function swapped(n) { let a = { v: 1 }, b = { v: 2 }; for (let i = 0; i < n; i++) { const t = a; a = { v: b.v + 1 }; b = t; } return a.v + "," + b.v + (a === b); }
function kept(n, all) { let p = { v: 0 }; for (let i = 0; i < n; i++) { if (i % 3 === 0) all.push(p); p = { v: p.v + 1 }; } return all.map(o => o.v).join() + (all.at(-1) === p); }
function either(c) { const p = c & 1 ? { x: c, y: 1 } : { x: 2, y: c }; const q = c & 2 ? p : { x: 0, y: 0 }; q.x++; return p.x + p.y + q.x + (p === q ? "same" : ""); }
function lists(c) { const p = c & 1 ? [c, 1] : [2, c]; const [a, b] = p; return a - b + p.length; }
function closures(n) { let f = () => 0; for (let i = 0; i < n; i++) { const g = f; f = i & 1 ? () => g() + 1 : () => g() + 2; } return f(); }

async function later(x) { return x + 1; }
async function waits(n, log) { let s = 0; for (let i = 0; i < n; i++) { s = await later(s); if (i === 2) Promise.resolve().then(() => log.push("other")); log.push(i); } return s; }
async function rejects(k) { try { await (k & 1 ? Promise.reject(k) : k); return "fine"; } catch (e) { return "caught " + e; } finally { await null; } }
async function* ticks(n) { for (let i = 0; i < n; i++) yield i; }
async function counts(n) { let s = 0; for await (const x of ticks(n)) { s += x; if (x === 5) break; } return s; }

const next = Object.getPrototypeOf(upTo).prototype.next;
async function main() {
  for (let k = 0; k < 60; k++) {
    const log = [], held = [];
    if (k === 40) Object.getPrototypeOf(upTo).prototype.next = function (v) { const r = next.call(this, v); return r.done || typeof r.value !== "number" ? r : { value: r.value + 1, done: false }; };
    if (k === 45) Object.getPrototypeOf(upTo).prototype.next = next;
    if (k === 50) upTo.prototype.return = function () { log.push("own return"); return {}; };
    console.log(k, sum(k), breaks(k, log), returns(k, log), throws(k, log), fails(k % 7), byHand(k), escapes(k, held), held.length, shares(k % 6), reenters(), local(k % 5));
    console.log(all(outer(k % 4)), all(nested(k % 5)), all(mixed(k % 9)), all(tree(k % 4)), passes(k).next().value, thrownIn(), zip(k % 9), inner(k % 7), closes(k), [...captures(k % 4)].map(f => f()).join(), log.join());
    console.log(carried(k), chained(k), swapped(k), kept(k % 11, []), either(k), lists(k), closures(k % 9));
    console.log(await waits(k % 6, log), log.join(), await rejects(k), await counts(k % 9));
  }
}
main();
