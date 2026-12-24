// All functions of the engine have one hash, so each lookup comes by the keys that have died.
// Most of the classes among the keys are those of built-ins, so the compiler tests for the others.
const [weak, host, garbage] = [new WeakMap(), new HTMLRewriter(), []];
// prettier-ignore
const builtIns = [Math.abs, Math.acos, Math.asin, Math.atan, Math.acosh, Math.asinh, Math.atanh, Math.atan2, Math.cbrt, Math.ceil, Math.clz32, Math.cos, Math.cosh, Math.exp, Math.expm1, Math.floor, Math.fround, Math.hypot, Math.log, Math.log10, Math.log1p, Math.log2, Math.max, Math.min, Math.pow, Math.random, Math.round, Math.sign, Math.sin, Math.sinh, Math.sqrt, Math.tan, Math.tanh, Math.trunc, Math.imul];
let sum = 0;
for (let round = 0; round < 12; round++) {
  for (let n = 0; n < 10; n++) {
    const key = n ? host.on.bind(host) : builtIns[round % builtIns.length];
    sum += weak.set(key, n).get(key) + weak.has(host.transform);
  }
  for (let n = 0; n < 20000; n++) {
    const o = new HTMLRewriter();
    ((o.read = () => o.n), (garbage[n] = [n, "a" + n]));
  }
  await new Promise(resolve => void setImmediate(resolve));
  Bun.gc(true);
  for (const f of builtIns) sum += weak.has(f);
}
console.log(sum, garbage.length);
