// Prints how many collections of the engine alone a cycle through both heaps outlives.

// The text is not known until now, and its comment leaves it to the engine.
const newClass = new Function(`
  /* bun:jsc */
  let all = [];
  return class Box${process.pid} {
    constructor(o) {
      this.o = o;
      all.push(new WeakRef(this));
    }
    static gone = () => all.length - (all = all.filter(ref => ref.deref())).length;
  };
`);

const [Cyclic, Plain] = [newClass(), newClass()];
const addGarbage = new Function("Box", `/* bun:jsc */ for (let i = 0; i < 40; i++) new Box(${process.pid})`);
let collections = 0;
for (;;) {
  for (let i = 0; i < 40; i++) {
    const o = {};
    o.box = new Cyclic(o);
  }
  if (Cyclic.gone()) break;
  if (Plain.gone()) collections++;
  addGarbage(Plain);
  await new Promise(resolve => setImmediate(resolve));
}
console.log(JSON.stringify(collections));
