// Prints how many rounds go by between a young collection and the full one that it brings on.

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
let since = Infinity;
for (; ; since++) {
  for (let i = 0; i < 40; i++) {
    const o = {};
    o.box = new Cyclic(o);
  }
  if (Cyclic.gone()) break;
  if (Plain.gone()) since = 0;
  addGarbage(Plain);
  await new Promise(resolve => setImmediate(resolve));
}
console.log(JSON.stringify(Math.min(since, 1000)));
