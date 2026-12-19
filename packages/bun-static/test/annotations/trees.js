// True annotations change nothing. Old objects get young values in each kind of field.

class Tree {
  left = null;
  right = null;
  height;
  name;
  remark;
  #visits = 0;
  report = () => `${this.name}:${this.#visits}`;
  constructor(key, payload = { key }) {
    "use class Tree { left: Tree | null, right: Tree | null, private height: int, name: string | undefined, remark, #visits: number, readonly report: function, readonly key: int, payload, isRed: boolean | null }";
    this.key = key;
    if (key % 2) this.name = "odd";
    this.payload = payload;
    this.height = 1 + (this.key & 0);
    this.isRed = null;
    this.rename();
  }
  rename() {
    this.name = "n" + this.key + "." + this.#visits++;
    this.payload = this.#visits % 2 ? [this.name] : this.#visits / 3;
    this.isRed = !this.isRed;
  }
  insert(key) {
    this.rename();
    if (key < this.key) this.left ? this.left.insert(key) : (this.left = new Tree(key));
    else if (key > this.key) this.right ? this.right.insert(key) : (this.right = new Tree(key));
    this.height = 1 + Math.max(this.left?.depth ?? 0, this.right?.depth ?? 0);
  }
  get depth() {
    return this.height;
  }
  *[Symbol.iterator]() {
    if (this.left) yield* this.left;
    yield this;
    if (this.right) yield* this.right;
  }
  async later() {
    return (await null, this.report());
  }
  static EMPTY = new Tree(-1);
}
function Queue() {
  "use class Queue { last: Link | null, first: Link | null, length: int }";
  this.first = this.last = null;
  this.length = 0;
}
Queue.prototype.push = function (value) {
  "use struct Link { readonly value, next: Link | null, big: bigint | symbol }";
  const link = { value, next: null, big: BigInt(this.length) ** 9n };
  this.last = this.last ? (this.last.next = link) : (this.first = link);
  if (++this.length > 500) ((this.first = this.first.next), this.length--);
};
function total(queue) {
  "use let queue: Queue, link: Link | null, sum: int";
  let sum = 0;
  for (let link = queue.first; link; link = link.next) sum += link.value.length + Number(link.big % 7n) / 2;
  return sum;
}
// The runtime reads these keys itself.
function* odd() {
  "use struct Step { value, done: boolean }";
  "use struct Descriptor { value: int, enumerable: true }";
  "use struct Like { length: int }";
  "use struct Thenable { then: function }";
  "use struct Convertible { toJSON: function, valueOf: function, lastIndex: int, stack: string }";
  let n = 0;
  const steps = { [Symbol.iterator]: () => ({ next: () => ({ value: n++, done: n % 4 === 0 }) }) };
  yield* steps;
  yield [
    [...steps],
    Array.from(steps),
    new Set(steps).size,
    Object.defineProperty({}, "a", { value: 1, enumerable: true }),
  ];
  yield [Array.from({ length: 2 }, (_, at) => at), Math.max.apply(0, { length: 1 })];
  yield { then: resolve => resolve("then") };
  const it = { toJSON: () => "json", valueOf: () => 4, lastIndex: 3, stack: "s" };
  yield [JSON.stringify([it]), it * 2, it.lastIndex++, it.lastIndex, it.stack];
}

const [root, queue] = [new Tree(5000), new Queue()];
globalThis.escaped = [root, queue];
for (let n = 0, seed = 1; n < +(process.env.ROUNDS ?? 40000); n++) {
  globalThis.escaped[0].insert((seed = (seed * 48271) % 2147483647) % 10000);
  globalThis.escaped[1].push("v" + seed);
  if (n % 1000 === 0) Tree.EMPTY.insert(n);
}
console.log(root.depth, total(queue), await root.later(), await Tree.EMPTY.later());
console.log(Bun.hash.crc32([...root, ...Tree.EMPTY].map(tree => tree.report() + tree.payload + tree.isRed).join()));
for await (const value of odd()) console.log(value);
