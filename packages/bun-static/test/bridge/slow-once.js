// Prints after how many rounds the engine has collected twice, if the first time takes long.

// The text is not known until now, and its comment leaves it to the engine.
const engine = new Function(`
  /* bun:jsc */
  return class Engine${process.pid} {
    static list = Array.from({ length: 5e4 }).reduce(next => ({ next }));
    static ignore(o) {}
    static hasCollected = () => !this.probe?.deref() && !!(this.probe = new WeakRef({}));
  };
`)();

let rounds = 0;
for (let count = -1; (count += engine.hasCollected()) < 2 && rounds < 100; rounds++) {
  await new Promise(resolve => setImmediate(resolve));
  for (let i = 0; i < 200; i++) engine.ignore({ i });
}
console.log(rounds);
