// What a serializer reads goes to the engine at once, however deep it is and whatever its prototypes are.

import v8 from "node:v8";
import vm from "node:vm";

const isCounted = process.argv[2] === "counted";
const show = x => {
  for (const write of [x => Bun.hash.crc32(v8.serialize(x)), x => Bun.hash.crc32(Bun.YAML.stringify(x))])
    try {
      console.log(write(x));
    } catch (error) {
      console.log(error.name);
    }
};
class Node {
  constructor(left, right) {
    ((this.left = left), (this.right = right));
  }
  get both() {
    return [this.left, this.right];
  }
  toJSON() {
    return "node";
  }
}
class Secret {
  #hidden = 1;
  shown = this.#hidden;
}
class Password {
  text = "not to be shown";
  [Symbol.for("nodejs.util.inspect.custom")]() {
    return "***";
  }
}
class Stack {
  items = [1, 2];
  [Symbol.iterator]() {
    return this.items.toReversed().values();
  }
}
const tree = (depth, make) => (depth ? make(tree(depth - 1, make), tree(depth - 1, make)) : process.argv.length);
function showAll() {
  show(tree(10, (left, right) => ({ left, right: [right] })));
  show(tree(10, (left, right) => new Node(left, right)));
  if (isCounted) return;
  const twice = new Node(1, 2);
  const unusual = [
    [twice, twice],
    new Secret(),
    { __proto__: null, a: 1 },
    { __proto__: { inherited: 1 }, own: 2 },
    { __proto__: [1, 2], own: 2 },
    ...[Date, Map, RegExp, Error, Number, String, Promise].map(C => ({ __proto__: C.prototype, own: 1 })),
    ...[Array, Map, Set, WeakMap, Number, String].map(C => new (class extends C {})()),
    Object.defineProperty(new Node(1, 2), "left", { get: () => (console.log("read"), 3) }),
    Object.defineProperty(new Node(1, 2), "left", { enumerable: false }),
    new Proxy(new Node(1, 2), {}),
    Object.freeze(new Node(new Date(0), 1n)),
    new URL("http://localhost/"),
    new Headers({ a: "b" }),
    new AbortController(),
    new TextEncoder(),
    Node.prototype,
  ];
  for (const x of unusual) show(new Node(x, 0));
  // A table is no serializer.
  const rows = [{ node: new Node(1, 2), password: new Password(), bare: { __proto__: null, a: 1 } }];
  for (const x of [rows, new Stack()]) console.log(Bun.inspect.table(x));
}
showAll();
console.log(vm.runInNewContext("node.left++", { node: new Node(1, 2) }));
showAll();
