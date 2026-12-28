// Prints how many collections of the engine alone a cycle through both heaps outlives.

// The text is not known until now, and its module leaves it to the engine.
// Looking at the targets must not keep them for the rest of the job, or a collection there would be in vain.
const newClass = new Function(`
  const { releaseWeakRefs } = process.getBuiltinModule("bun:jsc");
  let all = [];
  return class Box${process.pid} {
    constructor(o) {
      this.o = o;
      all.push(new WeakRef(this));
    }
    static gone() {
      const count = all.length - (all = all.filter(ref => ref.deref())).length;
      return (releaseWeakRefs(), count);
    }
  };
`);

const [Cyclic, Plain] = [newClass(), newClass()];
const addGarbage = new Function("Box", `/* bun:jsc */ for (let i = 0; i < 40; i++) new Box(${process.pid})`);
let collections = 0;
for (;;) {
  // The garbage is made and looked at before the cycles. So a joint collection that can take any of it can take a cycle too, and does not count.
  addGarbage(Plain);
  for (let i = 0; i < 40; i++) {
    const o = {};
    o.box = new Cyclic(o);
  }
  const hasCollected = Plain.gone();
  if (Cyclic.gone()) break;
  if (hasCollected) collections++;
  await new Promise(resolve => setImmediate(resolve));
}
console.log(JSON.stringify(collections));
