// A thread that stops the others applies the changes of prototypes that they have slept through. Argument: case.
// For BUN_JSC_contendedWritesToStripeMap=1 and BUN_JSC_pauseFactorAfterSettlingMap=0.
import { heapStats } from "bun:jsc";

const otherPrototype = Object.defineProperty({}, "deleted", { value: true, configurable: true });
globalThis.otherHeir = Object.create(otherPrototype);

// Prints what a thread sees before and after a sleep.
function sleepsThrough(look, change) {
  const lock = new Lock();
  const condition = new Condition();
  let state = "starting";
  const print = () => {
    const seen = [];
    for (let i = 0; i < 100; i++) seen.push(look() + " " + !!otherHeir.deleted);
    console.log(...seen.filter((each, i) => each !== seen[i - 1]));
  };
  const thread = new Thread(() => {
    print();
    lock.hold(() => {
      state = "asleep";
      condition.notify();
      while (state !== "awake") condition.wait(lock);
    });
    print();
  });
  lock.hold(() => {
    while (state !== "asleep") condition.wait(lock);
    change();
    // Stops the thread, which has looked at this prototype.
    delete otherPrototype.deleted;
    state = "awake";
    condition.notify();
  });
  thread.join();
}

function stripedPrototype(table, insert) {
  globalThis.heir = Object.create(table);
  sleepsThrough(
    () => heir.added,
    () => {
      table.added = "added";
      insert(table, -1n);
      console.log("striped", heapStats().objectTypeCounts.StripedTable > 0);
    },
  );
  console.log(...table.keys());
}

function readOnlyValueOf(makeReadOnly) {
  globalThis.kept = [0];
  sleepsThrough(
    () => {
      try {
        // A store that adds a field to a literal goes by the thread's record of Object.prototype's read-only names.
        const object = (kept[0] = { a: 1 });
        if (process.argv.length) object.valueOf = 1;
        return "stored";
      } catch (error) {
        return error.name;
      }
    },
    () => {
      makeReadOnly();
      // Drops the property table of Object.prototype's structure.
      Bun.gc(true);
    },
  );
}

const cases = {
  stripedMap: () => stripedPrototype(new Map([[1, 1]]), (map, key) => map.set(key, 0)),
  stripedSet: () => stripedPrototype(new Set([1]), (set, key) => set.add(key)),
  frozenObjectPrototype: () => readOnlyValueOf(() => Object.freeze(Object.prototype)),
  readOnlyMember: () => readOnlyValueOf(() => Object.defineProperty(Object.prototype, "valueOf", { writable: false })),
};

cases[process.argv[2]]();
