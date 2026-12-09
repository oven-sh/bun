// Generators that are short-lived, taken apart, told to return, handed to built-in functions, or delegated to.
const show = (name, f) => {
  let h = 0;
  for (let i = 0; i < 600; i++) {
    let v;
    try { v = f(i); } catch (e) { v = "!" + (e?.name ?? e); }
    for (const c of String(v)) h = (h * 31 + c.charCodeAt(0)) | 0;
  }
  console.log(name, h);
};
const log = [];
const took = () => log.splice(0).join();

function* upTo(n) { for (let k = 0; k < n; k++) yield k; return "end"; }
function* three(i) { yield i; yield i + 0.5; yield "x" + i; }
function* guarded(i) { try { yield i; yield 2; } finally { log.push("f" + i); } }
function* stubborn(i) { try { yield i; } finally { yield "more"; } }
function* fails(i) { yield 1; if (i % 7 === 0) throw new RangeError("r"); yield 2; }
function* wide(a, b, c, d, e) { const f = a + b, g = c + d, h = e + f, k = [g, h]; yield f; yield g; yield h; yield k.length + a + b + c + d + e; }
function* own(box) { yield box.it.next(); }
const kept = [];
const away = g => (kept[0] = g);

show("pattern", i => { const [a, b] = three(i); return a + b; });
show("pattern that is longer", i => { const [a, b = 5, c = 6] = upTo(i < 300 ? 3 : i % 4); return [a, b, c]; });
show("pattern with gaps and rest", i => { const [, a, ...r] = upTo(i % 6); return a + "|" + r; });
show("pattern closes", i => { const [a] = guarded(i); return a + took(); });
show("pattern of what throws", i => { const [a, b] = fails(i); return a + b; });
show("pattern whose default throws", i => { const [a, b, c = (i % 9 ? 1 : null.x)] = guarded(i); return a + b + c + took(); });
show("pattern of this or that", i => { const [a, b] = i < 350 || i & 1 ? three(i) : i & 2 ? [i, 1] : new Set([i, 2]); return a + b; });
show("pattern that assigns", i => { const o = { set x(v) { log.push(v); } }; [o.x, o.x] = away(guarded(i)); return took() + kept[0].next().done; });

function* pairs(i) { try { yield [i, 1]; yield i % 11 ? [2, i] : i % 2 ? "ab" : new Set([3]); yield i % 13 ? [4] : 5; } finally { log.push("p"); } }
show("pairs", i => { let t = ""; try { for (const [a, b] of away(pairs(i))) t += a + "" + b; } finally { log.push(t); } return took(); });
show("pairs left early", i => { for (const [a, b] of away(pairs(i))) if (b === i) return a + took(); return took(); });

show("return", i => { const g = three(i); g.next(); return JSON.stringify([g.return(i), g.next()]); });
show("return before it has begun", i => { const g = guarded(i); return JSON.stringify([g.return(i), g.next()]) + took(); });
show("return with finally", i => { const g = guarded(i); g.next(); return JSON.stringify([g.return(i), g.next()]) + took(); });
show("return that is put off", i => { const g = stubborn(i); g.next(); return JSON.stringify([g.return(i), g.next(), g.next()]); });
show("throw", i => { const g = i & 1 ? three(i) : guarded(i); g.next(); try { g.throw(i); } catch (e) { return e + took() + g.next().done; } });
show("itself", i => { const box = {}; box.it = own(box); try { return box.it.next().value; } finally { log.push(box.it.next().done); } });
show("left early", i => { for (const v of away(three(i))) if (v !== i || i & 1) break; return JSON.stringify(kept[0].next()) + took(); });
show("many registers", i => [...away(wide(i, 1, 2, 3, 4))]);

show("from", i => Array.from(upTo(i % 12)) + "|" + Array.from(three(i), (v, k) => v + k));
show("from what is built in", i => [Array.from(new Set([i, 1])), Array.from(new Map([[i, 2]])), Array.from(new Map([[i, 3]]).values()), Array.from([i].entries()), Array.from("ab".matchAll(/./g)).length]);
show("from what throws", i => Array.from(fails(i)));
show("from with a mapper that throws", i => { try { return Array.from(guarded(i), v => (i % 5 ? v : null.x)); } finally { log.push("after"); } });
show("from one with its own way", i => { const g = upTo(2); if (i % 50 === 49) g[Symbol.iterator] = () => three(i); return Array.from(g) + took(); });
show("into a set", i => new Set(upTo(i % 5)).size + new Map(upTo(2).map(k => [k, i])).get(1));

function* tree(d) { if (d === 0) return 0; yield d; const a = yield* tree(d - 1), b = yield* tree(d - 1); return a + b + 1; }
function* all(of) { const r = yield* of; yield r; }
function* echo() { let v = 0; for (let k = 0; k < 3; k++) v = yield v + 1; return v; }
function* quiet(i) { return i; }
function* either(f, i) { return yield* f(i); }
show("tree", i => { const g = tree(i % 4), out = []; let r; while (!(r = g.next()).done) out.push(r.value); return out + "|" + r.value; });
show("to lists", i => [...away(all(i < 300 ? [1, i] : [[], [1, , 3], [1.5, 2.5], ["a"]][i & 3]))]);
show("to what is built in", i => [...away(all([new Set([i]), new Map([[i, 1]]), "ab", new Map([[1, i]]).values(), [i].keys(), new Uint8Array(2), upTo(2)][i % 7]))]);
show("to a list that changes", i => { const list = [1, 2], out = []; for (const v of away(all(list))) { out.push(v); if (out.length === 1) i & 1 ? list.push(i) : (list.length = 0); } return out; });
show("sent on", i => { const g = all(echo()); return [g.next().value, g.next(i).value, g.next(2).value, g.next(3).value]; });
show("told to return", i => { const g = all(i & 1 ? guarded(i) : [1, 2]); g.next(); return JSON.stringify([g.return(7), g.next()]) + took(); });
show("told to throw", i => { const g = all(i & 1 ? guarded(i) : [1, 2]); g.next(); try { g.throw(5); } catch (e) { return (e.name ?? e) + took(); } });
show("to one that throws", i => [...away(all(fails(i)))]);
show("to one that may not yield", i => JSON.stringify(away(either(i < 200 ? three : i & 1 ? quiet : upTo, i % 3)).next()));
show("after next has changed", i => {
  const proto = Object.getPrototypeOf(Object.getPrototypeOf(upTo(0))), next = proto.next;
  if (i > 500) proto.next = function (v) { log.push("n"); return next.call(this, v); };
  try { const [a] = three(i); return a + Array.from(tree(2)).join() + took(); } finally { proto.next = next; }
});

const kinds = [upTo, three, guarded, wide, function* (i) { yield i; }, function* () { yield* [1, 2]; }, function* (i) { return i; }];
const drawn = (g, n) => { let t = ""; for (let k = 0; k < n; k++) { const r = g.next(k); t += r.value + (r.done ? "." : ","); } return t; };
show("next of many", i => drawn(kinds[i % 7](i), 3) + took());
show("next of many, one of them none", i => drawn(i > 590 ? { next: k => ({ value: k, done: false }) } : kinds[i % 7](i), 2) + took());
show("next of many, an heir", i => drawn(i > 590 ? Object.create(upTo(2)) : kinds[i % 7](i), 2) + took());
show("next of many, its own", i => { const g = kinds[i % 7](i); if (i > 590) g.next = () => ({ value: "own", done: true }); return drawn(g, 2) + took(); });
show("next of many, of the function", i => { if (i === 590) kinds[4].prototype.next = () => ({ value: "f", done: false }); return drawn(kinds[i % 7](i), 2) + took(); });
const ofAll = Object.getPrototypeOf(upTo.prototype), usual = ofAll.next;
show("next of many, of all", i => { if (i === 590) ofAll.next = function (v) { log.push("n"); return usual.call(this, v); }; return drawn(kinds[i % 7](i), 2) + took(); });
ofAll.next = usual;

const closing = (i, how) => ({ [Symbol.iterator]() { return this; }, next() { return { value: i, done: false }; }, return(v) { log.push("closed " + v); return how(v); } });
function* over(it) { yield* it; }
function* overOver(it) { yield* over(it); }
function* afterOne(it) { yield 0; const r = yield* it; log.push("r" + r); yield 9; }
const atOnce = v => ({ value: v, done: true }), notYet = v => ({ value: "again", done: false });
for (const [name, outer] of Object.entries({ over, overOver, afterOne })) {
  show(name + ", left", i => { let n = 0; for (const x of outer(closing(i, atOnce))) if (++n === 2) break; return took(); });
  show(name + ", left after being passed on", i => { let n = 0; for (const x of away(outer(closing(i, atOnce)))) if (++n === 2) break; return took(); });
  show(name + ", told to return", i => { const g = outer(closing(i, i % 3 ? atOnce : notYet)); g.next(); g.next(); return JSON.stringify([g.return(i), g.next()]) + took(); });
  show(name + ", taken apart", i => { const [a, b] = outer(closing(i, atOnce)); return a + b + took(); });
  show(name + ", no object from return", i => { const g = outer(closing(i, () => 1)); g.next(); g.next(); try { return JSON.stringify(g.return(i)); } finally { log.length = 0; } });
  show(name + ", thrown out of", i => { try { for (const x of outer(closing(i, atOnce))) if (x === i) throw new RangeError("r"); } catch (e) { return e.name + took(); } });
  show(name + ", by a helper", i => outer(closing(i, atOnce)).take(2).toArray().join() + took());
  show(name + ", a helper inside", i => { for (const x of outer(guarded(i).map(v => v + 1))) if (x > 0) break; return took(); });
  show(name + ", a list whose iterators can be closed", i => {
    const proto = Object.getPrototypeOf([][Symbol.iterator]());
    if (i === 590) proto.return = function () { log.push("list"); return {}; };
    for (const x of outer([1, 2, 3])) if (x > 0) break;
    if (i === 599) delete proto.return;
    return took();
  });
}
