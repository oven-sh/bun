// An old object keeps what it was given when the stack overflows.
class Node {
  value = null;
  next = null;
}
function setLast(node, value) {
  if (node.next) return 1 + setLast(node.next, value);
  node.value = value;
  return 0;
}
const nodes = Array.from({ length: 400000 }, () => new Node());
if (process.env.X) nodes[0].next = nodes[1];
let i = 0;
function deep(a) {
  const r = setLast(nodes[i], { id: i });
  i++;
  return r + deep(a + 1) + a;
}
for (let round = 0; round < 20; round++) {
  Bun.gc(true);
  i = 0;
  try {
    deep(round);
  } catch {}
  let junk;
  for (let k = 0; k < 3e6; k++) junk = globalThis.junk = { id: -1 };
  const v = nodes[i].value;
  if (v && v.id !== i) {
    console.log("round", round, "nodes[" + i + "].value.id is", v.id);
    process.exit(1);
  }
}
console.log("ok");
