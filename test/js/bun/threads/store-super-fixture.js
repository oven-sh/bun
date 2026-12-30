// One thread keeps storing a key that the target lacks. The other assigns through super, which locks the same two objects, and then defines that key.
import { statSync } from "node:fs";

const [kind, way, key] = process.argv.slice(2);
const otherKey = JSON.parse('"other"');

const stats = Object.getPrototypeOf(statSync("."));
const base = kind === "a function" ? Object.setPrototypeOf(function () {}, stats) : { __proto__: stats, field: 1 };
const target = {
  __proto__: base,
  touch() {
    super[otherKey] = 1;
  },
};
const receiver = way === "a Proxy" ? new Proxy(target, {}) : target;
const definition = key === "setter" ? { get: () => "new", set() {} } : { value: "new", writable: false };
definition.configurable = true;

const [isOver, stores] = [0, 1];
const words = new Int32Array(new SharedArrayBuffer(8));
const thread = new Thread(() => {
  let refused = 0;
  for (; !Atomics.load(words, isOver); Atomics.add(words, stores, 1)) refused += !Reflect.set(receiver, key, "stored");
  return key === "setter" ? refused : 0;
});

let lost = 0;
while (!Atomics.load(words, stores));
let round = 0;
for (; round < 50_000 && performance.now() < (round > 10_000 ? 1_000 : 10_000); round++) {
  delete target[key];
  for (let i = round % 32; i--;) Atomics.load(words, isOver);
  target.touch();
  Object.defineProperty(target, key, definition);
  for (const before = Atomics.load(words, stores); before === Atomics.load(words, stores););
  lost += target[key] !== "new";
}
Atomics.store(words, isOver, 1);
const refused = thread.join();
console.log(lost || refused ? { lost, refused } : round > 100 ? "done" : "the threads never met");
