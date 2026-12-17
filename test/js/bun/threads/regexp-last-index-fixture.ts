const text = "aa bb cc dd";
const numbers = Array.from({ length: 20 }, (_, i) => i).join();

// meanwhile() runs a function on another thread and waits for it, without a synchronization point on this one.
const mailbox: { work: (() => unknown) | null; isOpen: boolean } = { work: null, isOpen: true };
function startOtherThread() {
  new Thread(() => {
    while (mailbox.isOpen) {
      const work = Atomics.load(mailbox, "work");
      if (work) {
        work();
        Atomics.store(mailbox, "work", null);
      }
    }
  });
}
function meanwhile(work: () => unknown) {
  mailbox.work = work;
  while (mailbox.work);
}
// Plain accesses may be reordered. x64 keeps two loads or two stores in order, and a fence would only hide a short race.
const fenceWord = new Int32Array(new SharedArrayBuffer(4));
const isOrdered = process.arch === "x64";
function keepOrder() {
  if (isOrdered) return;
  Atomics.store(fenceWord, 0, 0);
  Atomics.load(fenceWord, 0);
}

function disturb(regExp: RegExp) {
  meanwhile(() => (regExp.lastIndex = 1));
}

// Often enough for caches to fill. Returns the distinct results.
function repeat(run: () => unknown) {
  const results = new Set<string>();
  for (let i = 0; i < 10; i++) results.add(String(run()));
  return [...results];
}

const word = /\w+ ?/y;
const words = /\w+ ?/g;
const pattern = `\\w{1,${Date.now() > 0 ? 9 : 8}} ?`;
const constructed = new RegExp(pattern, "g");

function scan(regExp: RegExp) {
  regExp.lastIndex = 3;
  disturb(regExp);
  regExp.test(text);
  disturb(regExp);
  return [regExp.lastIndex, regExp.exec(text)?.index, Reflect.get(regExp, "lastIndex")];
}

class Scanner {
  #word = /[a-z]+ ?/y;
  moveTo(position: number) {
    this.#word.lastIndex = position;
  }
  rest() {
    let ends = "";
    for (let match; ends.length < 20 && (match = this.#word.exec(text));) {
      meanwhile(() => this.moveTo(1));
      ends += match[0] + this.#word.lastIndex;
    }
    return ends;
  }
}

function makeScanner() {
  const captured = /[a-d]+ ?/y;
  const move = () => (captured.lastIndex = 1);
  return () => {
    const ends: number[] = [];
    for (let position = 0; position < 9; position += 3) {
      captured.lastIndex = position;
      const match = captured.exec(text);
      if (match) ends.push(match.index);
      meanwhile(move);
      ends.push(captured.lastIndex);
    }
    return ends;
  };
}

function diverge() {
  words.lastIndex = 3;
  disturb(words);
  return words.lastIndex;
}

function lastIndexOnOtherThread(regExp: RegExp) {
  let seen = -1;
  meanwhile(() => (seen = regExp.lastIndex));
  return seen;
}

const letters = /[a-d]+ ?/y;
const pairs = /([a-d])[a-d]/g;

// The compiler writes out these matches in the loops.
function scanInLoops(subject: string, between: (regExp: RegExp) => unknown) {
  const found: unknown[] = [];
  letters.lastIndex = pairs.lastIndex = 0;
  while (found.length < 50 && letters.test(subject)) found.push(between(letters), letters.lastIndex);
  found.push(between(letters), letters.lastIndex);
  for (let match; found.length < 50 && (match = pairs.exec(subject));) found.push(match[1], between(pairs));
  for (let match; found.length < 50 && (match = pairs.exec(subject));) found.push(match, between(pairs));
  return found.join(" ");
}

function freezeUnderStores(flags: string) {
  const box = { regExp: new RegExp(pattern, flags), refused: 0 };
  const rounds = 300;
  const thread = new Thread(() => {
    for (let round = 0, last; round < rounds; round++) {
      while (box.regExp === last);
      const regExp = (last = box.regExp);
      try {
        for (let i = 1; ; i++) regExp.lastIndex = i;
      } catch {
        Atomics.add(box, "refused", 1);
      }
    }
  });
  let changes = 0;
  for (let round = 0; round < rounds; round++) {
    const { regExp } = box;
    while (regExp.lastIndex < 10);
    const { lastIndex } = Object.defineProperty(regExp, "lastIndex", { writable: false });
    while (Atomics.load(box, "refused") === round);
    if (regExp.lastIndex !== lastIndex) changes++;
    box.regExp = new RegExp(pattern, flags);
  }
  thread.join();
  return changes;
}

const cases: Record<string, () => unknown> = {
  "a thread sees its own stores"() {
    startOtherThread();
    const regExps = [word, words, constructed, new RegExp("\\w+ ?", "g"), new RegExp(pattern, "y"), new RegExp(words)];
    return [...new Set([...regExps, structuredClone(words)].flatMap(regExp => repeat(() => scan(regExp))))];
  },

  "a RegExp that the compiler knows"() {
    startOtherThread();
    const scanner = new Scanner();
    return [
      ...repeat(() => (scanner.moveTo(3), scanner.rest())),
      ...repeat(makeScanner()),
      ...repeat(() => {
        const found: unknown[] = [diverge()];
        for (const match of text.matchAll(words)) found.push(match.index);
        text.replace(words, "");
        disturb(words);
        return [...found, words.lastIndex];
      }),
    ];
  },

  "matches in loops"() {
    startOtherThread();
    return repeat(() =>
      scanInLoops(text.slice(Date.now() > 0 ? 6 : 0), regExp => {
        const seen = lastIndexOnOtherThread(regExp);
        disturb(regExp);
        return seen;
      }),
    );
  },

  "replace() stores zero"() {
    startOtherThread();
    const regExps = [words, constructed, /b/g, /bb c/g, /x/g, /x+y/g, /\u4e16/g];
    const replace = (regExp: RegExp) => {
      text.replace(regExp, "-");
      const seen = lastIndexOnOtherThread(regExp);
      disturb(regExp);
      return [seen, regExp.lastIndex];
    };
    const results = regExps.flatMap(regExp => [
      ...repeat(() => ((regExp.lastIndex = 3), replace(regExp))),
      ...repeat(() => (Atomics.load(mailbox, "isOpen"), replace(regExp))),
    ]);
    return [...new Set(results)];
  },

  "the first match behind a synchronization point"() {
    startOtherThread();
    return repeat(() =>
      [3, 6.5, "9", { valueOf: () => 3 }, 50, -1].map(start => {
        meanwhile(() => Reflect.set(word, "lastIndex", start));
        Atomics.load(mailbox, "isOpen");
        word.test(text);
        disturb(word);
        return word.lastIndex;
      }),
    );
  },

  "more RegExps than recent entries"() {
    startOtherThread();
    const regExps = Array.from({ length: 700 }, () => /\w+ ?/y);
    return repeat(() => {
      regExps.forEach((regExp, i) => (regExp.lastIndex = 3 * (i % 3)));
      meanwhile(() => regExps.forEach(regExp => (regExp.lastIndex = 1)));
      for (const regExp of regExps) regExp.test(text);
      meanwhile(() => regExps.forEach(regExp => (regExp.lastIndex = 1)));
      const areKept = regExps.every((regExp, i) => regExp.lastIndex === 3 * (i % 3) + 3);
      Atomics.load(mailbox, "isOpen");
      return [areKept, regExps.every(regExp => regExp.lastIndex === 1)];
    });
  },

  "a RegExp that is neither global nor sticky"() {
    startOtherThread();
    const holders: { lastIndex: number }[] = [/b+/, { lastIndex: 0 }];
    return repeat(() =>
      holders.flatMap(holder =>
        [1, 1, 5].flatMap(position => {
          holder.lastIndex = position;
          const seen = lastIndexOnOtherThread(holder as RegExp);
          disturb(holder as RegExp);
          return [seen, holder.lastIndex];
        }),
      ),
    );
  },

  "a literal that is given to a method of a string or of an object"() {
    startOtherThread();
    const method = (regExp: RegExp) => [{ index: scan(regExp).join("/") }];
    const receivers: any[] = JSON.parse(JSON.stringify([text, {}]));
    for (const name of ["match", "replace"]) receivers[1][name + "All"] = method;
    return repeat(() =>
      receivers.flatMap(receiver => {
        const found = [receiver.replaceAll(/\w+ ?/g, "-")[0].index];
        for (const match of receiver.matchAll(/\w+ ?/g)) found.push(match.index);
        return found;
      }),
    );
  },

  "the last store to a contended RegExp"() {
    startOtherThread();
    const seen = (regExp: RegExp) => (Atomics.load(mailbox, "isOpen"), Number(regExp.lastIndex));
    const endings: ((regExp: RegExp) => unknown)[] = [
      regExp => (regExp.lastIndex = 2),
      regExp => meanwhile(() => (regExp.lastIndex = 4)),
      regExp => ((regExp.lastIndex = 3), disturb(regExp), regExp.test(text)),
      regExp => ((regExp.lastIndex = 3), meanwhile(() => regExp.exec(text))),
      regExp => text.replace(regExp, ""),
      regExp => Reflect.set(regExp, "lastIndex", { valueOf: () => 7 }),
      regExp => (Reflect.set(regExp, "lastIndex", "7"), disturb(regExp)),
      regExp => (Object.assign(regExp, { name: "", 0: "" }).lastIndex = 8),
      regExp => ((regExp.lastIndex = 9), disturb(regExp), Object.freeze(regExp)),
      regExp => (regExp.compile("a").lastIndex = 5),
    ];
    const regExps = endings.map(() => /\w+ ?/g);
    const before = regExps.map((regExp, index) => {
      for (let i = 0; i < 5; i++) ((regExp.lastIndex = 10), disturb(regExp));
      endings[index]!(regExp);
      return seen(regExp);
    });
    Bun.gc(true);
    return [before.join(), regExps.map(seen).join()];
  },

  // Two threads take turns to count up, by a plain variable.
  "a contended lastIndex never goes back"() {
    const state = { count: 0, isDone: false };
    const writers = [0, 1].map(
      parity =>
        new Thread(() => {
          while (!state.isDone) {
            const { count } = state;
            if (count % 2 !== parity) continue;
            keepOrder();
            word.lastIndex = count + 1;
            keepOrder();
            state.count = count + 1;
          }
        }),
    );
    let mistakes = 0;
    for (let i = 0, last = 0; i < 100_000 || last < 100; i++) {
      const least = Math.max(last, state.count);
      keepOrder();
      last = word.lastIndex;
      if (last < least) mistakes++;
      if (i % 25_000 === 0) Bun.gc(true);
    }
    state.isDone = true;
    for (const writer of writers) writer.join();
    return [mistakes, word.lastIndex - state.count];
  },

  "matches before the first thread"() {
    word.test(text);
    word.test(text);
    return [word.lastIndex, new Thread(() => (word.test(text), word.lastIndex)).join(), word.lastIndex];
  },

  // None of them gets past the loop until all have stored, and there are more of them than carriers.
  "threads that are preempted"() {
    const hasStored = Array.from({ length: 6 }, () => false);
    const regExps = Array.from({ length: 300 }, () => /\w+ ?/y);
    const threads = hasStored.map(
      (_, index) =>
        new Thread(() => {
          for (const regExp of regExps) regExp.lastIndex = index;
          hasStored[index] = true;
          while (hasStored.includes(false));
          return [...new Set(regExps.map(regExp => regExp.lastIndex))];
        }),
    );
    return threads.flatMap(thread => thread.join());
  },

  "other values, collection and freezing"() {
    startOtherThread();
    const regExp = /\w+/g;
    Reflect.set(regExp, "lastIndex", { valueOf: () => 6 });
    disturb(regExp);
    Bun.gc(true);
    const found = regExp.exec(text)?.[0];
    disturb(regExp);
    const { value, writable } = Object.getOwnPropertyDescriptor(regExp, "lastIndex")!;
    Object.freeze(regExp);
    return [found, value, writable, new Thread(() => regExp.lastIndex).join(), Reflect.set(regExp, "lastIndex", 0)];
  },

  "many RegExps, some of which die"() {
    startOtherThread();
    return repeat(() => {
      const regExps = Array.from({ length: 200 }, () => new RegExp(pattern, "y"));
      regExps.forEach((regExp, i) => ((regExp.lastIndex = 3 * (i % 3)), regExp.test(text)));
      meanwhile(() => regExps.forEach(regExp => (regExp.lastIndex = 1)));
      const areKept = regExps.every((regExp, i) => regExp.lastIndex === 3 * (i % 3) + 3);
      regExps.fill(word);
      Bun.gc(true);
      for (let i = 0; i < 2000; i++) regExps[i] = new RegExp(pattern, "y");
      return [regExps.every(regExp => regExp.lastIndex === 0), areKept];
    });
  },

  "freezing while another thread stores": () => freezeUnderStores("y"),
  "freezing one that is neither global nor sticky": () => freezeUnderStores(""),

  async "synchronization points"() {
    startOtherThread();
    const lock = new Lock();
    const view = new Int32Array(new SharedArrayBuffer(4));
    const counter = { count: 0 };
    const settled = Promise.resolve();
    meanwhile(() => Atomics.add(counter, "count", 1));
    const seen = new Set<string>();
    for (let i = 0; i < 5; i++) {
      seen.add(
        [
          [diverge(), lock.hold(() => words.lastIndex)],
          [diverge(), (Atomics.load(view, 0), words.lastIndex)],
          [diverge(), (Atomics.store(view, 0, i), words.lastIndex)],
          [diverge(), (Atomics.add(counter, "count", 1), words.lastIndex)],
          [diverge(), (Bun.peek.status(settled), words.lastIndex)],
          [diverge(), (await settled, words.lastIndex)],
          [diverge(), (await i, words.lastIndex)],
          [await settled.then(diverge), words.lastIndex],
          [diverge(), await new Promise(resolve => setImmediate(() => resolve(words.lastIndex)))],
        ].join(" "),
      );
    }
    return [...seen];
  },

  // Two threads take turns to match, and to settle what the loop awaits. They use plain variables, so that only the awaits synchronize.
  async "handoff by a promise"() {
    const regExp = /\d+/g;
    const found: string[] = [];
    const ids: number[] = [];
    const next: ((() => void) | null)[] = [null, null];
    let isDone = false;
    const threads = [0, 1].map(
      index =>
        new Thread(async () => {
          while (!isDone) {
            const resolve = next[index];
            if (resolve) {
              next[index] = null;
              await null;
              found.push(regExp.exec(numbers)![0]);
              resolve();
            }
            await null;
          }
        }),
    );
    (async () => {
      for (let match; found.length <= 20 && (match = regExp.exec(numbers));) {
        const index = (found.push(match[0]) >> 1) & 1;
        await new Promise<void>(resolve => queueMicrotask(() => (next[index] = resolve)));
        ids.push(Thread.current.id);
      }
      isDone = true;
    })();
    await Promise.all(threads.map(thread => thread.asyncJoin()));
    return [found.join(), ids.every(id => id === 0)];
  },

  async "an async generator that another thread has resumed"() {
    const { promise, resolve } = Promise.withResolvers<void>();
    const state = { mayResolve: false, isIdle: false };
    const generator = (async function* () {
      await promise;
      yield words.exec(text)?.index;
      yield words.exec(text)?.index;
    })();
    new Thread(() => {
      while (!state.mayResolve);
      resolve();
    });
    new Thread(() => void generator.next().then(() => (state.isIdle = true))).join();
    words.test(text);
    state.mayResolve = true;
    while (!state.isIdle);
    for await (const index of generator) return index;
  },

  "handoff under a Lock"() {
    const regExp = /\d+/g;
    const lock = new Lock();
    const found: unknown[] = [];
    function takeTurn(index: number) {
      if (found.length < 20 && found.length % 2 === index) found.push(regExp.exec(numbers)?.[0]);
      return found.length < 20;
    }
    const threads = [0, 1].map(
      index =>
        new Thread(() => {
          while (lock.hold(() => takeTurn(index)));
        }),
    );
    for (const thread of threads) thread.join();
    return found.join();
  },

  "tokenizers that share a RegExp"() {
    const threads = [0, 1, 2, 3].map(
      index =>
        new Thread(() => {
          const ends = new Set<number>();
          for (let i = 0; i < 5000; i++) {
            word.lastIndex = 3 * index;
            ends.add(word.test(text) ? word.lastIndex : -1);
          }
          return [...ends];
        }),
    );
    return threads.flatMap(thread => thread.join());
  },
};

try {
  console.log(JSON.stringify(await cases[process.argv[2]!]!()));
} finally {
  mailbox.isOpen = false;
}

export {};
