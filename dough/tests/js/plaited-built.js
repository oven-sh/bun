// What is guessed of operands that no sample shows, methods that are called last in a branch, and what is learned from one plait for the next.
function run(name, all) {
  let h = 0;
  for (let i = 0; i < 500; i++) for (const f of all) { let v; try { v = f(i); } catch (e) { v = e.name; } for (const c of String(v)) h = (h * 31 + c.charCodeAt(0)) | 0; }
  console.log(name, h);
}
const things = Array.from({ length: 8 }, (_, k) => ({ k })), boxes = things.map(it => ({ it, other: null, flag: it.k % 2 === 0, list: things }));
const odd = [null, undefined, 0, 1, "", "1", "[object Object]", true, false, NaN, 1n, Symbol.iterator, { valueOf: () => 1 }, [], [1], -0, 0.5];
const late = (i, usual) => (i > 400 ? odd[i % odd.length] : usual);
const count = (box, test) => { let n = 0; for (let k = 0; k < box.list.length; k++) if (test(box.list[k], box.it)) n++; return n; };
function unlike(box) { let n = 0; for (let k = 0; k < box.list.length; k++) if (box.list[k] != box.it) n++; return n; }
function alike(box) { let n = 0; for (let k = 0; k < box.list.length; k++) if (box.list[k] == box.it) n++; return n; }
function same(box) { let n = 0; for (let k = 0; k < box.list.length; k++) if (box.list[k] === box.it) n++; return n; }
function other(box) { let n = 0; for (let k = 0; k < box.list.length; k++) if (box.list[k] !== box.it) n++; return n; }
function isSet(box) { let n = 0; for (let k = 0; k < box.list.length; k++) if (box.list[k].flag == true) n++; return n; }
function isClear(box) { let n = 0; for (let k = 0; k < box.list.length; k++) if (false == box.list[k].flag) n++; return n; }
function isAsSet(box) { let n = 0; for (let k = 1; k < box.list.length; k++) if (box.list[k].flag != box.list[k - 1].k > 3) n++; return n; }
const withNothing = [things[0], null, things[1], undefined];

run("equality", [
  ...[unlike, alike, same, other].flatMap(f => [
    i => f(boxes[i & 7]),
    i => f({ it: i & 1 ? null : things[1], list: withNothing }),
    i => f({ it: late(i, things[2]), list: i > 450 ? odd : things }),
  ]),
  ...[isSet, isClear, isAsSet].flatMap(f => [i => f({ list: boxes }), i => f({ list: i > 400 ? odd.map((flag, k) => ({ flag, k })) : boxes })]),
  i => count({ it: late(i, "b"), list: ["a", "b", "c" + i] }, (x, y) => x == y),
  i => count({ it: late(i, 1.5), list: [0.5, 1.5, i] }, (x, y) => x != y),
  i => count({ it: late(i, things[0]), list: withNothing }, (x, y) => x == y) + count({ it: null, list: withNothing }, (x, y) => x === y),
]);

class Stay { constructor() { this.n = 0; this.on = true; } act() { this.n++; } get() { return this.n; } }
class Edit { constructor() { this.n = 0; this.on = false; } act() { this.n += 2; } get() { return -this.n; } }
class Third { constructor() { this.on = true; this.n = 5; } act() { throw new RangeError("third"); } get() { return 0; } }
const pair = [new Stay(), new Edit()], three = [...pair, new Third()];
function ifOn(o) { if (o.on) o.act(); return o.n; }
function eitherWay(o, i) { let v; if (i & 2) v = o.get(); else o.act(); return v; }
function each(all) { for (const o of all) { if (!o.on) continue; o.act(); } return all[0].n; }
function whileOn(o) { let k = 0; do o.act(); while (++k < 3); return o.n; }
function chosen(o, i) { return i & 4 ? o.get() : i & 2 ? (o.act(), 1) : o.get(); }
function tested(o, i) { if ((i & 2 ? o.n : o.get()) > 3) return 1; return 0; }
function guarded(o) { try { if (o.n > 0) o.act(); } catch (e) { return e.message; } finally { o.n |= 0; } return o.n; }
function switched(o, i) { switch (i & 3) { case 0: o.act(); case 1: o.act(); break; default: o.get(); } return o.n; }
run("called last", [
  ...[ifOn, eitherWay, whileOn, chosen, tested, guarded, switched].flatMap(f => [i => f(pair[i & 1], i), i => f(i > 420 ? three[i % 3] : pair[(i >> 1) & 1], i)]),
  i => each(i > 430 ? three : pair),
  i => { if (i === 300) pair[1].on = true; return ifOn(pair[i & 1]); },
]);

const away = [];
function hand(v) { away[away.length > 20 ? 0 : away.length] = v; return v; }
function overLoop(n, x) { const p = { a: x, b: 0 }; let s = 0; for (let k = 0; k < n; k++) { s += p.a; if (k === 2) hand(p).a = k + x; } return s + p.a; }
function listOverLoop(n, x) { const a = [x], b = []; for (let k = 0; k < n; k++) { b.push(a[0]); if (k === 1) hand(a)[0] = k; if (k === 3) hand(b).push(x); } return a + "|" + b; }
function Bag() { this.all = new Array(); }
Bag.prototype.add = function (v) { this.all.push(v); };
Bag.prototype.take = function () { return this.all.pop(); };
function drain(n, x) { const todo = new Bag(); todo.add(x); let s = 0; while (todo.all.length > 0) { const v = todo.take(); s += v; if (n-- > 0) hand(todo).add(v + 1); } return s; }
const kinds = i => (i > 450 ? "s" : i > 350 ? 0.5 : i);
run("learned", [i => overLoop(i & 7, kinds(i)), i => listOverLoop(i & 7, kinds(i)), i => drain(i & 7, kinds(i)), i => overLoop(2, i) + drain(0, i)]);

function begun(n, x) { const a = [], b = [x], c = [x, n], d = [x, n, a]; for (let k = 0; k < n; k++) a.push(k), b.push(k), c.push(k), d.push(k); return hand([a, b, c, d]); }
run("begun", [i => JSON.stringify(begun(i & 3, { i })), i => JSON.stringify(begun(i > 300 ? i & 15 : 1, "s")), i => JSON.stringify(away[i % away.length])]);
