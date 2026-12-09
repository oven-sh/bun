// Variables that only the function around them assigns keep their value once it has ended.
const sum = (f, n) => { let s = 0; for (let i = 0; i < n; i++) s += f(i); return s; };
const lib = (function () {
  var flag = 1, late = 1, byEval = 1, text = "a", table = { a: 1 }, counted = 0;
  if (sum) flag = 2;
  late = 2; text += "b"; table = { a: 5 };
  for (var i = 0; i < 5; i++) counted += i;
  return { read: () => flag + text.length + table.a + counted + i, late: () => late, change() { late = 9; } };
})();
console.log(sum(lib.read, 3000), sum(lib.late, 3000), lib.change(), sum(lib.late, 3000));
(function () {
  var step = 1;
  step = 2;
  const read = () => step, seen = [sum(read, 3000)];
  step = 3;
  seen.push(sum(read, 3000));
  [1].forEach(() => seen.push(sum(read, 3000)));
  step = 4;
  seen.push(sum(read, 3000));
  new Promise(done => done(seen.push(sum(read, 3000))));
  step = 5;
  for (let k = 0; k < 3000; k++) step = k;
  seen.push(sum(read, 3000));
  console.log(seen.join());
})();
const twice = function (n, hot) { var v = 0; v = n; const read = () => v, first = hot ? sum(read, 3000) : 0; v = n + 1; return [read, first]; };
const [one] = twice(1, false);
console.log(sum(one, 3000), twice(5, true).map(x => (typeof x === "number" ? x : sum(x, 3000))).join(), sum(one, 3000));
let again;
(function outer() {
  const inner = (again = function (hot) { var v = 1; v = 2; const read = () => v; if (!hot) return read; const a = sum(read, 3000); v = 7; return () => a + v; });
  inner(false);
})();
console.log(sum(again(false), 3000), again(true)());
const withEval = (function () { var e = 1; e = 2; return { read: () => e, run: s => eval(s) }; })();
console.log(sum(withEval.read, 3000), withEval.run("e = 6"), sum(withEval.read, 3000));
const mapped = (function (a) { a = 2; const args = arguments; return { read: () => a, set: v => (args[0] = v) }; })(1);
console.log(sum(mapped.read, 3000), mapped.set(8), sum(mapped.read, 3000));
const steps = (function* () { var g = 1; g = 2; yield () => g; g = 3; yield; })(), fromSteps = steps.next().value;
console.log(sum(fromSteps, 3000), steps.next().done, sum(fromSteps, 3000));
let thrown;
try { (function () { var t = 1; t = 2; thrown = () => t; throw 1; })(); } catch {}
console.log(sum(thrown, 3000));
const classy = (function () { var c = 1; c = 2; class A { static read() { return c; } f = (c = 4); } return A; })();
console.log(sum(classy.read, 3000), new classy().f, sum(classy.read, 3000));
const byDefault = (function () { var d = 1; d = 2; return { read: () => d, set(x = (d = 3)) { return x; } }; })();
console.log(sum(byDefault.read, 3000), byDefault.set(), sum(byDefault.read, 3000));
(async function () { var w = 1; w = 2; const read = () => w; setTimeout(() => console.log(sum(read, 3000)), 0); await new Promise(done => setTimeout(done, 5)); w = 3; console.log(sum(read, 3000)); })();
function alike(a, b) {
  if (a === b) return true;
  if (!a || !b || a.constructor !== b.constructor) return false;
  if (a.constructor === Array && !a.named) { let n = a.length; if (n === b.length) while (n-- && alike(a[n], b[n])); return n === -1; }
  let n = 0;
  for (const k in a) { if (Object.prototype.hasOwnProperty.call(a, k) && ++n && !Object.prototype.hasOwnProperty.call(b, k)) return false; if (!(k in b) || !alike(a[k], b[k])) return false; }
  return Object.keys(b).length === n;
}
const tree = i => [{ a: i, b: [1, { c: i }] }, [i, [i]], { d: { e: [] } }], named = v => Object.assign([1, 2], { named: v });
console.log(sum(i => alike(tree(i), tree(i & ~1)), 3000), sum(i => alike([named(1)], [named(i & 1)]), 3000), alike([named(1)], [[1, 2]]), sum(i => alike(tree(i), tree(i)), 100));
const quiet = { on: false }, log = [];
function say(...parts) { if (!quiet.on) return; const all = parts.map(p => (typeof p === "object" ? JSON.stringify(p) : String(p))); all.unshift(log.length % 10); all.push(parts.length, parts.length > 1 ? "more" : "one", [1, 2, 3].map(x => x * 2).join(""), new Array(3).fill("-").join("")); log.push(all.join(":").replace(/-+/, m => m.length).toUpperCase().trim().padEnd(20, ".").slice(0, 30)); return parts.length; }
const work = i => (say("at", i) ?? 0) + 1;
console.log(sum(work, 200000), (quiet.on = true), sum(work, 50), log[7]);
