// Races on the short cuts of the runtime's lockers and tables. Prints the name of the case if it has passed.

function same(actual, expected) {
  if (!Object.is(actual, expected)) throw new Error(`expected ${String(expected)}, got ${String(actual)}`);
}

function onThreads(count, body) {
  const arrived = new Int32Array(new SharedArrayBuffer(4));
  const meet = () => {
    const before = Atomics.add(arrived, 0, 1);
    const goal = (Math.floor(before / count) + 1) * count;
    if (before + 1 === goal) Atomics.notify(arrived, 0);
    for (let spins = 0, seen; (seen = Atomics.load(arrived, 0)) < goal; spins++) {
      if (spins > 20_000) Atomics.wait(arrived, 0, seen);
    }
  };
  const run = index => {
    try {
      meet();
      body(index, meet);
    } catch (error) {
      // The others may be waiting for this one.
      console.error(error);
      process.exit(1);
    }
  };
  for (const thread of Array.from({ length: count }, (_, index) => new Thread(run, index))) thread.join();
}

const cases = {
  // The first look at these makes them, under a CellLocker inside of the reader's SharedCellLocker.
  readersMakeLazyProperties() {
    const make = i => (i & 1 ? new Error("e") : function () {}.bind(null));
    const objects = Array.from({ length: 2000 }, (_, i) => make(i));
    const expected = [0, 1].map(i => Object.getOwnPropertyNames(make(i)).sort().join());
    onThreads(4, (_, meet) => {
      objects.forEach((object, i) => {
        // Readers that contend go over to their slots, and then hold the lock together.
        for (let n = 0; n < 100; n++) same(Object.getOwnPropertyDescriptor(object, "absent"), undefined);
        meet();
        same(typeof object[i & 1 ? "stack" : "name"], "string");
        same(Object.getOwnPropertyNames(object).sort().join(), expected[i & 1]);
      });
    });
  },

  // Each array is taken from its maker while that keeps locking it.
  ownerLocksWhileArrayIsTaken() {
    const state = { array: null };
    onThreads(2, (index, meet) => {
      for (let round = 0; round < 20000; round++) {
        if (!index) state.array = [round, round + 1, round + 2, round + 3];
        meet();
        const { array } = state;
        for (let i = 0; i < 20; i++) (array.reverse(), array.unshift(1, 2));
        meet();
        same(
          array.reduce((a, b) => a + b),
          4 * round + 6 + 120,
        );
      }
    });
  },

  // Threads file the same structures and different ones, and find them while the table grows.
  structuresAreFiledAndFound() {
    onThreads(6, (index, meet) => {
      const kept = [];
      for (let round = 0; round < 6000; round++) {
        if (round % 100 === 0) meet();
        for (const name of ["all" + round, `own${index}_${round}`, "all" + ((round * 7) % (round + 1))]) {
          const object = { field: index };
          object[name] = round;
          same(Object.keys(object).join(), "field," + name);
          same(object[name], round);
          kept.push(object);
        }
      }
      same(kept.filter(object => Object.keys(object).length === 2).length, 18000);
    });
  },

  // Some reader is in the table, or has lost its core there, when another thread outgrows it.
  structuresAreFoundInOutgrownTable() {
    const state = { isDone: false };
    const names = Array.from({ length: 1000 }, (_, i) => "name" + i);
    const keysWith = (name, kept) => {
      const object = { field: 0 };
      object[name] = 1;
      kept?.push(object);
      return Object.keys(object).length;
    };
    const prototypes = names.map(name => ({ name }));
    onThreads(Math.min(48, 2 * navigator.hardwareConcurrency), index => {
      const kept = [];
      for (let i = 0; !index && i < 30000; i++) {
        same(keysWith("new" + i, kept), 2);
        if (i % 4000 === 0) Bun.gc(true);
      }
      for (let i = index; index && !state.isDone; i = (i + 1) % names.length)
        same(Object.setPrototypeOf({ field: 0 }, prototypes[i]).name, names[i]);
      state.isDone = true;
      same(kept.length, index ? 0 : 30000);
    });
  },
};

cases[process.argv[2]]();
console.log(process.argv[2]);
