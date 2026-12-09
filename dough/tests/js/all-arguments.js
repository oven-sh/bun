// Functions that look at all their arguments, called with all numbers of them and in all ways.
const filler = Array.from({ length: 110 }, (_, k) => `if (keep.n === -${k + 50}) keep.it = ${k};`).join(" ");
const kinds = {
  count: "function (a, b) { X return [a, b, arguments.length]; }", at: "function (a) { X return [arguments[0], arguments[3], arguments[4], arguments[16], arguments[keep.k]]; }", loop: "function () { X let s = ''; for (let i = 0; i < arguments.length; i++) s += arguments[i]; return s; }",
  rest: "function (...r) { X return r; }", rest1: "function (a, ...r) { X return [a, r.length, r[0], r[3], r[keep.k]]; }", rest2: "function (a, b, ...r) { X keep.it = r; return [a, b, r]; }", rest4: "function (a, b, c, d, ...r) { X return [a, d, r]; }", rest6: "function (a, b, c, d, e, f, ...r) { X return [a, d, e, f, r, r.length]; }",
  many: "function (a, b, c, d, e, f = 'f', g) { X return [a, d, e, f, g, arguments.length, arguments[5]]; }", defaults: "function (a = 1, b = a + 'x', ...r) { X return [a, b, r.length]; }", arrow: "(a, ...r) => { X return [a, ...r, a]; }", pattern: "function (a, ...[b, c = 'c']) { X return [a, b, c]; }",
  forward: "function () { X return keep.g.apply(this, arguments); }", forwardRest: "function (a, ...r) { X return keep.g.apply(a, r); }", spread: "function (a, ...r) { X return keep.g(...r, a); }", spreadOn: "function (a, ...r) { X return keep.g(a, ...r); }", slice: "function () { X return [].slice.call(arguments, 2); }", object: "function (a) { X keep.it = arguments; return [].join.call(arguments); }", strict: "function (a) { 'use strict'; X a = 0; keep.it = arguments; return [].join.call(arguments) + arguments.length; }",
  mapped: "function (a, b) { X const l = arguments; b = 'm'; l[0] = 'n'; return [a, l[1], l.length]; }", changed: "function (a, b) { X b = 'm'; return keep.g.apply(this, arguments); }", leaves: "function (a, ...r) { X const t = a + 1; return [t, r.length, r[r.length - 1], arguments.length]; }", leavesLate: "function (a) { X let s = 0; for (let i = 0; i < 5; i++) s += keep.step(i); return [s, arguments.length, arguments[arguments.length - 1]]; }",
  throws: "function (a, ...r) { X try { keep.fail(a); } catch (e) { return [e, r]; } return r.length; }", self: "function f(a, ...r) { X return r.length === 0 ? [a] : [a, ...f(...r)]; }", grows: "function f(n, ...r) { X return r.length > 6 ? r : f(n, ...r, r.length); }", target: "function (a, ...r) { X return new.target ? (this.v = [a, r], undefined) : [this === keep, a, r]; }",
  generator: "function* (a, ...r) { X yield a; yield* r; yield arguments.length; }", derived: "class extends keep.Base {}", derivedOn: "class extends keep.Base { constructor(a, ...r) { X super(...r, a); } }", old: "function () { X keep.Old.apply(this, arguments); }" };
const show = v => JSON.stringify(v, (k, x) => (x === undefined ? "~" : typeof x === "object" && x !== null && typeof x.next === "function" ? [...x] : x));
const list = (n, i) => Array.from({ length: n }, (_, k) => (k === 0 ? i : "abcdefghijklmnopqrstuvwxyz"[k % 26]));
const written = (n, how) => new Function("f", "keep", "i", `return ${how.replace("A", list(n, 0).map((v, k) => (k === 0 ? "i" : `'${v}'`)).join())};`);
const ways = { plain: "f(A)", method: "(keep.f = f, keep.f(A))", call: "f.call(keep, A)", apply: "f.apply(keep, [A])", reflect: "Reflect.apply(f, keep, [A])", bound: "f.bind(keep, i)(A)", make: "new f(A)", construct: "Reflect.construct(f, [A], keep.Base)", spread: "f(...[A], ...keep.none)" };
const orders = [[2], [0, 1], [3, 1, 4], [4, 5], [6, 2], [16], [17, 1], [1, 40, 1]];
for (const [name, text] of Object.entries(kinds)) {
  for (const [way, how] of Object.entries(ways)) {
    const out = [];
    for (const far of ["", `if (keep.n < 0) { ${filler} }`]) {
      let sum = 0;
      for (const order of orders) {
        const keep = { n: 0, k: 1, it: null, none: [], odd: false, g() { return [this === keep, ...arguments]; }, step: i => (keep.odd ? i + 0.5 : i), fail(a) { if (a % 50 === 49) throw a; }, Base: class { constructor(...v) { this.v = v; } }, Old: function (a) { this.v = [a, arguments.length]; } };
        const fs = new Function("keep", `return [${[0, 1, 2, 3, 4, 5, 6].map(() => text.replace("X", far))}];`)(keep), calls = order.map(n => written(n, how.replace(", A", n === 0 ? "" : ", A")));
        for (const blind of [false, true]) {
          for (const call of calls) {
            for (let i = 0; i < 60; i++) {
              keep.odd = i > 55;
              let r;
              try { r = show(call(fs[blind ? i % 7 : 0], keep, i === 57 ? "s" : i)) + show(keep.it); } catch (e) { r = e.name; }
              for (let k = 0; k < r.length; k++) sum = (sum * 31 + r.charCodeAt(k)) % 1000000007;
            }
          }
        }
      }
      out.push(sum);
    }
    console.log(name, way, out.join());
  }
}
// called by what is built in
function all(...r) { return r.length + ":" + r.map(v => (typeof v === "object" ? "o" : v)).join(); }
function given() { return arguments.length + ":" + arguments[arguments.length - 1]; }
for (const f of [all, given]) {
  const seen = new Set();
  for (let i = 0; i < 400; i++) seen.add([[7].map(f), "ab".replace(/(a)(b)/, f), "ab".replace("a", f), [1, 2].reduce(f), Array.from([3], f), JSON.stringify(1, f), new Proxy(f, {})(1, 2), ({ get p() { return f(); } }).p, f`x${1}y${2}z`, new Map([[1, 2]]).forEach(f), [2, 1].toSorted((...r) => (f(...r), r[0] - r[1]))].join(" "));
  console.log([...seen].join("\n"));
}
// elements that are inherited, the end of the stack
function beyond(a, ...r) { return [arguments[2], r[1], r.length]; }
const round = () => { let r; for (let i = 0; i < 300; i++) r = [beyond(i & 1), beyond(1, 2), beyond(1, 2, 3)]; return show(r); };
console.log(round()); Object.prototype[2] = "two"; Object.prototype[1] = "one"; console.log(round()); delete Object.prototype[1]; delete Object.prototype[2]; console.log(round());
function deep(a, ...r) { return deep(a + 1, ...r) + r.length; }
function deeper() { return deeper.apply(this, arguments) + arguments.length; }
for (const f of [deep, deeper]) for (const l of [[], [1, 2], [1, 2, 3, 4, 5, 6]]) try { f(...l); } catch (e) { console.log(e.name); }
(async () => {
  async function waits(a, ...r) { await a; return [a, r, arguments.length]; }
  async function* streams(...r) { for (const v of r) yield await v; yield arguments.length; }
  const seen = new Set();
  for (const n of [2, 0, 4, 6, 1]) for (let i = 0; i < 200; i++) { const l = list(n, 1), got = []; for await (const v of streams(...l)) got.push(v); seen.add(show([await waits(...l), got])); }
  console.log([...seen].join("\n"));
})();
{
  const few = [function () { "use strict"; var all = arguments, t = all[0] * 2; return t + all[15]; }, function () { var all = arguments, t = all[0] * 2; return t + all[11]; }, function (a) { var all = arguments, t = a * 2; return t + all[15] + all.length; }];
  const call = (x, k) => few[k](x, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15);
  let sum = 0;
  for (let i = 0; i < 3000; i++) sum += call(i, i % 3);
  console.log(sum, call("7", 0), call("7", 1), call("7", 2), call({}, 0), call(2 ** 31, 1));
}
