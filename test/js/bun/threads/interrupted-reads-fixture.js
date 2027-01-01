// A read without the lock is a few instructions, and a writer that runs all the time rarely falls between them. This one first pauses
// until the reader is at the same object. What is read is 7 before and after the change.
const idle = new Int32Array(new SharedArrayBuffer(256));
const pauses = [
  // On one core the writer then interrupts the reader, and makes its whole change. Windows spins through a shorter wait.
  () => Atomics.wait(idle, 32, 0, process.platform === "win32" ? 1 : 0.05),
  // On two it gets far more tries.
  () => {
    for (let i = Math.random() * 200; i > 0; i--) Atomics.load(idle, 32);
  },
];

function interrupt(make, change, readEightTimes) {
  const state = { latest: make() };
  const reader = new Thread(() => {
    for (let object; (object = Atomics.load(state, "latest")); ) {
      // No inner loop: compiled code would hold the list for it.
      const sum = readEightTimes(object) + readEightTimes(object) + readEightTimes(object) + readEightTimes(object);
      if (sum !== 32 * 7) throw new Error(`read ${sum}`);
    }
  });
  const writer = new Thread(() => {
    for (const pause of pauses) {
      for (const end = performance.now() + 200; performance.now() < end; ) {
        const object = make();
        Atomics.store(state, "latest", object);
        pause();
        change(object);
      }
    }
    Atomics.store(state, "latest", null);
  });
  writer.join();
  reader.join();
}

const list = (length, last) => () => JSON.parse(`[${"7,".repeat(length)}${last}]`);
const elements = o => o[0] + o[1] + o[2] + o[3] + o[4] + o[5] + o[6] + o[7];
const eightTimes = read => o => read(o) + read(o) + read(o) + read(o) + read(o) + read(o) + read(o) + read(o);
const property = eightTimes(o => o.key ?? 7);
const named = () => Object.assign([], { key: 7 });

const cases = {
  integersBecomeDoubles: () => interrupt(list(8, 7), o => (o[8] = 0.5), elements),
  doublesAreBoxed: () => interrupt(list(8, 0.5), o => (o[8] = "text"), elements),
  headerMoves: () => interrupt(list(300, 7), o => (o.shift(), o.shift(), o.splice(0, 3)), elements),
  elementsBecomeSparse: () => interrupt(list(8, 7), o => Object.defineProperty(o, 8, { get() {} }), elements),
  slotIsReused: () => interrupt(named, o => (delete o.key, (o.other = 1000)), property),
  propertyBecomesAccessor: () => interrupt(named, o => Object.defineProperty(o, "key", { get: () => 7 }), property),
  tableIsRehashed() {
    const churn = map => {
      for (let key = 0; key < 40; key++) map.set(key, 1000).delete(key - 1);
    };
    interrupt(() => new Map().set(-1, 1000).set("key", 7), churn, eightTimes(map => map.get("key")));
  },
};

cases[process.argv[2]]();
console.log(process.argv[2]);
