// A vm timeout stops loops and recursions made of setters.
import vm from "node:vm";
class N {
  value = null;
  constructor(n) {
    this.next = n;
  }
}
const olds = Array.from({ length: 100000 }, () => new N(null));
function set(n, v) {
  if (n.next) return 1 + set(n.next, v);
  n.value = v;
  return 0;
}
const v = {};
function loop() {
  for (let i = 0; ; i = (i + 1) % olds.length) set(olds[i], v);
}
function tree(d) {
  if (d === 0) return set(olds[7], v);
  return tree(d - 1) + tree(d - 1);
}
function tailA(i) {
  olds[i % 100000].value = v;
  return tailB(i + 1);
}
function tailB(i) {
  olds[i % 100000].value = v;
  return tailA(i + 1);
}
const c = vm.createContext({ loop, tree, tailA });
let bad = 0;
for (const src of ["loop()", "tree(60)", "for(;;) try { tailA(0) } catch {}"])
  for (let r = 0; r < 5; r++) {
    Bun.gc(true);
    try {
      new vm.Script(src).runInContext(c, { timeout: 20 });
      bad++;
    } catch (e) {
      if (e.code !== "ERR_SCRIPT_EXECUTION_TIMEOUT") {
        bad++;
        console.log("BAD", src, String(e));
      }
    }
  }
console.log(bad ? "BAD" : "ok");
