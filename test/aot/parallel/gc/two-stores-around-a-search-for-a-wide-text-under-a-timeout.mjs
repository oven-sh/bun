// An old object takes two values around a search for a 16-bit text under a vm timeout, and keeps the first.
import vm from "node:vm";
class Holder {
  a = null;
  b = null;
}
const all = Array.from({ length: 1000 }, () => new Holder()),
  y = {};
const text = Buffer.from("\u0100abcdefghijklm".repeat(1 << 16), "utf16le").toString("utf16le"); // 16-bit string
let i = 0;
function scan(o, id, y, s, n) {
  let q = 0;
  for (let k = 0; k < n; k++) {
    o.a = { id };
    q += s.indexOf("\u0100\u0100bcdefghijklmnop", k);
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
