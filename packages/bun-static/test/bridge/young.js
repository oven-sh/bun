// Prints how often the engine collects while that takes long.

// The text is not known until now, and its comment leaves it to the engine. Even its young collections read all of a WeakMap.
// If it spelled that name, no collection would be early.
const engine = new Function(`
  /* bun:jsc */
  return class Engine${process.pid} {
    static keys = Array.from({ length: 2e5 }, () => ({}));
    static table = this.keys.reduce((table, key) => table.set(key, {}), new globalThis["Weak" + "Map"]());
    static ignore(o) {}
    static hasCollected = () => !this.probe?.deref() && !!(this.probe = new WeakRef({}));
  };
`)();

let count = 0;
for (let round = 0; round < 500; round++) {
  count += engine.hasCollected();
  await new Promise(resolve => setImmediate(resolve));
  for (let i = 0; i < 400; i++) engine.ignore({ i });
}
console.log(JSON.stringify({ count, time: performance.now() }));
