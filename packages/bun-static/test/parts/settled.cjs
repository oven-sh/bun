// Assignments that are easy to miss, callbacks that can see themselves, and results of generators that outlive a turn. See delays.test.ts.
// prettier-ignore
const cases = [
  function (a) { a = 2; const f = () => a; arguments[0] = 3; return f(); },
  function (a) { a = 2; const f = () => a; Array.prototype.fill.call(arguments, 4); return f(); },
  function (a) { a = 2; const f = () => a; var a = 5; return f(); },
  function (a) { a = 2; const f = () => a; for (var a in { k: 1 }); return f(); },
  function (a) { a = 2; const f = () => a; for (var a of [6]); return f(); },
  function (a) { var g = 1; g = 2; const f = () => typeof g; { function g() {} } return f(); },
  function (a) { var v = 1; v = 2; const f = () => v; var [v] = [7]; return f(); },
  function (a) { var v = 1; v = 2; const f = () => v; try { throw 0 } catch (e) { var v = 8 } return f(); },
  function (a) { let v = 1; v = 2; const f = () => v; with ({}) v = 9; return f(); },
  function (a, f = () => a) { a = 10; return f(); },
  function (a, b = a++, f = () => a, c = a++) { return f(); },
  function (a) { const r = f(); a = 11; return [r, f()]; function f() { return a } },
  function (a) { const h = g; a = 12; function f() { return a } function g() { return f() } return h(); },
  function (a) { a = 2; const f = () => a; ({ a } = { a: 13 }); return f(); },
  function (a) { a = 2; const f = () => a; a &&= 14; return f(); },
  function (a) { let f; try { a = 2; return f = () => a } finally { a = 15; return f() } },
  function (a) { a = 2; const f = () => a; class C { static x = a = 16 } return f(); },
  function (a) { a = 2; const f = () => a; class C { static { a = 17 } } return f(); },
  function (a) { const all = []; l: do { a++; all.push(() => a); if (a < 4) continue l; } while (a < 4); return all.map(f => f()); },
  function (a) { return [1, 2].map(function () { return arguments.callee }).map(f => typeof f + f.length); },
  function (a) { "use strict"; const [f, g] = [1, 2].map(function me() { return a && me }); return [f === g, f() === f]; },
  function (a) { "use strict"; return [1, 2].map(function (x) { return [this, a + x, arguments.length, new.target] }, 5); },
  function (a) { const g = source(a); let sum = 0; for (let step; !(step = g.next(sum)).done; ) sum += step.value.n; return sum; },
  function (a) { const g = source(a); let last = g.next(), text = ""; for (let step; !(step = g.next()).done; last = step) text += [last.value.n, step.value.n, last === step]; return text; },
  function (a) { const g = source(a), step = g.next(); step.extra = { a }; g.next(); return step.extra.a; },
  function (a) { const g = source(a); g.next(); g.next({ a }); return g.next([a]).value; },
  function (a) { const g = source(a); return [g.next(), g.next()]; },
];
const kept = [];
const foreign = (n = 0) => ({
  [Symbol.iterator]() {
    return this;
  },
  next: sent => kept[kept.push({ done: n > 3, value: { n: n++, sent } }) - 1],
});
function* plain() {
  for (let n = 0, sent; n < 4; n++) sent = yield { n, sent };
}
function* delegating() {
  yield* foreign();
}
// A recording only meets the first.
const source = a => (a <= 40 ? plain : [plain, delegating, foreign, () => Object.assign(plain(), foreign())][a % 4])();
for (let a = 1; a <= process.argv[2]; a++) console.log(JSON.stringify(cases.map(f => f(a))));
console.log(JSON.stringify(kept));
