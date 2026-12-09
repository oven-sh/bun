// Literals whose elements are copied late, and sums of several strings. Prints the same in every engine.
const say = typeof print === "function" ? print : console.log;
const out = [];
function lit() { return [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]; }
const uses = [
  a => a.length, a => a[3], a => (a[3] = 7, a), a => (a.push(1), a), a => a.pop() + ":" + a, a => a.shift() + ":" + a,
  a => (a.unshift(5), a), a => (a.x = 1, Object.keys(a)),
  a => (a.length = 3, a), a => Object.freeze(a).join(), a => [...a],
  a => a.includes(9) + "," + a.includes(10) + "," + a.includes(undefined) + a.includes(NaN) + a.includes(-0),
  a => a.indexOf(4) + "," + a.indexOf(4, 5) + a.indexOf("4"),
  a => JSON.stringify(a), a => Object.getOwnPropertyNames(a), a => (delete a[2], a), a => 3 in a, a => 10 in a, a => a.concat(a),
  a => a.slice(2, 4), a => a.sort((x, y) => y - x), a => a.reverse(),
  a => { let s = 0; for (const x of a) s += x; return s; }, a => { let s = ""; for (const k in a) s += k; return s; },
  a => { const [x, y, ...z] = a; return [x, y, z.length]; }, a => Math.max(...a), a => Math.max.apply(null, a),
  a => Object.defineProperty(a, "length", { writable: false }).length, a => Object.defineProperty(a, 2, { get() { return 5; } })[2],
  a => Object.create(a)[4], a => new Uint8Array(a),
  a => a.map(x => x * 2), a => a.fill(1, 2, 4), a => a.copyWithin(0, 5), a => a.splice(2, 3) + ":" + a, a => a.splice(0, 2) + ":" + a,
  a => Array.from(a), a => a.at(-1), a => a.lastIndexOf(3), a => Object.entries(a).length,
  a => a.indexOf(1, { valueOf() { a.length = 0; return 0; } }), a => a.hasOwnProperty(9) + "" + a.hasOwnProperty(10),
  a => (Object.setPrototypeOf(a, null), a[1]), a => (a[20] = 1, a.length), a => new Set(a).size, a => a.flat(), a => [a, a].flat().length,
  a => Reflect.ownKeys(a).length, a => Object.assign([], a), a => ({ ...a }), a => a.toSorted(), a => a.with(1, 9),
  a => Object.isFrozen(Object.preventExtensions(a)), a => a.entries().next().value, a => String(a), a => a.findLast(x => x < 5),
];
for (const use of uses) {
  const make = new Function("return " + lit.toString().replace("function lit", "function"))();
  const all = [];
  for (let i = 0; i < 40; i++) all.push(make());
  const got = all.map(a => JSON.stringify(use(a)));
  out.push(got[0] + (got.every(g => g === got[0]) ? "" : " DIFFERS " + got[39]) + " " + make());
}
say(out.join("\n"));
const log = [];
const o = n => ({ valueOf() { log.push("v" + n); return n; }, toString() { log.push("s" + n); return "S" + n; } });
const f = n => (log.push("f" + n), o(n));
say("a" + f(1) + f(2) + "b" + f(3), log.join()); log.length = 0;
say(f(1) + "a" + f(2), log.join()); log.length = 0;
say(f(1) + f(2) + "a" + f(3) + f(4), log.join()); log.length = 0;
say(`${f(1)}${f(2)}x${f(3)}y${f(4)}z${f(5)}${f(6)}${f(7)}` + f(8) + f(9), log.join()); log.length = 0;
say(`${f(1)}`, `a${1}`, `${1}a`, ``, `x`, 1 + 2 + "3" + 4 + 5, 1 + "2" + 3 - 4, "1" + 2 + 3 * 4 + 5 - 6 + "7" + 8 + 9, 1n + "a" + 2n, null + "a" + undefined + true);
try { f(1) + "a" + Symbol(); } catch (e) { say(e.name, log.join()); }
{ let x = "p"; x = x + "q" + (x = "r") + x; say(x); let y = "1"; y = `${y}${(y = "2")}${y}`; say(y); y += "a" + y + "b"; say(y); }
function* g() { return "a" + (yield 1) + "b" + (yield 2) + `${yield 3}c`; } { const it = g(); it.next(); it.next("x"); it.next("y"); say(it.next("z").value); }
say("é" + "ሴ" + 5 + "x".repeat(200).length + "y".repeat(130) + "z", ("a" + 1 + 2 + 3 + 4 + 5 + 6 + 7 + 8 + 9 + 10 + 11 + 12 + 13), new Date(0) + "a" + [1, 2] === String(new Date(0)) + "a1,2");
