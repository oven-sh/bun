// Packed lists that are gone over, pushed to and popped from, and the iterators of typed arrays.
let serial = 0;
const hash = s => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; };
const show = v => JSON.stringify(v, (_, x) => (x === undefined ? "u" : Object.is(x, -0) ? "-0" : typeof x === "number" && !isFinite(x) ? "" + x : typeof x === "bigint" ? x + "n" : x));
const fresh = (names, body) => new Function(names, `/* ${"-".repeat(++serial)} */ ${body}`);
const maker = () => fresh("n", "const a = new Array(n); for (let i = 0; i < n; i++) a[i] = i & 1 ? i : i + 0.5; return a;");
const user = () => fresh("a", "let s = 0; for (let r = 0; r < 40; r++) for (let i = 0; i < a.length; i++) s += a[i] * 0.5; return s;");

const walks = [
  "for (const v of a) s += v, at(k++)", "for (const v of a.values()) s += v, at(k++)", "for (const i of a.keys()) s += i, at(k++)",
  "for (const [i, v] of a.entries()) s += i * v, at(k++)", "for (const e of a.entries()) out.push(e), at(k++)", "for (const v of a) { if (v > 4) break; s += v; at(k++); }",
  "for (const v of a) for (const w of a) s += v * w, at(k++)", "for (const [i, v] of a.entries()) for (const j of a.keys()) s += v * j - i, at(k++)",
  "for (const v of a) out.push(v), at(k++)", "for (const [x] of a) s += x", "for (const [x, y] of a.keys()) s += x", "for (const [i] of a.entries()) s += i, at(k++)",
  "const it = a.values(); for (const v of it) { s += v; at(k++); if (k === 3) break; } out.push([...it])",
  "const it = a[Symbol.iterator](); for (let n = it.next(); !n.done; n = it.next()) s += n.value, at(k++)",
  "for (const v of (function* () { for (const v of a) yield v * 2; })()) s += v, at(k++)", "for (const v of (function* () { yield* a; })()) s += v, at(k++)",
  "try { for (const v of a) { s += v; at(k++); if (k === 5) throw v; } } catch (e) { out.push(e.name ?? e); }", "for (const v of a) out.push(() => v), at(k++); s = out.map(f => f()).join()",
  "for (let i = 0; i < 6; i++) out.push(a.push(i + 0.25)), at(k++); for (let i = 0; i < 6; i++) s += a.pop()", "for (let i = 0; i < 6; i++) a.push(i), at(k++); a.length = 8",
  "for (let i = 0; i < 12; i++) out.push(a.pop()), at(k++); for (let i = 0; i < 8; i++) a.push(i + 0.5)", "for (let i = 0; i < 4; i++) { const p = a[7], q = a.pop(); a.push(q + 1); s += p + a[7] + a.length; at(k++); }",
  "for (let i = 0; i < 6; i++) s += a.at(-1) + a.at(2) + a.at(i) + a.at(-1 - i), at(k++)", "for (let i = 0; i < 6; i++) out.push(a.at(-9), a.at(8), a.at(i - 3)), at(k++)",
  "for (let i = 0; i < 6; i++) a.push(odd[i]), at(k++); out.push(a.slice(8)); a.length = 8", "for (let i = 0; i < 3; i++) a.push(i, 0.5), at(k++); a.length = 8",
  "for (const v of a) { if (a.length < 12) a.push(v + 1); s += v; at(k++); } a.length = 8", "for (const v of a) s += v + a.pop(), at(k++); for (let i = a.length; i < 8; i++) a.push(0.75)",
  "for (let i = 0; i < 40; i++) { a.push(i / 4); for (let j = 0; j < a.length; j += 7) s += a[j]; at(k++); } a.length = 8",
];
const deeds = [
  "", "a[1] = 'x'", "a.push('y')", "a.length = 2", "a.length = 0", "a.length = 11", "delete a[5]", "Object.freeze(a)", "Object.seal(a)", "Object.preventExtensions(a)",
  "Object.defineProperty(a, 'length', { writable: false })", "Object.defineProperty(a, 4, { get: () => 40, configurable: true })", "a.more = 1", "a[Symbol.iterator] = function* () { yield 1; }",
  "a.push = () => -1", "a.reverse()", "a.shift()", "a.unshift(0.5)", "a[3] = NaN", "a[3] = -0", "throw new RangeError()",
];
const odd = [NaN, -0, 1e300, -Infinity, 3, new Float64Array(new BigUint64Array([0xfff8000000001234n]).buffer)[0]];
const run = (walk, a, at) => { const out = []; try { return show([walk(a, at, out, odd), out, Array.from(a)]); } catch (e) { return e.name + show([out, Array.from(a)]); } };
for (const what of walks) {
  const all = [];
  for (const deed of deeds) {
    const [make, sum, walk, spoil] = [maker(), user(), fresh("a, at, out, odd", `let s = 0, k = 0; ${what}; return s;`), fresh("a", deed)];
    const lists = [0, 1, 2].map(() => make(8));
    for (let r = 0; r < 30; r++) sum(lists[r % 3]), all.push(run(walk, lists[r % 3], () => {}));
    for (const [n, a] of lists.entries()) all.push(run(walk, a, k => k === 2 * n && spoil(a)), run(walk, a, () => {}), run(walk, make(8), () => {}), run(walk, [1, 2.5, "z"], () => {}));
  }
  console.log(what.slice(0, 60), hash(all.join()));
}

const kinds = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, BigInt64Array];
const cuts = ["", "a.buffer.transfer()", "a.buffer.resizable && a.buffer.resize(a.byteOffset + 2 * a.BYTES_PER_ELEMENT)", "a.buffer.resizable && a.buffer.resize(0)", "a.buffer.resizable && a.buffer.resize(160)", "a.fill(a[1])", "throw new RangeError()"];
for (const what of walks.slice(0, 18)) {
  const all = [];
  for (const [n, Kind] of kinds.entries()) for (const cut of cuts) {
    const [walk, spoil, sort] = [fresh("a, at, out", `let s = Kind0, k = 0; ${what}; return s;`.replace("Kind0", Kind === BigInt64Array ? "''" : "0")), fresh("a", cut), (n + cut.length) % 4];
    const make = () => {
      const buffer = sort < 2 ? new ArrayBuffer(96) : new ArrayBuffer(96, { maxByteLength: 160 }), a = sort === 3 ? new Kind(buffer, 8) : sort === 0 ? new Kind(8) : new Kind(buffer, 16, 8);
      for (let i = 0; i < a.length; i++) a[i] = Kind === BigInt64Array ? BigInt(i) : i * 1.5 - 2;
      return a;
    };
    const tried = (a, at) => { const out = []; try { return show([walk(a, at, out), out.length, out.at(-1)]); } catch (e) { return e.name + out.length; } };
    const kept = make();
    for (let r = 0; r < 24; r++) all.push(tried(kept, () => {}));
    for (const when of [0, 3, 7]) { const a = make(); all.push(tried(a, k => k === when && spoil(a)), tried(a, () => {})); }
    all.push(tried(new Kind(0), () => {}), tried([1, 2], () => {}));
  }
  console.log("typed", what.slice(0, 54), hash(all.join()));
}

const proto = Object.getPrototypeOf([].values()), next = proto.next, [make, sum] = [maker(), user()], a = make(8), t = Float32Array.from(a);
const late = () => { let s = 0; for (const v of a) s += v; for (const [i, v] of a.entries()) s += i * v; for (const i of t.keys()) s += i; for (const v of t.values()) s += v; return s; };
let total = 0;
for (let r = 0; r < 200; r++) total += sum(a) + late();
let calls = 0;
proto.next = function () { return calls++, next.call(this); };
console.log(total, late(), calls);
proto.next = next;
proto.return = function () { return calls++, {}; };
for (let r = 0; r < 200; r++) for (const v of t.values()) if (v > 2) break;
console.log(late(), calls);
delete proto.return;
const grow = () => { let s = 0; for (let i = 0; i < 4; i++) s += a.push(i + 0.5); for (let i = 0; i < 4; i++) s += a.pop(); return s + a.at(-1); };
for (let r = 0; r < 200; r++) total += sum(a) + grow();
Object.defineProperty(Array.prototype, 9, { set(v) { calls += v; }, get: () => 90 });
console.log(total, grow(), calls, show(a));
