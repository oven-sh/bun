// Copies of shared objects that are compiled in line. A `delete` that the build can see would prevent that, so these cases have a program of their own.
// Prints the name of the case if it has passed. Argument: the case.
function same(actual, expected) {
  if (!Object.is(actual, expected)) throw new Error(`expected ${String(expected)}, got ${String(actual)}`);
}
// The build knows nothing of what comes out.
const hidden = value => new WeakRef([value]).deref()[process.argv.length ? 0 : "x"];
const { set, deleteProperty } = hidden(Reflect);
const make = i => ({ one: i, two: i + 1, three: i + 2 });

const cases = {
  sourceHasOtherKeys() {
    const sources = [make(0), make(1), make(2), make(3)];
    new Thread(() => {
      set(sources[1], "four", 4);
      deleteProperty(sources[2], "two");
      set(sources[3], "two", "two");
    }).join();
    const expected = ["0,1,2", "1,2,3,4", "2,4", "3,two,5"];
    for (let i = 0; i < 400; i++) {
      const source = sources[i & 3];
      same(Object.values(source).join(), expected[i & 3]);
      same(Object.values(hidden({ ...source })).join(), expected[i & 3]);
    }
  },
  sourceChangesDuringCopy() {
    let source = make(0);
    const box = { rounds: 0, isDone: 0 };
    const allowed = ["0,1,2", "0,1,2,4", "0,2", "0,two,2"];
    const reader = new Thread(() => {
      while (!Atomics.load(box, "isDone")) {
        const copies = [];
        Atomics.add(box, "rounds", 1);
        for (let k = 0; k < 8; k++) copies.push(Object.values(source), { ...source });
        for (const copy of hidden(copies)) {
          same(allowed.includes(String(Array.isArray(copy) ? copy : Object.values(copy))), true);
        }
      }
    });
    for (let i = 0; i < 3000; i++) {
      source = make(0);
      const goal = Atomics.load(box, "rounds") + 1;
      for (let spins = 0; spins < 20_000 && Atomics.load(box, "rounds") < goal; spins++);
      if (i % 3 === 0) set(source, "four", 4);
      else if (i % 3 === 1) deleteProperty(source, "two");
      else set(source, "two", "two");
    }
    Atomics.store(box, "isDone", 1);
    reader.join();
  },
};

cases[process.argv[2]]();
console.log(process.argv[2]);
