{
  const sum = (...a) => { let t = 0; for (const v of a) t += v; return t; };
  function count() { let t = ""; for (let k = 0; k < arguments.length; k++) t += arguments[k]; return t; }
  class Two { constructor(a, b) { this.a = a; this.b = b; } }
  const lists = [[1, 2, 3], [4, 5, 6], [7, 8], [1.5, "x", null], [1, , 3], [], "ab", new Set([1, 2])], kept = [];
  let text = "", total = 0;
  for (let i = 0; i < 900; i++) {
    const xs = lists[i < 400 ? i & 1 : i % lists.length], odd = i > 300 && i % 7 === 0 ? 0.5 : i;
    total += sum(...lists[i & 1]) + sum(odd, ...lists[0], 1) + Math.max(...lists[1]) + sum.apply(null, lists[i & 1]);
    const made = new Two(...xs), a = [odd];
    a.push(...lists[0]), a.push(i), (a[1] = odd), (a[a.length] = 7);
    const fs = [];
    for (let k = 0; k < 3; k++) fs.push(() => k + odd);
    const grown = [1, 2];
    for (const v of grown) if (grown.length < 5) grown.push(v + odd);
    let early = 0;
    for (let k = 0; k < 6; k++) { if (k === i % 8) break; if (k & 1) continue; early += k; }
    for (let k = 4; k > 0; k--) for (let j = 0; j <= 1; j++) early += k * j;
    for (let k = 0; k < 4; k++) if (i % 50 === 0 && k === 2) k = -3 - (early++ & 0), (i += 1);
    const [p, q, r = 9] = [odd, i], lit = ["a", "b"];
    if (i % 3 === 0) lit.push("c");
    if (i % 5 === 0) kept.push(lit, a);
    try { for (const v of [i, odd, null]) total += v.toFixed(0).length; } catch (e) { total += e instanceof TypeError; }
    if (i % 60 === 0 || i > 880) text += [count(...xs), count.apply(0, xs.length === undefined ? [] : Object(xs)), made.a, made.b, a, fs.map(f => f()), grown, early, p, q, r, lit].join("|") + ";";
    if (i === 700) Object.defineProperty(Array.prototype, 2, { set(v) { total += 1000; }, get: () => "proto", configurable: true });
    if (i === 750) delete Array.prototype[2];
  }
  const values = Array.prototype[Symbol.iterator];
  for (let i = 0; i < 400; i++) {
    if (i === 300) Array.prototype[Symbol.iterator] = function* () { yield 100; };
    total += sum(...[1, i]) + sum(...lists[0]);
  }
  Array.prototype[Symbol.iterator] = values;
  console.log("lists that are not born", total, kept.length, kept.flat().length, text);
}
{
  const log = [], up = (a, b) => a - b, told = (a, b) => (log.push(a, b), a < b ? -1 : a > b ? 1 : 0);
  const all = [
    i => { const [lo, hi] = [i & 7, 3].sort(up); return lo + "," + hi; },
    i => [i % 5, i % 3, i % 7].sort(up).join(),
    i => [i % 5, i % 3, i % 7].sort(told).join() + log.splice(0),
    i => [i & 1 ? undefined : i, i & 2 ? undefined : 7, i & 4 ? undefined : 150].sort(told).join() + log.splice(0),
    i => [i & 1 ? undefined : i, i & 2 ? undefined : 7].sort(told).join() + log.splice(0),
    i => ["b" + (i & 3), "b1"].sort((a, b) => (i > 200 ? a > b : a.localeCompare(b))).join(),
    i => { const a = [3, i & 7, 1]; try { a.sort((x, y) => { if (i > 210 && y === 1) throw a.join(); if (i > 250) a[0] = 9; return x - y; }); } catch (e) { return e + a; } return a.join(); },
    i => [1, 2, 3].sort(() => [NaN, "-1", { valueOf: () => i - 220 }, null][i & 3]).join(),
    i => [{ k: i & 1, n: 1 }, { k: 0, n: 2 }, { k: i & 2, n: 3 }].sort((a, b) => a.k - b.k).map(o => o.n).join(),
    i => [2, 1].sort(i > 230 ? undefined : up).join() + [2, , 1].sort(up).length,
    function named(i) { return [i, 1].sort(function order() { return new Error().stack.split("\n").slice(1, 4).map(l => l.trim().split(" ")[1]).join().length - 30; }).join(); },
  ];
  let h = 0;
  for (let i = 0; i < 300; i++) for (const f of all) { let v; try { v = f(i); } catch (e) { v = e.name; } for (const c of String(v)) h = (h * 31 + c.charCodeAt(0)) | 0; }
  console.log("two or three in order", h);
}
{
  const o = { toString: () => "o" }, words = ["x", "", "yz"];
  const all = [
    i => Array(3).fill(i).join() + Array(i > 200 ? 2 : 3).fill(0).length + new Array(0).fill(1).length,
    i => { const row = [i], a = Array(2).fill(row); a[0].push(1); return a[1].length + JSON.stringify(a); },
    i => [i, words[i % 3], 0.5].join("-") + [i].join() + [].join("x") + [null, undefined, i].join(),
    i => [words[i % 3], i > 210 ? o : "p", i > 220 ? null : i].join(i > 230 ? undefined : "|"),
    i => [1, 2, 3, 4, 5, i].join("") + [1, 2, 3, 4, 5, i].join() + [true, i & 1, "t"].join(words[i % 3]) + [i, , 2].join(),
    i => { const a = [1, i, "c"]; return a.reverse() === a ? a.join() : ""; },
    i => { const a = []; a.unshift(1); a.unshift(2, 3); const n = a.unshift(i); return n + a.join() + a.unshift(); },
    i => { const a = [i, 2]; return "" + a.pop() + a.shift() + a.pop() + a.shift() + a.length; },
    i => { const a = [{ v: i }, { v: 2 }], last = a.pop(); last.v++; a.push(last); return JSON.stringify(a); },
    i => { const a = [1, 2, i, 4]; return a.slice(1, 3) + "|" + a.slice(-2) + "|" + a.slice() + "|" + a.slice(3, 1) + "|" + a.slice(0, -1) + "|" + a.slice(9); },
    i => { const p = { v: 1 }, a = [p, i], b = a.slice(); b[0].v = i; b[1] = 0; return a[0].v + "" + a[1] + (a[0] === b[0]); },
    i => { const a = [1, 2]; if (i & 1) a.pop(); else a.unshift(i); if (i > 240) a.reverse(); return a.join(); },
    i => `${words[0]}a${""}b${i}${words[2]}${"c"}` + `${""}` + `${i}${""}`,
    i => { try { return [Symbol.iterator, i].join(); } catch (e) { return e.name; } },
    i => { if (i === 280) Object.defineProperty(Array, Symbol.species, { value: function () { return { made: 1 }; }, configurable: true }); return JSON.stringify([1, i].slice(1)); },
  ];
  const species = Object.getOwnPropertyDescriptor(Array, Symbol.species);
  let h = 0;
  for (let i = 0; i < 300; i++) for (const f of all) { let v; try { v = f(i); } catch (e) { v = e.name; } for (const c of String(v)) h = (h * 31 + c.charCodeAt(0)) | 0; }
  Object.defineProperty(Array, Symbol.species, species);
  console.log("methods of lists to be", h);
}
{
  const some = [0, 1, "", "2", null, {}, NaN, [3]], odd = [{ toString() { return new Error().stack.split("\n").slice(1, 5).map(l => l.trim().split(" ")[1]).join(); } }, Symbol.iterator];
  const all = [
    i => some.filter(Boolean).length + some.map(Number).join() + some.map(String).join() + some.some(Boolean) + some.every(Boolean) + some.findIndex(Number),
    i => [i, 0, "x" + i].filter(Boolean).join() + ["1", i].map(Number).join() + [i, 2].map(parseInt).join(),
    function names(i) { return odd.map(String).join(); },
    i => (i > 200 ? odd : some).map(Number).length,
  ];
  let h = 0;
  for (let i = 0; i < 300; i++) for (const f of all) { let v; try { v = f(i); } catch (e) { v = e.name + e.message; } for (const c of String(v)) h = (h * 31 + c.charCodeAt(0)) | 0; }
  console.log("built-in callbacks", h);
}
