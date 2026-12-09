// What is read twice among many shapes, whether something is frozen, and products of limbs.
const proto = { p: 1 }, lots = () => [{ p: 2 }, { a: 1, p: 3 }, { a: 1, b: 2, p: 4 }, Object.create(proto), { q: 1 }, { a: 1, b: 2, c: 3, p: 5 }, { z: 1, p: 6 }, Object.assign(() => 0, { p: 7 }), { y: 1, x: 2, p: 8 }];
const between = ["0", "o.p = i", "t.p = i", "delete o.p", "proto.p = i", "o.other = i", "f(o)", "Object.setPrototypeOf(o, null)", "o[k] = i", "Object.assign(o, { p: i })", "Object.defineProperty(o, 'p', { value: i, configurable: true, writable: true })"];
for (const step of between) {
  const run = new Function("o", "t", "i", "proto", "f", "k", `const a = o.p; if (i > 300) ${step}; return a + ":" + o.p + ":" + (o.p && o.p);`);
  let h = 0, all = lots(), n = 0;
  for (let i = 0; i < 500; i++) {
    if (i % 50 === 0) all = lots(), (proto.p = 1);
    if (i === 450) all.push({ get p() { return ++n; }, set p(v) { n += 2; } }, new Proxy({}, { get: () => ++n }));
    const o = all[i % all.length];
    for (const c of run(o, i & 1 ? o : all[0], i, proto, it => (it.p = -i), i & 2 ? "p" : "r")) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0;
  }
  console.log(step, h);
}
let asked = 0;
const things = () => [{}, { a: 1 }, [], [1], () => 0, new Map(), new Date(0), Object.freeze({ a: 1 }), Object.seal({ a: 1 }), Object.preventExtensions({ a: 1 }), Object.preventExtensions({}), Object.freeze([1]), Object.seal([1]),
  Object.freeze(() => 0), new Uint8Array(2), Object.preventExtensions(new Uint8Array(2)), Object.seal({ get a() { return 1; } }), new Proxy({}, { isExtensible: t => (asked++, Reflect.isExtensible(t)) }), 1, "s", null, undefined, Symbol.iterator];
for (const ask of ["Object.isFrozen", "Object.isSealed", "Object.isExtensible", "Reflect.isExtensible"]) for (const usual of [2, 5, 11, 23]) {
  const run = new Function("o", "close", `const a = ${ask}(o); close(o); return "" + +a + +${ask}(o); // ${usual}`);
  let said = "";
  for (let i = 0; i < 400; i++) {
    const o = things()[i % (i < 300 ? usual : 23)];
    try { said = said.slice(-90) + run(o, i % 3 || ArrayBuffer.isView(o) ? () => {} : i & 1 ? Object.freeze : Object.preventExtensions); } catch (e) { said += "!"; }
  }
  console.log(ask, usual, said, asked);
}
for (const [bits, late] of [[26, 0], [26, 2 ** 31 - 1], [26, -5], [24, -(2 ** 26)], [15, 2 ** 30], [27, 0], [30, 0], [26, 0.5], [26, undefined]]) {
  const mul = new Function("a", "b", `let carry = 0, low = 0, zeros = 0; for (let i = 0; i < a.length; i++) { const x = a[i] | 0, y = b[i] | 0, r = x * y + low; carry += (r / 0x4000000) | 0; low = r & 0x3ffffff; if (1 / (x * y) < 0) zeros++; } return carry + "," + low + "," + zeros; // ${bits} ${late}`);
  let s = 7, h = 0;
  const limbs = () => Array.from({ length: 12 }, () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> (32 - bits));
  for (let i = 0; i < 300; i++) {
    const [a, b] = [limbs(), limbs()];
    if (i > 250) (a[i % 12] = late), (b[(i >> 1) % 12] = i & 1 ? 0 : late);
    for (const c of mul(a, b)) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0;
  }
  console.log(bits, late, h);
}
