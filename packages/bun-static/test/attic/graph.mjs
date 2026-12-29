// Changes a graph at random, a little in each turn, and prints what it finds there. Takes a seed, the number of turns, and "engine".
let seed = +process.argv[2];
const turns = +process.argv[3];
const below = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
const pick = list => list[below(list.length)];

class Pair {
  #right;
  constructor(left, right) {
    this.left = left;
    this.#right = right;
  }
  get right() {
    return this.#right;
  }
  set right(value) {
    this.#right = value;
  }
}
function* holding(value) {
  for (;;) value = (yield value) ?? value;
}
const [roots, numbers, attached, waiting] = [Array.from({ length: 12 }, () => ({})), new WeakMap(), new WeakMap(), []];
const LEAVES = [
  () => below(1000) - 300,
  () => below(1e6) / 7,
  () => 2 ** below(60),
  () => pick([null, undefined, true, false, -0, NaN, "constant"]),
  () => "text " + below(20),
  () => "текст " + below(1000),
  () => ("long " + below(10)).repeat(below(80)),
  () => ("sliced " + below(10)).repeat(40).slice(below(50), 50 + below(300)),
  () => (below(2) ? "" : ("huge " + below(10)).repeat(below(5000)).toUpperCase()),
  () => BigInt(below(1000)) ** 9n,
  () => Symbol("symbol " + below(1000)),
];
const leaf = () => pick(LEAVES)();
const some = depth => Array.from({ length: below(8) ? below(4) : below(40) }, (_, n) => make(n < 3 ? depth : 0));
const NODES = [
  depth => ({ left: make(depth), right: make(depth) }),
  depth => ({ count: below(100), share: below(100) / 3, text: "t" + below(9), left: make(depth) }),
  depth => Object.fromEntries(some(depth).map(value => ["key" + below(30), value])),
  depth => Object.assign(Object.create({ right: make(depth) }), { left: make(depth) }),
  depth => new Pair(make(depth), make(depth)),
  some,
  depth => new Map(some(depth).map(key => [key, make(0)])),
  depth => new Set(some(depth)),
  depth => {
    let [left, right] = [make(depth), make(depth)];
    return (...given) => (given.length && ([left, right] = [right, given[0]]), [left, right]);
  },
  depth => {
    const held = holding(make(depth));
    return given => [held.next(given).value];
  },
  depth => {
    const target = { left: make(depth) };
    return { left: target, weak: new WeakRef(target) };
  },
  () => (below(40) ? [] : Array.from({ length: below(3000) }, (_, n) => (n % 99 ? n : make(1)))),
  () => ({ bytes: new Uint8Array(below(50)).fill(below(256)) }),
];
const make = depth => (!below(8) ? find() : depth && below(6) ? pick(NODES)(depth - 1) : leaf());
const isNode = value => Object(value) === value;
function childrenOf(node) {
  if (typeof node === "function") return node();
  if (node instanceof WeakRef) return [];
  if (node instanceof Uint8Array) return [node.join()];
  if (node instanceof Map) return [...node.keys()].flatMap(key => [key, node.get(key)]);
  if (node instanceof Set) return [...node].filter(key => node.has(key));
  if (node.weak instanceof WeakRef && node.weak.deref() !== node.left) throw new Error("a target has changed");
  return [...Object.values(node), node.right, attached.get(node)];
}
function find() {
  let node = pick(roots);
  for (let steps = below(12); steps--;) node = pick(childrenOf(node).filter(isNode)) ?? node;
  return node;
}
function change(node, value) {
  if (typeof node === "function") node(value);
  else if (node instanceof Map) below(3) ? node.set(make(1), value) : node.delete(pick([...node.keys()]));
  else if (node instanceof Set) below(3) ? node.add(value) : node.delete(pick([...node]));
  else if (Array.isArray(node)) below(4) ? (node[below(node.length + 3)] = value) : node.shift();
  else if (!below(8) || node.weak) attached.set(node, value);
  else if (!below(12)) Reflect.deleteProperty(node, pick(Object.keys(node)));
  else node[pick(["left", "right", "key" + below(9)])] = value;
}
function digestOf(start, limit) {
  const seen = new Map([[start, 0]]);
  let digest = 0;
  for (const node of seen.keys().take(limit))
    for (const child of isNode(node) ? childrenOf(node) : []) {
      if ((isNode(child) || typeof child === "symbol") && !seen.has(child)) seen.set(child, seen.size);
      const text = [typeof child, seen.get(child), isNode(child) ? numbers.get(child) : String(child)].join();
      digest = Bun.hash.crc32(text + Object.is(child, -0), digest);
    }
  return seen.size + " " + digest;
}
async function wait(used, idle) {
  digestOf(idle, 1);
  await new Promise(resolve => waiting.push(resolve));
  console.log("waited", digestOf(used, 20));
}

for (let turn = 1; turn <= turns; turn++) {
  for (let n = below(4); n--;) change(find(), make(4));
  if (!below(8)) numbers.set(find(), turn);
  if (!below(8)) wait({ left: make(3) }, { left: make(3) });
  if (!below(9)) waiting.shift()?.();
  if (!below(60)) roots[below(roots.length)] = { left: find() };
  if (!below(20)) console.log(turn, digestOf(find(), 30));
  if (!below(200)) Bun.gc(true);
  if (!below(300)) for (let n = 0; n < 2000; n++) Symbol("unused " + n);
  if (turn === turns >> 1 && process.argv[4]) console.log(new Function("f", "return f(" + turn + ")")(String));
  if (turn % 500 === 0 || turn === turns) console.log("all", digestOf(roots, Infinity));
  await new Promise(setImmediate);
}
