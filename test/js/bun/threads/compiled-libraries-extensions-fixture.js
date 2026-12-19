// A program of its own, in which nothing makes the stores go by name. The late fields lie in an extension.
import { edenGC } from "bun:jsc";

class Syntax {
  kind = 1;
}
function set(node, which, value) {
  if (which === 0) node.f0 = value;
  if (which === 1) node.f1 = value;
  if (which === 2) node.f2 = value;
  if (which === 3) node.f3 = value;
  if (which === 4) node.f4 = value;
  if (which === 5) node.f5 = value;
  if (which === 6) node.f6 = value;
  if (which === 7) node.f7 = value;
  if (which === 8) node.f8 = value;
  if (which === 9) node.f9 = value;
  if (which === 10) node.f10 = value;
  if (which === 11) node.f11 = value;
  if (which === 12) node.f11 = undefined;
}
const valuesOf = n => [n.f0, n.f1, n.f2, n.f3, n.f4, n.f5, n.f6, n.f7, n.f8, n.f9, n.f10, n.f11];
function check(holds, node) {
  if (!holds) throw new Error(JSON.stringify(node));
}
function make() {
  const node = new Syntax();
  for (const which of [0, 5, 10]) set(node, which, which);
  return node;
}

let current = make();
let isDone = false;
const others = [
  new Thread(() => {
    while (!isDone) {
      const node = current;
      check(node.f0 === 0 && node.f5 === 5 && node.f10 === 10, node);
    }
  }),
  new Thread(() => {
    while (!isDone) {
      const node = current;
      for (const which of [12, 8, 2]) set(node, which, which);
      check(node.f8 === 8 && node.f2 === 2 && Object.keys(node).filter(key => key === "f11").length === 1, node);
    }
  }),
];
try {
  for (let i = 0; i < 50000; i++) {
    const node = (current = make());
    for (const which of [9, 7, 12, 6, 4, 3, 1]) set(node, which, which);
    check(node.f9 + node.f7 + node.f6 + node.f4 + node.f3 + node.f1 === 30, node);
  }
} finally {
  isDone = true;
}
for (const thread of others) thread.join();

// A store of a number has no barrier of its own, and the new extension of an old object needs one.
const old = Array.from({ length: 2400 }, () => new Syntax());
Bun.gc(true);
old.forEach((node, i) => set((current = node), i % 12, i));
edenGC();
for (let i = 0; i < 20000; i++) set((current = new Syntax()), i % 12, -1);
old.forEach((node, i) => check(valuesOf(node)[i % 12] === i, node));
console.log("done");
