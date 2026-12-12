// Arguments: test, way to synchronize, repeats. Prints how often it has seen the forbidden outcome.
const rounds = 20_000;
const computed = process.argv.length > 9 ? "other" : "value";

// Each place is a constant: compiled code only does these in line where it knows the object.
const make = {
  "a field"() {
    const place = { turn: 0 };
    return { store: value => Atomics.store(place, "turn", value), load: () => Atomics.load(place, "turn") };
  },
  "a computed name"() {
    const place = { value: 0, other: 0 };
    return { store: value => Atomics.store(place, computed, value), load: () => Atomics.load(place, computed) };
  },
  "read-modify-write"() {
    const place = { step: 0 };
    return {
      store: value => Atomics.compareExchange(place, "step", value - 1, value),
      load: () => Atomics.add(place, "step", 0),
    };
  },
  "an element"() {
    const place = [0];
    return { store: value => Atomics.store(place, 0, value), load: () => Atomics.load(place, 0) };
  },
  "a typed array"() {
    const place = new Int32Array(1);
    return { store: value => Atomics.store(place, 0, value | 0), load: () => Atomics.load(place, 0) };
  },
  "a Lock"() {
    const lock = new Lock();
    let guarded = 0;
    return { store: value => lock.hold(() => (guarded = value)), load: () => lock.hold(() => guarded) };
  },
}[process.argv[3]];

// What two threads write to one cache line is seen in order.
const apart = create => Array.from({ length: 32 }, create)[16];

// The wait is bounded, so that a busy machine only makes the test less sharp.
function inLockstep(...steps) {
  const arrivals = new Int32Array(64);
  const run = step => {
    for (let round = 1; round <= rounds; round++) {
      Atomics.add(arrivals, 32, 1);
      for (let spins = 0; Atomics.load(arrivals, 32) < 2 * round && (spins < 200 || round === 1); ) spins++;
      step(round);
    }
  };
  for (const thread of steps.map(step => new Thread(run, step))) thread.join();
}

const tests = {
  // Of two threads that each store and then load the other's place, one sees the other's store.
  "store buffering"() {
    const [x, y] = [apart(make), apart(make)];
    const [seenX, seenY] = [new Int32Array(rounds + 1), new Int32Array(rounds + 1)];
    inLockstep(
      round => (x.store(round), (seenY[round] = y.load())),
      round => (y.store(round), (seenX[round] = x.load())),
    );
    return seenY.filter((seen, round) => seen < rounds && seenX[seen + 1] < round).length;
  },

  // Whoever sees the flag sees the plain writes in front of it.
  "message passing"() {
    const flag = apart(make);
    const object = apart(() => ({ count: 0 }));
    const messages = new Array(rounds + 1).fill([0]);
    const list = apart(() => [0]);
    const view = new Int32Array(64);
    let variable = 0;
    let stale = 0;
    inLockstep(
      round => {
        messages[round] = [round];
        variable = view[32] = list[0] = object.count = round;
        flag.store(round);
      },
      () => {
        for (let i = 0; i < 4; i++) {
          const seen = flag.load();
          if (!(Math.min(variable, view[32], list[0], object.count, messages[seen][0]) >= seen)) stale++;
        }
      },
    );
    return stale;
  },
};

let forbidden = 0;
for (let i = 0; i < Number(process.argv[4]); i++) forbidden += tests[process.argv[2]]();
console.log(forbidden);
