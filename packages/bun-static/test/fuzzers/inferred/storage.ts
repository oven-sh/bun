// Crosses the representations of values with the places that hold them and the operations that move them from one to another.
//
//   #v a value   #a an array   #m a map   #s a set   #o a holder   #i a position   #f a callback's effect   % the number of the case

import { list } from "./forms";
import { Random, withHelpers } from "./programs";

/** Each has a representation of its own, alone or with the special values. */
const FAMILIES = list(`
  ++fuel & 7 ¦ ++fuel & 1 ? 2147483647 : -2147483648 ¦ ++fuel & 1 ? -1073741824 : 2147483647 ¦ ++fuel & 1 ? -1073741825 : 5 ¦ -++fuel >>> 0 ¦ ++fuel & 1 ? 9007199254740991 : -9007199254740991 ¦ ++fuel / 4 ¦ (++fuel & 1) > 0 ¦ 7 ¦ true ¦ "c" ¦ "ab"[++fuel & 1] ¦ "s" + ++fuel ¦ "s" + ++fuel ¦ S ¦ fixed%
  { x%: ++fuel & 7 } ¦ { x%: 1 } ¦ { x%: "s" + ++fuel } ¦ { x%: "s" + ++fuel, y%: fuel / 2 } ¦ { y%: ++fuel > 105, x%: fuel > 110 } ¦ { x%: #w, y%: #w } ¦ { x%: #w, y%: #w } ¦ { y%: #w } ¦ { y%: { z%: #w } } ¦ { x%: fuel / 3, y%: fuel / 5, z%: "s" + ++fuel, w%: fuel / 7 } ¦ new V%(#w) ¦ new V%(#w) ¦ keep%(#w) ¦ [#w] ¦ {}
`);
const SPECIAL = list(`undefined ¦ undefined ¦ null ¦ null ¦ false ¦ NaN ¦ -0`);
const ARRAYS = list(`
  [#v, #v, #v] ¦ [#v] ¦ [] ¦ [#v, , #v] ¦ Array(3).fill(#v) ¦ new Array(2) ¦ Array.from({ length: 5 }, () => #v) ¦ Array.from({ length: 40 }, () => #v) ¦ Array.of(#v, #v) ¦ ((...r) => r)(#v, #v) ¦ new Array(#v, #v)
`);
const DERIVED = list(`
  #a.slice(#i) ¦ #a.slice(#i, #i) ¦ #a.splice(#i) ¦ #a.splice(#i, 1) ¦ #a.splice(#i, #i, #v, #v) ¦ #a.splice(#i, 1, ...#a) ¦ #a.toSpliced(#i, 1, #v) ¦ #a.concat(#a) ¦ #a.concat(#v, #a) ¦ [...#a, #v, ...#a] ¦ Array.from(#a) ¦ #a.with(0, #v) ¦ #a.reverse() ¦ #a.toReversed() ¦ #a.fill(#v, #i) ¦ #a.copyWithin(#i, #i) ¦ [#a, #a].flat() ¦ #a.flatMap(x => [x, #v])
  #a.map(x => (#f, x)) ¦ #a.map((x, n) => n & 1 ? x : #v) ¦ #a.filter((x, n) => (#f, n & 1)) ¦ #a.sort((x, y) => show%(x) < show%(y) ? -1 : +(show%(x) > show%(y))) ¦ #a.toSorted((x, y) => show%(x).length - show%(y).length) ¦ (([, ...r]) => r)(#a) ¦ ((x, ...r) => r)(...#a) ¦ (function () { return [].slice.call(arguments, 1); }).apply(null, #a) ¦ Object.values(#a) ¦ Object.assign(#a, #a)
  [...#m.values()] ¦ [...#m].map(e => e[1]) ¦ [...#s] ¦ [...new Set(#a)] ¦ [...new Map(#a.entries()).values()] ¦ [...#s.union(new Set(#a))] ¦ Map.groupBy(#a, (x, n) => n & 1).get(0) ?? [] ¦ Object.groupBy(#a, (x, n) => "g" + (n & 1)).g0 ?? [] ¦ Object.values(#o) ¦ [...(function* (x) { yield* #a; #f; yield x; })(#v)]
`);
const READS = list(`
  #a[#i] ¦ #a[0] ¦ #a.at(#i) ¦ #a.pop() ¦ #a.shift() ¦ #a.find((x, n) => (#f, n > 0)) ¦ #a.findLast(x => (#f, x)) ¦ #a.reduce((x, y) => (#f, fuel & 1 ? x : y), #v) ¦ #a.reduceRight((x, y) => x ?? y) ¦ #a.values().next().value ¦ #a.entries().next().value?.[1] ¦ #m.get(#i) ¦ #m.getOrInsert(#i, #v) ¦ #s.values().next().value ¦ #o.p% ¦ #o.q% ¦ #o[fuel & 1 ? "p%" : "q%"] ¦ ({ ...#o }).p% ¦ g% ¦ l ¦ (() => l)() ¦ #v?.x% ¦ #v?.y% ¦ (#r) ?? #v ¦ (#r) || (#r) ¦ (#r) && #v ¦ pick%(#r, #f, #r) ¦ deep%(3, #r) ¦ ping%(300001, #r, #v) ¦ it%.next(#r).value ¦ (x => { try { if (++fuel & 1) throw 1; return x; } catch { return #v; } finally { x = #r; } })(#r) ¦ (x => { for (let n = 0, y = #v; n < 3; n++) [x, y] = [y, n ? x : (#r)]; return x; })(#r)
`);
const CHANGES = list(`
  #a.push(#v) ¦ #a.push(#r) ¦ #a.push(#v, #r) ¦ #a.push(...#a.slice(0, 9)) ¦ #a.unshift(#r) ¦ #a.unshift(#v, #v) ¦ #a[#i] = #v ¦ #a[#i] = #r ¦ #a[#i] ??= #v ¦ #a.length = fuel & 3 ¦ #a.length = 0 ¦ delete #a[#i] ¦ [#a[0], #a[1]] = [#a[1], #a[0]] ¦ a% = #d.slice(0, 9) ¦ #d ¦ #r
  #m.set(#i, #r) ¦ #m.delete(#i) ¦ #m.clear() ¦ #s.add(#r) ¦ #s.delete(#r) ¦ #o.p% = #r ¦ #o.q% = #v ¦ delete #o.q% ¦ Object.assign(#o, #o) ¦ o% = { p%: #r } ¦ g% = #r ¦ g% = #v ¦ l = #r ¦ [l = #v, g%] = #a ¦ ({ p%: l, q%: g% = #v } = #o) ¦ ++fuel % 5 || fail(1) ¦ it%.return(#v)
`);
const LOOKS = list(`
  log(#a.indexOf(#r)); ¦ log(#a.includes(#r)); ¦ log(#a.lastIndexOf(#v)); ¦ log((#r) === (#r)); ¦ log((#r) == null); ¦ log(Object.is(#r, #r)); ¦ log(typeof (#r)); ¦ log(!(#r)); ¦ log((#r) instanceof V%); ¦ log(#i in #a); ¦ log(#s.has(#r)); ¦ log(#a.join()); ¦ log(JSON.stringify(#a)); ¦ log(text((#r) + (#r))); ¦ log((#r) < (#r)); ¦ log(text(-(#r))); ¦ log((#r) | 0); ¦ log(all%(#a.sort())); ¦ log(text(Math.max(...#a))); ¦ log(Float64Array.from(#a).join()); ¦ log(new Int32Array(#a).join()); 
  { const x = #r; #f; log(show%(x)); } ¦ { const x = #r, y = x?.x%; #f; log(show%(y)); } ¦ for (const x of #a) { if (++fuel > 400) break; #f; log(show%(x)); } ¦ for (let t = #a, n = 0; n < t.length && n < 9; n++) { const x = t[n]; #f; log(show%(x) + show%(t[n])); } ¦ for (const [k, x] of #m) { if (++fuel > 400) break; #f; log(k + show%(x)); } ¦ #a.forEach(x => { #f; log(show%(x)); }); ¦ switch (#r) { case #v: log(1); case undefined: log(2); break; case null: log(3); } ¦ try { throw #r; } catch (x) { log(text(x)); }
  Promise.resolve(#r).then(x => log(show%(x))); ¦ Promise.all(#a).then(x => log(all%(x))); ¦ (async x => { const y = await (#r); #f; log(show%(x) + show%(y)); })(#r).catch(caught); ¦ log(show%(region(() => (#f, #r)))); ¦ log(region(() => all%(#d)));
`);

function storageCase(random: Random, id: number) {
  const some = (all: string[], least: number, most: number) => random.times(least, most, () => random.pick(all));
  const families = () => [
    ...some(FAMILIES, 1, random.pick([1, 1, 2])).flatMap(f => [f, f]),
    ...some(SPECIAL, 0, random.below(3)),
  ];
  const lists: Record<string, string[]> = {
    v: families(),
    w: families(),
    a: some(["a%", "b%", "c", "fuel & 1 ? a% : b%", "fuel & 2 ? b% : c", "fuel & 1 ? c : #n", "#n"], 1, 3),
    n: some(ARRAYS, 1, 3),
    d: some(DERIVED, 1, 4),
    r: some(READS, 1, 4),
    f: some(CHANGES, 1, 4),
    i: some(["0", "1", "2", "Z", "fuel & 3", "(fuel & 3) - 1", "-2", "Z + 5"], 1, 3),
    m: ["m%"],
    s: ["s%"],
    o: some(["o%", "h", "fuel & 1 ? o% : h"], 1, 2),
  };
  // A value from the build has a class of its own in some places, and is never freed.
  if (random.chance(0.3)) lists.v.push("first%");
  const expand = (form: string, depth = 3): string =>
    form.replace(/#(\w)/g, (_, word) => {
      if (depth <= 0 && "rfd".includes(word)) return expand({ r: "#v", f: "0", d: "#a" }[word as "r"], depth);
      const text = random.pick(lists[word]);
      return `(${
        word === "w"
          ? text
              .replaceAll("#w", '"w" + fuel')
              .replace(/([xy])%:/g, "$1%: 0, z%:")
              .replace(/, y%: 0, z%:/, ", y%:")
          : expand(text, depth - 1)
      })`;
    });
  const looks = ["#f;", "#f;", "log(show%(#r));", "log(all%(#d));", "log(all%(#a));", ...some(LOOKS, 1, 3)];
  const body = random.times(4, 10, () => `try { ${expand(random.pick(looks))} } catch (e) { caught(e); }`).join("\n");
  const state = Object.entries({
    a: "#n",
    b: "#n",
    m: "new Map([[0, #v], [1, #v]])",
    s: "new Set([#v, #v])",
    o: "{ p%: #v }",
    g: "#v",
  })
    .flatMap(([name, form]) => (new RegExp(`\\b${name}%`).test(body) ? `let ${name}% = ${expand(form)};\n` : []))
    .join("");
  const isEarly = random.chance(0.5);
  const shown = (inner: string) =>
    `typeof v === "function" ? "f" + ${inner}(v()) : typeof v !== "object" || v === null ? text(v) : Array.isArray(v) ? "[" + ${inner}(v[0]) : "{" + ${inner}(v.x%) + ${inner}(v.y%) + ${inner}(v.z%)`;
  return `class V% { constructor(x) { this.x% = x; } }
const fixed% = { x%: "fixed" };
function keep%(x) { return () => x; }
function pick%(x, y, z) { return fuel & 1 ? x : z; }
function deep%(n, x) { return n ? deep%(n - 1, x) : x; }
${
  body.includes("ping%")
    ? expand(`function ping%(n, x, y) { "use strict"; return n ? pong%(n - 1, y, n % 1000 ? x : #v) : x; }
function pong%(n, x, y) { "use strict"; if (n === 2 && fuel % 5 === 0) throw 1; return n ? ping%(n - 1, x, y) : y; }`)
    : ""
}
function part%(v) { return ${shown("text")}; }
function show%(v) { return ${shown("part%")}; }
function all%(a) { let s = a.length + ":"; for (let n = 0; n < a.length && n < 9; n++) s += (n in a ? show%(a[n]) : "_") + ","; return s; }
const first% = ${expand(lists.v[0])};
${isEarly ? state : ""}function run%() {
${isEarly ? "" : state}${expand("let c = #n, h = { p%: #v, q%: #v }, l = #v;")}
${body.includes("it%") ? expand("const it% = (function* (x, y) { for (;;) [x, y] = [y, yield x]; })(#v, #v);") : ""}
${body}
}`.replace(/(?<=\w)%/g, `${id}`);
}

export function storage(seed: number) {
  const random = new Random(seed);
  const cases = random.times(6, 6, n => storageCase(random, n));
  const runs = cases.map((_, id) => `for (let n = 0; n < 4; n++) { fuel = 100 + n; run${id}(); }`);
  const end = "(async () => { for (let n = 0; n < 9; n++) await n; console.log(out); })();";
  return withHelpers([...cases, "Z = process.argv.length - 2;", ...runs, end].join("\n"));
}
