// An old object takes two values around a comparison of BigInts under a vm timeout, and keeps the first.
import vm from "node:vm";
class Holder {
  a = null;
  b = null;
}
const all = Array.from({ length: 1000 }, () => new Holder()),
  y = {};
const text = (1n << 1000000n) + BigInt(process.argv.length),
  bigger = (1n << 1000000n) + (1n << 999000n) + BigInt(process.argv.length);
let i = 0;
function scan(o, id, y, s, n) {
  let q = 0;
  for (let k = 0; k < n; k++) {
    o.a = { id };
    q += +(s === bigger);
    o.b = y;
  }
  return q;
}
function fill() {
  for (; ; i = (i + 1) % all.length) scan(all[i], i, y, text, process.argv.length - 1);
}
const context = vm.createContext({ fill }),
  script = new vm.Script("fill()");
for (let round = 0; round < 30; round++) {
  Bun.gc(true);
  try {
    script.runInContext(context, { timeout: 2 });
  } catch {}
  for (let k = 0; k < 3e6; k++) globalThis.junk = { id: -1 };
  const v = all[i].a;
  if (v && v.id !== i) {
    console.log("round " + round + ": all[" + i + "].a.id is " + v.id);
    process.exit(1);
  }
}
console.log("ok");
