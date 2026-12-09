// Built-in functions on arrays that may hold their numbers as doubles.
const isLate = process.env.DOUGH_PROFILE === undefined;
function doubles(n) {
  const a = [];
  for (let i = 0; i < n; i++) a.push(i + 0.25);
  return a;
}
function show(name, f) {
  let text = "";
  for (let r = 0; r < 120; r++) text = String(f(r, r > 110 && isLate));
  console.log(name, text);
}
show("push, pop", (r, late) => { const a = doubles(5); a.push(late ? "x" : 1.5); a.push(2, 3); return [a.pop(), a.pop(), a.pop(), a.length, doubles(0).pop(), a]; });
show("frozen", (r, late) => { const a = doubles(3); if (late) Object.freeze(a); try { a.push(0.5); a.pop(); a.length = 1; } catch (e) { return e.name + a; } return a; });
show("length", (r, late) => { const a = doubles(6); a.length = late ? 9 : 2; a.push(0.5); return [a.length, a, 3 in a]; });
show("copies", (r, late) => { const a = doubles(4); if (late) a.length = 6; return [a.toReversed(), a.with(1, 9), a.with(-1, "x"), a.toSpliced(1, 2, 5, 6, 7), a.concat(a, 1, [2]), [a, [a]].flat(2), [a, a].flat()].join("|"); });
show("holes", () => { const a = [1, , 3, , ]; return [a.toReversed(), a.with(0, 2), a.toSpliced(0, 1), a.toSpliced(4, 0, 1), 1 in a.with(0, 2), 0 in a.toReversed(), [a].flat()].join("|"); });
show("changed meanwhile", () => { const a = doubles(4), b = [1, 2, 3, 4]; return [a.with({ valueOf: () => ((a.length = 1), 2) }, 0.5), b.with({ valueOf: () => ((b.length = 1), 2) }, 5), b.lastIndexOf(1, { valueOf: () => (b.push(1), 9) })].join("|"); });
show("apply", (r, late) => { const a = doubles(5); if (late) a.length = 7; return [Math.max.apply(null, a), Reflect.construct(Array, a).length, Math.min.apply(null, new Float32Array(a)), String.fromCharCode.apply(null, new Uint16Array([65, 66]))]; });
const kinds = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float16Array, Float32Array, Float64Array];
const odd = [-0.5, 300.5, -129, 65537.75, 4294967295, -2147483649, NaN, Infinity, -0, 1e21];
for (const from of kinds) console.log(from.name, kinds.map(to => new to(new from(odd)).join()).join("|"), [...new from(odd)].join(), Array.from(new from(odd).subarray(3)).join());
show("into typed", (r, late) => { const a = doubles(700); if (late) a.length = 702; return kinds.map(k => { const t = new k(710); t.set(a, 3); return [t[3], t[600], t[702], t[704], new k(a).at(-1), k.from(a).length]; }).join("|"); });
show("own iterator", (r, late) => { const a = doubles(3); if (late) a[Symbol.iterator] = function* () { yield 9; }; return [new Float64Array(a), Int8Array.from(a)].join("|"); });
const o = {}, mixed = Array.from({ length: 70 }, (_, i) => [i, i + 0.5, o, null, undefined, true, "s" + i, 5n, NaN, -0][i % 10]);
show("last", () => [10, 61.5, o, null, undefined, true, "s6", 5n, NaN, 0, 77].map(v => [mixed.lastIndexOf(v), mixed.lastIndexOf(v, 33), mixed.lastIndexOf(v, -60), mixed.lastIndexOf(v, -99)].join()).join("|"));
for (const k of kinds) { const t = new k(150).map((_, i) => i % 50); console.log(k.name, [0, 49, 7, 50].map(v => [t.lastIndexOf(v), t.lastIndexOf(v, 99), t.subarray(3, 140).lastIndexOf(v), t.indexOf(v, 60)].join()).join("|")); }
console.log(new Uint8Array(101).map((_, i) => i * 37).sort().join(), new Int8Array(64).map((_, i) => i * 91).sort().join(), new Uint8Array(40).fill(3).sort().join(""));
const tagged = Object.assign(doubles(3), { [Symbol.for("a")]: 1 }), typed = Object.assign(new Uint8Array(3), { [Symbol.for("b")]: 1 });
console.log(Object.getOwnPropertySymbols(tagged).map(String), Object.getOwnPropertySymbols(typed).map(String), Object.getOwnPropertySymbols("x").length);
console.log([[3, 4, 12], [0, 0, 0], [NaN, Infinity, 1], [NaN, 1, 1], [1e200, 1e200, 1], [3e-200, 4e-200, 0], [-2, 3, -6]].map(a => Math.hypot(...a).toPrecision(14)).join());
console.log([[2, 10], [-3, 5], [0, 0], [NaN, 0], [NaN, 3], [Infinity, 2], [-Infinity, 3], [-0, 3], [10, 308], [10, 309], [0.5, 1000]].map(([x, y]) => Object.is(x ** y, -0) ? "-0" : (x ** y).toPrecision(12)).join());
function grow(n) { const b = []; for (let i = 0; i < n; i++) b[i] = i; return b; }
show("grown", (r, late) => { const b = grow(late ? 40 : 5); return [b.length, b.at(-1)]; });
