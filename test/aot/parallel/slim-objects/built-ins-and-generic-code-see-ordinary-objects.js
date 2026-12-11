// Lists of keys, JSON, computed keys and tests find in a slim object what they find in any other, whatever bits its fields have.
// Flags: --aot-testing=SlimEveryLayout
const make = (bits, next) => ({ bits, next });
let list = null;
for (let i = 0; i < 300; i++) list = make((i % 2 ? -1 : 1 << i % 32) | 0, list);

const keys = ["bits", "next", "absent", "toString"];
const weak = new WeakMap();
const seen = new Set();
let total = 0;
for (let node = list; node; node = node.next) {
  let text = "";
  for (const key in node) text += key;
  weak.set(node, node.bits);
  total += weak.get(node);
  text += ` ${Object.keys(node)} ${Object.values(node).length} ${Object.entries(node).length}`;
  text += ` ${keys.map(key => key in node)} ${keys.map(key => Object.hasOwn(node, key))} ${node[0]} ${node.length}`;
  text += ` ${typeof node} ${Array.isArray(node)} ${Object.isFrozen(node)} ${Object.isExtensible(node)} ${node}`;
  seen.add(text);
}
console.log([...seen].join("\n"), total);
console.log(JSON.stringify(make(1, make(-2, null))));
