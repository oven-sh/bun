// The build defines CASE. Each case is a program of its own, so that the compiler knows the receivers and would access their
// slots in line if it did not expect the change. An access in line tests the object and uses it in two steps.
const unknown = value => Object.assign(structuredClone(JSON.parse("{}")), { value })[JSON.parse('"value"')];

// Changes one new object after another, at varying moments, while two threads keep using the newest.
function race(make, use, change, holds) {
  let current = make();
  let isDone = false;
  const running = new Int32Array(new SharedArrayBuffer(4));
  const keepUsing = () => {
    Atomics.add(running, 0, 1);
    while (!isDone) use(current);
  };
  const threads = [new Thread(keepUsing), new Thread(keepUsing)];
  const objects = [];
  const seen = [];
  try {
    while (Atomics.load(running, 0) < 2);
    for (let i = 0; i < 50000; i++) {
      const object = (current = make());
      for (let spins = (i * 37) & 1023; spins; spins--) Atomics.load(running, 0);
      seen.push(change(object));
      objects.push(object);
    }
  } finally {
    isDone = true;
  }
  for (const thread of threads) thread.join();
  console.log("broken:", objects.filter((object, i) => !holds(object, seen[i])).length);
}

// Skips an object that has refused a store, since each error takes longer than many turns.
const untilRefused = store => object => {
  try {
    if (Object.isExtensible(object)) for (let i = 0; i < 8; i++) store(object);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
  }
};

class Node {
  constructor() {
    this.type = "File";
    this.parent = root;
  }
}
const root = { type: "Root" };
const listsParentIfItHasOne = node => Object.keys(node).join() === (node.parent ? "type,parent" : "type");
const storeParent = node => void (node.parent = root);
function readParent(node) {
  const { parent } = node;
  if (parent !== undefined && parent.type !== "Root") throw new Error("read an empty slot");
}
const box = unknown({ key: "parent", node: null });
const hide = object => ((box.node = object), box.node);

if (CASE === "deleteByNameAndStore") {
  race(
    () => new Node(),
    storeParent,
    node => delete hide(node).parent,
    listsParentIfItHasOne,
  );
} else if (CASE === "deleteByNameAndRead") {
  race(
    () => new Node(),
    readParent,
    node => delete hide(node).parent,
    node => !("parent" in node),
  );
} else if (CASE === "deleteByKeyAndStore") {
  race(
    () => ({ type: "File", parent: root }),
    storeParent,
    node => delete hide(node)[box.key],
    listsParentIfItHasOne,
  );
} else if (CASE === "deleteByKeyAndRead") {
  race(
    () => ({ type: "File", parent: root }),
    readParent,
    node => delete hide(node)[box.key],
    node => !("parent" in node),
  );
} else if (CASE === "freezeLiteral") {
  race(
    () => ({ turns: 0 }),
    untilRefused(o => o.turns++),
    o => Object.freeze(hide(o)).turns,
    (o, turns) => o.turns === turns,
  );
} else if (CASE === "freezeSubclass") {
  class Shape {
    turns = 0;
    turn() {
      this.turns++;
    }
  }
  class Circle extends Shape {
    finish() {
      return Object.freeze(this).turns;
    }
  }
  new Shape().turn();
  race(
    () => new Circle(),
    untilRefused(o => o.turn()),
    o => o.finish(),
    (o, turns) => o.turns === turns,
  );
} else if (CASE === "preventExtensions") {
  race(
    () => ({ type: "File" }),
    untilRefused(o => ((o.a = 1), (o.b = 1), (o.c = 1), (o.d = 1))),
    o => Object.keys(Object.preventExtensions(o)).length,
    (o, count) => Object.keys(o).length === count,
  );
}
