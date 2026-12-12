const word = new Int32Array(new SharedArrayBuffer(1024));
const anything = JSON.parse("{}");

// The compiler knows nothing of what comes out, and takes what goes in to be shared.
function opaque<T>(value: unknown): T {
  const box = JSON.parse("{}");
  box[process.argv.length] = anything.last = value;
  return box[process.argv.length];
}

class Counter {
  count = 0;
  ahead = 0;
  own = 0;
}

// Another thread counts up for as long as this one checks what it reads.
function whileCounting(isInOrder: (counter: Counter, same: Counter) => boolean, checksPerTurn = 1000) {
  // It stays in sight, so that its slots are known to be filled and each read is one load.
  const counters = [new Counter(), new Counter()];
  const counter = counters[word[128]];
  const same = counters[word[129]];
  const writer = new Thread(() => {
    for (let i = 1; !Atomics.load(word, 64); i++) {
      counter.ahead = i;
      Atomics.store(word, 0, i);
      counter.count = i;
    }
  });
  try {
    while (!Atomics.load(word, 0));
    for (const end = performance.now() + 200; performance.now() < end; )
      for (let i = 0; i < checksPerTurn; i++) if (!isInOrder(counter, same)) throw new Error("an older value");
  } finally {
    Atomics.store(word, 64, 1);
    writer.join();
  }
}

function makeScanner(initial: string) {
  let text = initial;
  let position = 0;
  let end = text.length;
  return {
    skipSpacesForEver() {
      while (position < end && text.charCodeAt(position) === 32) position = (position + 1) & 15;
    },
    set(newText: string, newEnd: number) {
      text = newText;
      end = newEnd;
    },
  };
}

function endScanBy(text: string, end: number) {
  const scanner = opaque<ReturnType<typeof makeScanner>>(makeScanner(JSON.parse(`"${" ".repeat(16)}"`)));
  const thread = new Thread(() => {
    Atomics.store(word, 0, 1);
    scanner.skipSpacesForEver();
  });
  while (!Atomics.load(word, 0));
  for (let i = 0; i < 1e6; i++) Atomics.load(word, 96);
  scanner.set(text, end);
  thread.join();
}

const uses: Record<string, () => void> = {
  readUnderOtherName() {
    whileCounting((counter, same) => {
      const first = counter.count;
      const second = same.count;
      const third = counter.count;
      return first <= second && second <= third;
    });
  },
  readBehindAtomics() {
    whileCounting(counter => {
      const first = counter.ahead;
      const announced = Atomics.load(word, 0);
      const second = counter.ahead;
      return first <= second && announced <= second;
    });
  },
  readBehindOwnStore() {
    whileCounting((counter, same) => {
      const first = counter.own;
      same.own = (first + 1) & 0xffff;
      return counter.own !== first;
    });
  },
  readInFrontOfLoop() {
    whileCounting(counter => {
      const first = counter.count;
      while (counter.count === first);
      return true;
    }, 1);
  },
  scanSeesOtherText: () => endScanBy("x", 16),
  scanSeesOtherEnd: () => endScanBy(" ".repeat(16), 0),
};

uses[process.argv[2]]();
console.log(process.argv[2]);
