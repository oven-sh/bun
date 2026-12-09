// Lists of texts that are searched again and again, and then looked at or changed.
const words = n => Array.from({ length: n }, (_, k) => ["a", "ab", "ba", "", "abc", "中", "é", "cba", "a"][k % 9] + (k < 9 ? "" : k));
const asked = ["a", "b", "", "ab", "abc", "cba", "acb", "中", "é", "a9", "ab10", "zz", 1, undefined, null, NaN, {}, "x".repeat(40), "a" + "b".repeat(1)];
const changes = {
  none() {}, length: l => l.length, read: l => l[1], beyond: l => l[500], write: l => (l[0] = "zz"), push: l => l.push("b"), pop: l => l.pop(), shift: l => l.shift(), unshift: l => l.unshift("zz"),
  cut: l => (l.length = 1), empty: l => (l.length = 0), longer: l => (l.length += 2), remove: l => delete l[1], other: l => (l[1] = 1), nan: l => l.push(NaN), sort: l => l.sort().join(), reverse: l => l.reverse()[0],
  splice: l => l.splice(1, 1, "acb").join(), fill: l => l.fill("b", 1)[1], each: l => { let s = ""; for (const w of l) s += w; return s; }, spread: l => [...l].join(), keys: l => Object.keys(l).join(), json: l => JSON.stringify(l),
  map: l => l.map(w => w.length).join(), freeze: l => Object.freeze(l).length, named: l => (l.name = 1), getter: l => Object.defineProperty(l, 0, { get: () => "zz" }).length, has: l => [1 in l, l.hasOwnProperty(1), 200 in l].join(),
  proto: l => Object.setPrototypeOf(l, Object.create(Array.prototype)).length, concat: l => l.concat(l).length, apply: l => String.prototype.concat.apply("", l), clone: l => structuredClone(l).join(), from: l => l.indexOf("a", 1) + "" + l.lastIndexOf("a"),
};
const searches = { indexOf: "l.indexOf(w)", includes: "l.includes(w)", test: "l.indexOf(w) >= 0 ? 'y' : 'n'", both: "l.indexOf(w) + l.length + String(l[0])", part: "l.indexOf(typeof w === 'string' ? ('.' + w + '.').slice(1, -1) : w)" };
for (const [how, text] of Object.entries(searches)) {
  const search = new Function("l", "return w => " + text), loop = new Function("l", "asked", "change", `let s = ""; for (let i = 0; i < 400; i++) { const w = asked[i % 12]; s += ${text}; if (i === 300) s += change(l); } return s;`);
  for (const n of [2, 5, 9, 40, 200]) {
    let h = 0;
    const note = v => { for (const c of String(v)) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0; };
    for (const change of Object.values(changes)) {
      const list = words(n), ask = search(list);
      for (let i = 0; i < 120; i++) note(ask(asked[i % 12]));
      for (const w of asked) note(ask(w));
      note(change(list));
      for (let i = 0; i < 120; i++) note(ask(asked[i % asked.length]));
      note(JSON.stringify(list));
      note(loop(words(n), asked, change));
    }
    console.log(how, n, h);
  }
}
const loops = {
  of: (l, f) => { let s = ""; for (const w of l) s += f(w); return s; }, in: (l, f) => { let s = ""; for (const k in l) s += f(l[k]); return s; }, count: (l, f) => { let s = ""; for (let i = 0; i < l.length; i++) s += f(l[i]); return s; },
  forEach: (l, f) => { let s = ""; l.forEach(w => (s += f(w))); return s; }, map: (l, f) => l.map(f), filter: (l, f) => l.filter(w => f(w) > 5), some: (l, f) => l.some(w => f(w) > 90), every: (l, f) => l.every(w => f(w) < 90),
  reduce: (l, f) => l.reduce((s, w) => s + f(w), 0), right: (l, f) => l.reduceRight((s, w) => s + f(w), 0), find: (l, f) => l.find(w => f(w) > 90), last: (l, f) => l.findLast(w => f(w) === 3), flatMap: (l, f) => l.flatMap(w => [f(w)]),
  sort: (l, f) => l.sort((a, b) => f(b) - f(a)), sorted: (l, f) => l.toSorted((a, b) => f(b) - f(a)), from: (l, f) => Array.from(l, f), entries: (l, f) => { let s = ""; for (const [k, w] of l.entries()) s += k + f(w); return s; },
  json: (l, f) => JSON.stringify(l, (k, v) => (typeof v === "string" ? f(v) : v)), group: (l, f) => JSON.stringify(Object.groupBy(l, w => f(w) & 3)), set: (l, f) => [...new Set(l.values().map(f))], twice: (l, f) => l.map(w => { for (let i = 0; i < 70; i++) f(w); return w; }),
  apart: (l, f) => { const [a = 0, b = f("x"), ...c] = l; return a + b + c; }, join: (l, f) => l.join({ toString() { for (let i = 0; i < 70; i++) f("q"); return "-"; } }), slice: (l, f) => l.slice({ valueOf() { for (let i = 0; i < 70; i++) f("q"); return 2; } }),
  put: (l, f) => { l[{ toString() { for (let i = 0; i < 70; i++) f("q"); return "1"; } }] = "new"; return l; }, pushes: (l, f) => { for (let i = 0; i < 300; i++) if (f("n" + (i >> 6)) < 0) l.push("n" + (i >> 6)); return l; },
};
for (const [name, loop] of Object.entries(loops)) {
  let h = 0;
  for (let round = 0; round < 40; round++) {
    const list = words(round & 1 ? 100 : 20);
    for (let i = round % 34; i > 0; i--) list.includes("b");
    for (const c of loop(list, w => list.indexOf(w)) + "|" + list) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0;
  }
  console.log(name, h);
}
const many = Array.from({ length: 700 }, (_, k) => ["w" + k, "x" + k, "y"]);
for (let round = 0; round < 3; round++) {
  let sum = 0;
  for (const [k, list] of many.entries()) for (let i = 0; i < 70; i++) sum += list.indexOf((i & 1 ? "x" : "w") + (i & 2 ? k : 3));
  for (let k = round; k < many.length; k += 3) many[k] = ["x" + k, "w" + k];
  globalThis.Bun?.gc(true);
  console.log(sum, many.map(String).join().length);
}
const [some, late] = [words(12), words(12)];
for (let i = 0; i < 100; i++) late.includes("b");
for (let i = 0; i < 100; i++) some.includes("b");
console.log(some.map((w, i) => (some.includes("zz" + i) ? 0 : w)).join(), some.filter(w => some.indexOf(w) > 3).length);
Array.prototype[1] = "above";
console.log(late.indexOf("above"), late.includes("ab"), late.indexOf("ab"), late.indexOf(undefined), late.join());
console.log(some.indexOf("above"), (delete some[1], some.indexOf("above")), some.includes("above"));
