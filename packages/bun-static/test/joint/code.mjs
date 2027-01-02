import { run, STATIC_KINDS } from "./graphs.mjs";

const SOURCE = `(() => {
  const ties = new WeakMap();
  class Stamp extends class { constructor(o) { return o; } } {
    #value;
    static set(o, value) { (#value in o ? o : new Stamp(o)).#value = value; }
    static get(o) { return o.#value; }
  }
  return {
    object: () => ({}), array: () => [], closure: () => () => {}, table: () => new WeakMap(), touch() {}, signal() {},
    tie: (key, id, value) => void (id % 2 ? ties.set(key, value) : Stamp.set(key, value)),
    tiedTo: (key, id) => (id % 2 ? ties.get(key) : Stamp.get(key)),
  };
})()`;
export function runWith(evaluate, watcher) {
  const engine = evaluate(SOURCE + " ".repeat(process.argv.length));
  const { object, array, closure, table } = engine;
  run(
    [...STATIC_KINDS, object, object, object, array, closure, () => new HTMLRewriter()],
    [() => new WeakMap(), table],
    engine,
    watcher,
  );
}
