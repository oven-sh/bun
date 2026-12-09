// Bound functions that are called where they are made, or by the methods of arrays.
function show(name, f, n = 1500) {
  let h = 0;
  for (let i = 0; i < n; i++) {
    let v;
    try { v = f(i); } catch (e) { v = "!" + e.name + (e.stack.match(/^ +at [a-z]\w+/gm) ?? []).slice(0, 3).join().replace(/ +at /g, ""); }
    for (const c of typeof v === "string" ? v : String(JSON.stringify(v, (k, x) => (typeof x === "bigint" ? x + "n" : x)))) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0;
  }
  console.log(name, h);
}
function strict(a, b, c) { "use strict"; return [typeof this, this, a, b, c, arguments.length]; }
function sloppy(a, b) { return [typeof this, this === globalThis, a, b]; }
const arrow = (a, b) => [a, b], list = [1, 2, 3], kept = [];
function* counts(a) { yield a; yield this; }
async function later(a) { return a; }
class Made { constructor(a, b) { this.a = a; this.b = b; } m(x) { return this.a + x; } static s(x) { return this.name + x; } }
function fails(at, i) { if (i === at) throw new RangeError("at"); return i; }

show("at once", i => strict.bind(i)(1, 2));
show("with one", i => strict.bind("s", i)(1, 2, 3));
show("with two", i => strict.bind(null, i, i)(1));
show("sloppy", i => [sloppy.bind(i)(1), sloppy.bind(undefined, i)(), sloppy.bind("t")()]);
show("arrow", i => arrow.bind({}, i)(2));
show("as a method", i => ({ f: strict.bind(7, i) }).f(1));
show("through call", i => [strict.bind(1).call(2, i), strict.bind(1, i).apply(2, [3, 4])]);
show("twice", i => strict.bind(1, i).bind(2, 3)(4));
show("a generator", i => [...counts.bind(5)(i)]);
show("an async function", i => later.bind(null, i)() instanceof Promise);
show("a class", i => Made.bind(null, i)(1));
show("new", i => new (Made.bind(null, i))(1));
show("kept as well", i => { const f = strict.bind(i); kept[0] = f; return [f(1), kept[0] === f, f.name, f.length]; });
show("another function", i => (i > 1200 ? sloppy : i > 900 ? arrow : strict).bind(1, i)(2));
show("a native one", i => (i > 1200 ? Math.max : strict).bind(1, i)(2));
show("what throws", i => fails.bind(null, 1400)(i));
show("another kind of argument", i => new Made(1).m.bind({ a: i > 1300 ? "x" : 1 })(i > 1400 ? 0.5 : i));
show("a changed name", i => { const f = function () { return 1; }; if (i % 7 === 0) Object.defineProperty(f, "name", { value: "n" + i }); const b = f.bind(); return [b(), b.name]; });

const one = new Made(10), stored = [one.m.bind(one), Made.s.bind(Made), strict.bind(1, 2), Math.max.bind(null, 2), arrow, Number.prototype.valueOf.bind(3), new Proxy(arrow, {}), 5];
for (const name of ["map", "forEach", "filter", "some", "every", "find", "findIndex", "findLast", "findLastIndex", "flatMap", "reduce", "reduceRight", "sort", "toSorted"]) {
  const with_ = text => new Function("list", "one", "strict", "fails", "stored", "seen", `return i => { seen.length = 0; return [[...list].${name}(${text}), seen]; }`)(list, one, strict, fails, stored, []);
  show(name + " made", with_("one.m.bind(one)"));
  show(name + " one", with_("strict.bind(0, i), 9"));
  show(name + " notes", with_("function (a, b) { seen.push(this, a, b); return a & 1; }.bind(i), 8"));
  show(name + " throws", with_("fails.bind(null, i > 1450 ? 2 : 0)"));
  show(name + " stored", with_("stored[0]"));
  show(name + " others", with_("stored[i < 800 ? 0 : (i >> 4) & 7], 1"));
  show(name + " converts", with_("Number"));
}
show("the list changes", i => { const a = [1, 2, 3]; return a.map(function (x) { if (i > 1400) a.length = 1; return x + this; }.bind(i)); });
show("holes", i => (i > 1400 ? [1, , 3] : [1, 2, 3]).map(one.m.bind(one)));
show("no array", i => (i > 1400 ? new Uint8Array(2) : [1, 2]).map(one.m.bind(one)));
show("sets and maps", i => { const seen = []; new Set(list).forEach(seen.push.bind(seen)), new Map([[1, i]]).forEach(function (v) { seen.push(this, v); }.bind(3)); return seen.length + seen.slice(-2).join(); });
show("short and long", i => (i > 1450 ? [3, 1, 2, 0] : [2, 1]).sort(Number));

const set = new Set([1, 3]), map = new Map([[2, "two"]]), odd = { valueOf() { kept.push("asked"); return 4; } };
for (const name of ["map", "forEach", "filter", "some", "find", "reduce", "flatMap", "sort"]) {
  for (const text of ["set.has, set", "set.has, i > 1400 ? map : set", "set.has", "map.get, map", "set.has.bind(set)", "map.get.bind(i > 1400 ? 1 : map)", "Math.max", "Math.sqrt", "Math.pow.bind(0, 2)", "parseInt", "Array.isArray", "Number.isInteger", "Object.is", "grows.add, grows", "grows.delete.bind(grows, 1)"]) {
    const grows = new Set();
    show(name + " " + text, new Function("set", "map", "odd", "grows", `return i => [[1, 2, i > 1450 ? odd : i > 1420 ? "7" : i > 1410 ? 1n : 3].${name}(${text}), grows.size]`)(set, map, odd, grows));
  }
}
console.log(kept.length);

const each = (a, f) => { for (let i = 0; i < a.length; i++) f(a[i], i); };
const reals = [0.5, 1.5, 2.25, 3], mixed = [1, "2", 0.5, null];
show("a sum", i => { let s = 0; (i > 1400 ? mixed : reals).forEach(x => { s += x; }); return s; });
show("three of them", i => { let a = 0, b = 1, c = i; reals.forEach(x => { a += x; b *= x; c++; }); return [a, b, c]; });
show("seen on the way", i => { let s = 0; const seen = []; each(reals, x => { s += x; if (i > 1400) seen.push((() => s)()); }); return [s, seen]; });
show("left early", i => { let s = 0; try { reals.forEach((x, k) => { s += x; if (i > 1400 && k === 2) throw 1; }); } catch {} return s; });
show("changed by another", i => { let s = 0; const reset = () => { s = -1; }; reals.forEach((x, k) => { s += x; if (k === i % 7) reset(); }); return s; });
show("two scopes of a kind", i => { const make = () => { let s = i; return x => (s += x); }, [a, b] = [make(), make()]; return [reals.map(a), reals.map(b), reals.map(a)]; });
show("twice in a row", i => { const sum = k => { let s = k; reals.forEach(x => { s += x; }); return s; }; return [sum(1), sum(i), sum(0.5)]; });
show("not yet", i => { const f = x => { s += x; }; if (i > 1400) reals.forEach(f); let s = 0; reals.forEach(f); return s; });
show("in an object", i => { const acc = { sum: 0, n: 0 }; kept[0] = acc; reals.forEach(x => { acc.sum += x; acc.n++; if (i > 1450) delete acc.n; }); return acc; });
show("too large", i => { let s = 2147483000; list.forEach(x => { s += x * i; }); return s; });
