// set, copyWithin and of in place, and patterns that take typed arrays apart
let serial = 0;
const make = (names, body) => new Function(`/* ${++serial} */ return (${names}) => { ${body} }`)();
const text = v => (Object.is(v, -0) ? "-0" : String(v));
const attempt = f => { try { return text(f()); } catch (e) { return e.name; } };
const sum = all => all.join().split("").reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 0);
const kinds = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float16Array, Float32Array, Float64Array];
const sorts = {
  whole: K => K.from({ length: 8 }, (_, i) => i + 1), part: K => K.from({ length: 12 }, (_, i) => i + 1).subarray(2, 10), short: K => K.of(1, 2), none: K => new K(0),
  gone: K => { const a = new K(8); a.buffer.transfer(); return a; }, follows: K => new K(new ArrayBuffer(8 * K.BYTES_PER_ELEMENT, { maxByteLength: 128 })),
  out: K => { const b = new ArrayBuffer(64, { maxByteLength: 128 }), a = new K(b, 8, 4); b.resize(8); return a; }, shared: K => new K(new SharedArrayBuffer(64)),
  list: () => [1, 2, 3, 4, 5, 6, 7, 8], big: () => new BigInt64Array(8), own: K => Object.assign(new K(8), { *[Symbol.iterator]() { yield* [7, 7]; } }),
};
const shown = a => attempt(() => Array.from({ length: 9 }, (_, i) => text(a[i])).join());
const bodies = {
  set: "a.set(b, p); return a[0];",
  setAlone: "const was = a[1]; a.set(b); return was + ' ' + a[1];",
  setItself: "a.set(a.subarray(0, 4), p); return a[1];",
  setOther: "a.set(new Uint8Array(a.buffer, 1, 3), p); return a[1];",
  setList: "const was = a[2]; a.set([x, p, 300.5, -1], p); return was + ' ' + a[2];",
  setOne: "a.set([x]); return a[0];",
  setHoles: "a.set([x, , 2], p); return a[0];",
  within: "const was = a[2]; return (a.copyWithin(p, q, r) === a) + ' ' + was + ' ' + a[2];",
  withinTwo: "a.copyWithin(p, q); return a[3];",
  looped: "let t = 0; for (let i = 0; i < 4; i++) { t += a[0]; a.copyWithin(0, 1); a.set(b.subarray(0, 1), i + p); t += a[i]; } return t;",
  pattern: "const [u, v, w] = a; return u + ' ' + v + ' ' + w;",
  skips: "let u, w; [u, , w] = a; return u + ' ' + w;",
  empty: "const [] = a; return 1;",
  swaps: "[a, b] = [b, a]; const [u] = a, [, v] = b; return u + ' ' + v;",
};
for (const [name, body] of Object.entries(bodies)) {
  const seen = [];
  for (const K of kinds) for (const first of ["whole", "part"]) {
    const f = make("a, b, p, q, r, x", body);
    for (let n = 0; n < 50; n++) f(sorts[first](K), sorts.short(K), n & 1, 2, 5, n);
    for (const a of Object.values(sorts)) for (const b of [sorts.short(K), sorts.none(K), sorts.part(K), sorts.gone(K), Float64Array.of(1.5, -3), sorts.big(), [4, 5]]) {
      const it = a(K);
      seen.push(attempt(() => f(it, b, 1, 2, 5, 9.5)), shown(it));
    }
    for (const [p, q, r] of [[-1, 0, 3], [4, 0, 8], [5, -3, -1], [7, 0, 9], [8, 0, 1], [2 ** 31 - 1, 0, 1], [-(2 ** 31), 1, 2 ** 31 - 1], [0, 5, 2], [1.5, 0, 2], ["1", 0, 2]]) {
      for (const x of [3, -0, NaN, "4", null]) {
        const it = sorts[first](K);
        seen.push(attempt(() => f(it, sorts.short(K), p, q, r, x)), shown(it));
      }
    }
  }
  console.log(name, sum(seen));
}
for (const K of [...kinds, BigInt64Array, Array]) {
  const of = make("x, y", `const v = ${K.name}.of(x, y, 3), [p, q, r, s] = v, [t] = v; return [p, q, r, s, t, v.length].join();`);
  const wrong = make("x", `return Array.of.call(${K.name}, x).length;`), kept = make("x", `return ${K.name}.of(x, 300.5);`);
  for (let n = 0; n < 60; n++) attempt(() => of(n, 1.5)), attempt(() => wrong(n)), attempt(() => kept(n));
  console.log(K.name, [1, 300, -1.5, "2", 2n, NaN].map(x => attempt(() => of(x, x))).join(" "), attempt(() => wrong(1)), attempt(() => kept(-1)));
}
const apart = x => { const [p, q] = Float32Array.of(x, 2); return p + q; }, given = a => { const [p, q] = a; return p + q; };
for (let n = 0; n < 200; n++) apart(n), given(new Float32Array(2));
Float32Array.prototype[Symbol.iterator] = function* () { yield* [40, 2]; };
console.log("replaced", apart(1), given(new Float32Array(2)));
delete Float32Array.prototype[Symbol.iterator];

const lists = [...kinds.map(K => () => sorts.whole(K)), ...kinds.map(K => () => sorts.part(K)), () => [1, 2, 3, 4, 5, 6, 7, 8], () => [1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 8.5]];
const strange = [...["gone", "follows", "out", "shared", "none", "short"].map(it => () => sorts[it](Int16Array)), sorts.big, () => [1, , 3], () => [1, "2", null], () => "123", () => ({ length: 2, 0: 5, 1: 6 }),
  () => Object.defineProperty(new Int8Array(4), "length", { value: 2 }), () => Object.freeze([1, 2]), () => new Proxy([1, 2], {}), () => null];
const anyKind = {
  sums: "let t = 0; for (let i = 0; i < a.length; i++) t += a[i]; return t;",
  fills: "for (let i = 0; i < a.length; i++) a[i] = x * i; return a[1];",
  both: "for (let i = 1; i < a.length; i++) a[i] = a[i - 1] + x; return a[a.length - 1];",
  beyond: "a[p] = x; return a[p] + ' ' + a.length;",
  spoils: "let t = 0; for (let i = 0; i < a.length; i++) { t += a[i]; if (i === p) act(a); } return t;",
};
for (const [name, body] of Object.entries(anyKind)) for (const some of [lists, lists.slice(0, 20), lists.filter((_, i) => i % 10 !== 7)]) {
  const f = make("a, x, p, act", body), seen = [];
  for (let n = 0; n < 12; n++) for (const it of some) f(it(), n, 3, () => {});
  for (const it of some) for (const x of [1, -1.5, 300.5, 2 ** 31, 2 ** 32 + 5, 1e300, -0, NaN, Infinity]) { const a = it(); seen.push(attempt(() => f(a, x, 2, () => {})), shown(a)); }
  for (const it of [...some, ...strange]) for (const p of [1, 8, -1]) for (const act of [() => {}, a => a.buffer?.transfer(), a => (a.length = 1), a => Object.defineProperty(a, "length", { value: 3 })]) {
    const a = it();
    seen.push(attempt(() => f(a, 2, p, act)), shown(a));
  }
  console.log(name, some.length, sum(seen));
}

const byName = {
  sums: "let t = 0; for (const i in a) t += a[i]; return t;",
  names: "let t = ''; for (const i in a) t += i + typeof i + a[i]; return t;",
  adds: "let t = ''; for (const i in a) t += i + 1; return t;",
  other: "let t = ''; for (const i in a) { b[i] = a[i]; t += b[i]; } return t + Object.keys(b);",
  changes: "let t = ''; for (const i in a) { t += i; if (i === '1') act(a); t += a[i]; } return t;",
  leaves: "for (const i in a) if (a[i] > 2) return i; return 'none';",
  made: "let t = ''; for (let i = -1; i < 3; i++) { t += a['' + i]; b[String(i)] = i; } return t + Object.keys(b);",
};
const walked = [() => [1, 2, 3, 4], () => [1.5, 2.5, 3.5], () => [], () => [1, , 3], () => Object.assign([1, 2], { x: 7 }), () => ({ 1: 5, a: 6 }), () => "ab", () => Int8Array.of(1, 2, 3), () => null, () => Object.freeze([1, 2, 3]), () => new (class extends Array {})(1, 2, 3)];
const acts = [() => {}, a => a.pop(), a => a.push(9), a => delete a[2], a => (a.length = 0), a => (a.y = 1), a => (a[1] = "s"), a => a.shift()];
for (const round of ["plain", "inherited"]) {
  for (const [name, body] of Object.entries(byName)) {
    const f = (byName[name] = round === "plain" ? make("a, b, act", body) : body), seen = [];
    for (let n = 0; n < 80; n++) f(walked[n & 1](), [0, 0, 0, 0], acts[0]);
    for (const it of walked) for (const act of acts) for (const b of [[], {}, new Uint8Array(2)]) seen.push(attempt(() => f(it(), b, act)));
    console.log(round, name, sum(seen));
  }
  Array.prototype.extra = 3;
}
delete Array.prototype.extra;
