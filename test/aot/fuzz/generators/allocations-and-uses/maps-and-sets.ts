// Maps and sets allocated in every way, crossed with every use. One small program per pair, in three forms: directly,
// as a parameter, stored.
export function programs(typed = false) {
  const made: { name: string; file: string; text: string }[] = [];
  const births: Record<string, string> = {
    mapEmpty: "new Map()",
    mapStrings: 'new Map([["a", 1], ["b", 2], ["c", 3]])',
    mapNumbers: 'new Map([[1, "x"], [2, "y"], [3, "z"]])',
    mapDoubles: 'new Map([[1.5, "x"], [-0, "zero"], [NaN, "nan"]])',
    mapObjects: '(() => { const k = { id: 1 }; const m = new Map([[k, "v"]]); m.key = k; return m; })()',
    mapMixed: 'new Map([["1", "s"], [1, "n"], [true, "b"], [null, "null"], [undefined, "u"], [1n, "big"]])',
    mapSymbols: 'new Map([[Symbol.iterator, 1], [Symbol.for("a"), 2]])',
    mapOfMaps: 'new Map([["a", new Map([["b", 1]])]])',
    mapFromEntries: "new Map(Object.entries({ a: 1, b: 2, c: 3 }))",
    mapFromMap: 'new Map(new Map([["a", 1], ["b", 2]]))',
    mapFromGenerator: 'new Map((function* () { yield ["a", 1]; yield ["b", 2]; })())',
    mapSetLater: '(() => { const m = new Map(); m.set("a", 1).set("b", 2).set("c", 3); return m; })()',
    mapLarge:
      '(() => { const m = new Map(); for (let i = 0; i < 500; i++) m.set("k" + i, i); m.set("a", 1); return m; })()',
    mapLargeNumbers: "(() => { const m = new Map(); for (let i = 0; i < 500; i++) m.set(i, i * 2); return m; })()",
    mapDeleted: '(() => { const m = new Map([["a", 1], ["b", 2], ["c", 3]]); m.delete("b"); return m; })()',
    mapCleared: '(() => { const m = new Map([["a", 1]]); m.clear(); m.set("c", 3); return m; })()',
    mapRopes:
      '(() => { const m = new Map(); for (const p of ["a", "b"]) m.set(p + "x", p); m.set("a", 1); return m; })()',
    mapSubclass: 'new (class M extends Map { extra() { return this.size; } })([["a", 1]])',
    mapGrouped: 'Map.groupBy(["a", "b", "ab"], s => s.length)',
    mapFrozen: 'Object.freeze(new Map([["a", 1]]))',
    setEmpty: "new Set()",
    setStrings: 'new Set(["a", "b", "c"])',
    setNumbers: "new Set([1, 2, 3])",
    setDoubles: "new Set([1.5, -0, NaN, NaN])",
    setObjects: "(() => { const k = { id: 1 }; const s = new Set([k, {}]); s.key = k; return s; })()",
    setMixed: 'new Set(["1", 1, true, null, undefined, 1n])',
    setFromString: 'new Set("aabbc")',
    setFromSet: 'new Set(new Set(["a", "b"]))',
    setAddLater: '(() => { const s = new Set(); s.add("a").add("b").add("a"); return s; })()',
    setLarge: '(() => { const s = new Set(); for (let i = 0; i < 500; i++) s.add("k" + i); s.add("a"); return s; })()',
    setDeleted: '(() => { const s = new Set(["a", "b", "c"]); s.delete("b"); return s; })()',
    setSubclass: 'new (class S extends Set {})(["a"])',
    setUnion: 'new Set(["a"]).union(new Set(["b"]))',
    weakMap: "(() => { const k = {}; const m = new WeakMap([[k, 1]]); m.key = k; return m; })()",
    weakSet: "(() => { const k = {}; const s = new WeakSet([k]); s.key = k; return s; })()",
  };
  const uses: Record<string, string> = {
    size: "C.size",
    getA: 'C.get("a")',
    getBuilt: 'C.get(["a"].join(""))',
    getOne: "C.get(1)",
    getOneString: 'C.get("1")',
    getDouble: "C.get(1.0)",
    getNaN: "C.get(NaN)",
    getZero: "C.get(0)",
    getMissing: 'C.get("zz")',
    getKey: "C.get(C.key)",
    getUndefined: "C.get(undefined)",
    getNone: "C.get()",
    hasA: 'C.has("a")',
    hasBuilt: 'C.has("x".replace("x", "a"))',
    hasOne: "C.has(1)",
    hasNaN: "C.has(NaN)",
    hasMinusZero: "C.has(-0)",
    hasKey: "C.has(C.key)",
    hasOther: "C.has({})",
    hasNull: "C.has(null)",
    setNew: '(() => { const c = C; c.set("n", 9); return [c.size, c.get("n")]; })()',
    setOld: '(() => { const c = C; c.set("a", 9); return [c.size, c.get("a")]; })()',
    setReturns: '(() => { const c = C; return c.set("n", 1) === c; })()',
    addNew: '(() => { const c = C; c.add("n"); return [c.size, c.has("n")]; })()',
    addOld: '(() => { const c = C; c.add("a"); return c.size; })()',
    deleteA: '(() => { const c = C; return [c.delete("a"), c.size, c.has("a")]; })()',
    deleteMissing: 'C.delete("zz")',
    clear: "(() => { const c = C; c.clear(); return c.size; })()",
    keys: "[...C.keys()]",
    values: "[...C.values()]",
    entries: "[...C.entries()]",
    spread: "[...C]",
    from: "Array.from(C)",
    fromMapped: "Array.from(C, x => typeof x)",
    forOf:
      '(() => { let t = ""; for (const x of C) t += String(Array.isArray(x) ? x.map(String).join("=") : x) + "|"; return t; })()',
    forOfPattern: '(() => { let t = ""; for (const [k, v] of C) t += String(k) + "=" + String(v) + "|"; return t; })()',
    forEach:
      '(() => { let t = ""; C.forEach((v, k, c) => { t += String(k) + "=" + String(v) + (c.size) + "|"; }); return t; })()',
    firstKey: "C.keys().next()",
    firstEntry: "C.entries().next().value",
    iteratorDone: "(() => { const i = C.values(); let n = 0; while (!i.next().done) n++; return [n, i.next()]; })()",
    deleteWhile:
      "(() => { const c = C; let n = 0; for (const x of c.keys()) { c.delete(x); n++; } return [n, c.size]; })()",
    addWhile:
      '(() => { const c = C; let n = 0; for (const x of c.keys()) { if (n++ < 3) (c.set ? c.set("w" + n, n) : c.add("w" + n)); } return [n, c.size]; })()',
    objectFrom: "Object.fromEntries(C)",
    stringify: "JSON.stringify(C)",
    stringifySpread: "JSON.stringify([...C])",
    tag: "Object.prototype.toString.call(C)",
    typeOf: "typeof C",
    instanceMap: "C instanceof Map",
    instanceSet: "C instanceof Set",
    keysOf: "Object.keys(C)",
    clone: "(() => { const c = structuredClone(C); return [c.size, Object.prototype.toString.call(c)]; })()",
    copy: "new Map(C).size",
    copySet: "new Set(C).size",
    sizeStore: '(() => { "use strict"; const c = C; c.size = 9; return c.size; })()',
    property: "(() => { const c = C; c.extraProperty = 1; return [c.extraProperty, c.size]; })()",
    union: '[...C.union(new Set(["q"]))]',
    intersection: '[...C.intersection(new Set(["a", 1]))]',
    isSubset: 'C.isSubsetOf(new Set(["a", "b", "c", 1, 2, 3]))',
    borrowedGet: 'Map.prototype.get.call(C, "a")',
    borrowedHas: 'Set.prototype.has.call(C, "a")',
    borrowedSize: 'Object.getOwnPropertyDescriptor(Map.prototype, "size").get.call(C)',
    getOrInsert: "typeof C.getOrInsert",
    manyGets:
      '(() => { const c = C; let n = 0; for (let i = 0; i < 300; i++) if (c.has("k" + i) || c.has(i)) n++; return n; })()',
    sortKeys: "[...C.keys()].map(String).sort()",
    reduce: '[...C.values()].reduce((a, v) => a + String(v), "")',
    inspect: 'require("node:util").inspect(C).length > 0',
  };
  const head = `function show(v, depth = 0) { if (v === null) return "null"; if (Array.isArray(v)) { if (depth > 3) return "[..]"; let t = "["; for (let i = 0; i < v.length && i < 30; i++) t += (i ? "," : "") + (i in v ? show(v[i], depth + 1) : "hole"); return t + "]#" + v.length; } if (typeof v === "object") { if (v instanceof Map || v instanceof Set) return Object.prototype.toString.call(v) + v.size; if (depth > 3) return "{..}"; let t = "{"; for (const k of Object.keys(v).slice(0, 30)) t += k + ":" + show(v[k], depth + 1) + ","; return t + "}"; } if (typeof v === "function") return "function"; if (typeof v === "symbol") return String(v); if (typeof v === "number" && v === 0) return "number:" + (1 / v < 0 ? "-0" : "0"); return typeof v + ":" + String(v); }\n`;
  for (const [b, birth] of Object.entries(births))
    for (const [u, use] of Object.entries(uses)) {
      const text =
        head +
        `try { console.log("direct", show(${use.replace(/\bC\b/g, () => "(" + birth + ")")})); } catch (e) { console.log("direct threw", e && e.name); }\n` +
        `function use(C) { return ${use}; }\nfor (let round = 0; round < 3; round++) { try { console.log("parameter", show(use(${birth}))); } catch (e) { console.log("parameter threw", e && e.name); } }\n` +
        `const kept = ${birth};\ntry { console.log("kept", show(${use.replace(/\bC\b/g, "kept")})); } catch (e) { console.log("kept threw", e && e.name); }\nconsole.log("end");\n`;
      made.push({ name: `${b}-${u}`, file: "program.mjs", text });
    }
  return made;
}
