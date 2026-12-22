// Prints how often the engine collects while that takes long.

// The text is not known until now, and its comment leaves it to the engine. Even its young collections read all of an array that has changed.
const engine = new Function(`
  /* bun:jsc */
  return class Engine${process.pid} {
    static list = new Array(2e6).fill({});
    static ignore(o) { this.list[0] = {}; }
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
