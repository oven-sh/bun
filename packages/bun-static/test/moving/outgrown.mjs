// Storage that only the runtime has had. Each case runs in a process of its own.
const MB = 2 ** 20;
const kept = [];
function leave(megabytes) {
  try {
    while (kept.length < 256) kept.push(new Uint8Array(16 * MB));
  } catch {}
  kept.length -= megabytes / 16;
}
const used = () => (Bun.gc(true), process.memoryUsage().heapUsed / MB);
// Half of each number on the stack spells an address.
function amongStrays(action, number = 2 ** 52 + 2 ** 32 - 8 * MB) {
  return number < 2 ** 52 ? action() : Math.min(amongStrays(action, number - 32 * MB), number);
}
function keeps(most, action) {
  const before = used();
  const growth = amongStrays(() => (kept.push(action()), used() - before));
  return growth < most || growth;
}
const cases = {
  // Each is in the way of the other.
  tables: () =>
    keeps(128 + 192 + 48, () => {
      const [set, map] = [new Set(), new Map()];
      for (let n = 0; n <= 2 ** 22; n++) (set.add(n), map.set(n, n));
      return [set, map];
    }),
  // There is no room for the last two tables side by side. An iterator is under way.
  "in-place"() {
    leave(176);
    const set = new Set([0]);
    let count = 0;
    for (const n of set) {
      if (n !== count++) return n;
      if (n === 1) set.delete(n);
      if (n < 4.3e6) set.add(n + 1);
    }
    for (let n = 0; n <= 4.3e6; n++) if (set.has(n) === (n === 1)) return n;
    return true;
  },
  json() {
    const text = "[" + Buffer.alloc(16e6, "0,") + "0]";
    leave(400);
    return keeps(64 + 40, () => JSON.parse(text));
  },
};
const result = cases[process.argv[2]]?.() ?? Object.keys(cases).join();
console.log(result === true && kept.length ? "done" : result);
