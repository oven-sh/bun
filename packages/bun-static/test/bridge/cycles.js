// Prints how many cycles through both heaps there were at once, first with a small heap and then with a large one.

// The text is not known until now, and its comment leaves it to the engine.
const newClass = new Function(`
  /* bun:jsc */
  let all = [];
  return class Box${process.pid} {
    constructor(o) {
      this.o = o;
      all.push(new WeakRef(this));
    }
    static ignore(o) {}
    static count = () => (all = all.filter(ref => ref.deref())).length;
  };
`);

async function mostAlive() {
  const Box = newClass();
  let [most, last, collections] = [0, 0, 0];
  // Later collections depend on how long these have taken.
  for (let round = 0; round < 200 && collections < 2; round++) {
    for (let i = 0; i < 40; i++) {
      const o = {};
      o.box = new Box(o);
    }
    if (Box.count() < last) collections++;
    most = Math.max(most, (last = Box.count()));
    // Early collections only get a share of the time.
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  return most;
}

/** Only tracing frees a cycle, so a few of those show whether other objects have caused that. */
async function leftUntraced() {
  const Box = newClass();
  for (let i = 0; i < 40; i++) {
    const o = {};
    o.box = new Box(o);
  }
  await new Promise(resolve => setImmediate(resolve));
  for (let i = 0; i < 8000; i++) Box.ignore({ i });
  return Box.count();
}

const untraced = await leftUntraced();
const small = await mostAlive();
globalThis.ballast = new Uint8Array(process.argv.length << 26);
console.log(JSON.stringify({ untraced, small, large: await mostAlive() }));
