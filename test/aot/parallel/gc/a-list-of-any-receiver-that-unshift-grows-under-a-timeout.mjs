// A vm timeout that ends unshift() on a list that nobody knows leaves no empty place in the list.
import vm from "node:vm";
class Holder {
  view = new Int32Array(4);
  list = [null];
  constructor(id) {
    this.id = id;
    this.view[0] = id;
  }
}
function read(x) {
  return x ? x[0] : -1;
}
function unshiftTwo(list, first, second) {
  list.unshift(first, second);
}
unshiftTwo({ unshift() {} });
function wrong(o) {
  let w = 0;
  for (const x of o.list) {
    const v = read(x);
    if (v !== -1 && v !== o.id) w++;
  }
  return w;
}
function change(o, n) {
  o.list = [null];
  for (let k = 0; k < n; k++) unshiftTwo(o.list, o.view, null);
}
const all = Array.from({ length: 300 }, (_, i) => new Holder(i));
let i = 0;
function fill() {
  for (; ; i = (i + 1) % all.length) change(all[i], process.argv.length);
}
const context = vm.createContext({ fill }),
  script = new vm.Script("fill()");
let bad = 0;
for (let round = 0; round < 30; round++) {
  try {
    script.runInContext(context, { timeout: 7 });
    bad++;
  } catch (e) {
    if (e.code !== "ERR_SCRIPT_EXECUTION_TIMEOUT") throw e;
  }
  for (const o of all) bad += wrong(o);
}
console.log(bad ? "BAD " + bad : "ok");
