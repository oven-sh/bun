// Lists whose lock or tag changes hands while a loop or a built-in function is using them.
// Prints the name of the case if it has passed. Argument: the case.
const word = new Int32Array(new SharedArrayBuffer(1024));

function same(actual, expected) {
  if (!Object.is(actual, expected)) throw new Error(`expected ${String(expected)}, got ${String(actual)}`);
}
function listOf(length, value) {
  const list = [];
  for (let i = 0; i < length; i++) list.push(value);
  return list;
}

function waitForLength(list, goal) {
  while (list.length < goal) list[0] = Math.sqrt(Math.sqrt(Math.sqrt(list[0] * 3 + 1))) + list[0];
}

// The push takes no lock, and only the tag of the list tells the loop of it.
function pushAndDropTag(rounds, dropTag) {
  for (let round = 0; round < rounds; round++) {
    const list = new Thread(listOf, 300, 0.5).join();
    for (let i = 0; i < 2000; i++) list[1] = Atomics.load(word, 0) + 0.5;
    const waiter = new Thread(waitForLength, list, 301);
    while (list[Atomics.load(word, 0)] < 100);
    list.push(0.5);
    dropTag(list);
    waiter.join();
  }
}

const cases = {
  loopSeesPushThatCollectionFollows() {
    pushAndDropTag(10, () => Bun.gc(true));
  },
  loopSeesPushThatReaderFollows() {
    pushAndDropTag(10, list => list.lastIndexOf(0.5));
  },
  // The loop's store to its slot waits behind stores to cache lines that another thread keeps taking.
  writerFindsLoopThatHasNotFenced() {
    const lines = new Int32Array(new SharedArrayBuffer(1 << 16));
    const box = { list: listOf(64, 0), rounds: 0, grown: 0, isDone: false };
    function count(list, lines) {
      for (let i = 0; i < 64; i++) lines[(i & 7) << 5] = i;
      for (let i = 0; i < 2048; i++) list[i & 63] = (list[i & 63] + 1) | 0;
    }
    function touch(list) {
      let sum = 0;
      for (let i = 0; i < list.length; i++) sum = (sum + list[i]) | 0;
      return sum;
    }
    const contender = new Thread(() => {
      while (!box.isDone) for (let i = 0; i < 4096; i++) lines[((i & 7) << 5) | 1]++;
    });
    const looper = new Thread(() => {
      try {
        for (let round = 1, end = performance.now() + 1000; performance.now() < end; round++) {
          const list = box.list;
          // After so many holds a thread stops fencing.
          for (let i = 0; i < 9000; i++) word[64] = touch(list);
          let passes = 0;
          box.rounds = round;
          for (; box.grown !== round; passes++) count(list, lines);
          for (let i = 0; i < 64; i++) same(list[i], passes * 32);
        }
      } finally {
        box.isDone = true;
      }
    });
    while (!box.isDone) {
      if (box.rounds === box.grown) continue;
      for (let i = (box.grown * 997) % 3000; i > 0; i--) Atomics.load(word, 128);
      box.list.length = 500;
      box.list = listOf(64, 0);
      box.grown++;
    }
    contender.join();
    looper.join();
  },
  // The waiter has only seen the list locked, so it has had no occasion to take the tag off.
  lockOfOwnerIsHandedToWaiter() {
    const text = last => Buffer.alloc(1 << 18, "a").toString() + last;
    const stored = text("b");
    const searched = text("c");
    for (let round = 1; round <= 10; round++) {
      const list = listOf(3000, stored);
      const waiter = new Thread(() => {
        Atomics.store(word, 32, round);
        while (Atomics.load(word, 0) !== round);
        for (let i = 0; i < 100_000; i++) Atomics.load(word, 0);
        list.fill("filled", 0, 1);
      });
      while (Atomics.load(word, 32) !== round);
      Atomics.store(word, 0, round);
      same(list.lastIndexOf(searched), -1);
      waiter.join();
      same(list[0], "filled");
    }
  },
};

cases[process.argv[2]]();
console.log(process.argv[2]);
