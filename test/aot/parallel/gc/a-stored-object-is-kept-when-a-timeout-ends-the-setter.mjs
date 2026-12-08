// An old object keeps what it was given when a vm timeout ends the function that stored it.
import vm from "node:vm";
class Node {
  value = null;
  constructor(next) {
    this.next = next;
  }
}
function setLast(node, value) {
  if (node.next) return 1 + setLast(node.next, value);
  node.value = value;
  return 0;
}
const last = Array.from({ length: 200000 }, () => new Node(null));
const lists = last.map(n => new Node(new Node(new Node(n))));
let i = 0;
function fill() {
  for (;;) {
    setLast(lists[i], { id: i });
    i = (i + 7919) % lists.length;
  }
}
const context = vm.createContext({ fill }),
  script = new vm.Script("fill()");
for (let round = 0; round < 100; round++) {
  Bun.gc(true);
  try {
    script.runInContext(context, { timeout: 1 });
  } catch {}
  for (let k = 0; k < 3e6; k++) globalThis.junk = { id: -1 };
  const v = last[i].value;
  if (v && v.id !== i) {
    console.log("round " + round + ": last[" + i + "].value.id is " + v.id);
    process.exit(1);
  }
}
console.log("ok");
