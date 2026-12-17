import { heapStats } from "bun:jsc";

const text = "aa bb cc dd";
const numbers = Array.from({ length: 20 }, (_, i) => i).join();

// meanwhile() runs a function on another thread and waits for it, without setting this one aside.
const mailbox: { work: (() => unknown) | null; isOpen: boolean; regExp?: RegExp } = { work: null, isOpen: true };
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
  const box = { regExp: new RegExp(pattern, flags), begun: 0, refused: 0 };
  const rounds = 300;
  let changes = 0;
  const values = [3, "6", { valueOf: () => 9 }, 2.5, 0];
  const assign = (regExp: RegExp, i: number) => (regExp.lastIndex = i);
  const stores: ((regExp: RegExp, i: number) => unknown)[] = [assign, (regExp, i) => assign(regExp, [i] as any)];
  if (flags)
    stores.push(
      regExp => regExp.exec(text),
      regExp => regExp.test(text),
      regExp => text.replace(regExp, ""),
      assign,
    );
  const thread = new Thread(() => {
    for (let round = 0, last; round < rounds; round++) {
      while (box.regExp === last);
      const regExp = (last = box.regExp);
      regExp.lastIndex = 1;
      Atomics.add(box, "begun", 1);
      try {
        for (let i = 1; ; i++) stores[round % stores.length]!(regExp, i);
      } catch {
        if (regExp.lastIndex !== values[round % values.length]) changes++;
        Atomics.add(box, "refused", 1);
      }
    }
  });
  for (let round = 0; round < rounds; round++) {
    const { regExp } = box;
    while (Atomics.load(box, "begun") === round);
    const lastIndex = values[round % values.length];
    Reflect.set(regExp, "lastIndex", lastIndex);
    Object.defineProperty(regExp, "lastIndex", { writable: false });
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
        disturb(regExp);
        return regExp.lastIndex;
      }),
    );
  },

  "replace() stores zero"() {
    startOtherThread();
    const regExps = [words, constructed, /b/g, /bb c/g, /x/g, /x+y/g, /\u4e16/g];
    const replace = (regExp: RegExp) => {
      disturb(regExp);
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

  "a match that converts lastIndex"() {
    startOtherThread();
    return repeat(() =>
      [3, 6.5, "9", { valueOf: () => 3 }, 50, -1].map(start => {
        Reflect.set(word, "lastIndex", start);
        disturb(word);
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
      for (const regExp of regExps) regExp.test("");
      return [areKept, regExps.every(regExp => regExp.lastIndex === 0)];
    });
  },

  "a RegExp that is neither global nor sticky"() {
    startOtherThread();
    const holders: { lastIndex: number }[] = [/b+/, { lastIndex: 0 }];
    return repeat(() =>
      holders.flatMap(holder =>
        [1, 1, 5].flatMap(position => {
          disturb(holder as RegExp);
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

  "the last store of this thread"() {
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

  "loops that begin at zero"() {
    const regExp = /\d+/g;
    regExp.test(numbers);
    function count() {
      let matches = 0;
      for (let i = 0; i < 200; i++) while (regExp.exec(numbers)) matches++;
      return matches;
    }
    return [...[0, 1, 2, 3].map(() => new Thread(count)).map(thread => thread.join()), regExp.lastIndex];
  },

  "a carrier that is used again"() {
    const regExps = Array.from({ length: 300 }, () => /\w+ ?/y);
    const seen = new Set<number>();
    const endings = [() => {}, () => JSON.parse("{"), async () => await null, () => new Promise(setImmediate)];
    for (const end of [...endings, ...endings]) {
      const thread = new Thread(() => {
        for (const regExp of regExps) (seen.add(regExp.lastIndex), regExp.test(text));
        return end();
      });
      try {
        thread.join();
      } catch {}
    }
    return [...seen];
  },

  async "threads that wait"() {
    const lock = new Lock();
    const waits: (() => unknown)[] = [
      () => new Thread(() => (word.lastIndex = 1)).join(),
      () => new Thread(() => Bun.gc(true)).join(),
      () => lock.hold(() => new Thread(() => {}).join()),
      () => new Thread(() => Bun.gc(true)).asyncJoin(),
      () => new Promise(setImmediate),
    ];
    const regExps = [word, ...Array.from({ length: 599 }, () => /\w+ ?/y)];
    async function countMistakes(length: number) {
      const own = regExps.slice(0, length);
      let mistakes = 0;
      for (const [round, wait] of waits.entries()) {
        const valueAt = (i: number) => ((i + round) % 4 === 3 ? 0 : length + round + i);
        own.forEach((regExp, i) => Reflect.set(regExp, "lastIndex", i === 100 ? [valueAt(i)] : valueAt(i)));
        await wait();
        mistakes += own.filter((regExp, i) => Number(regExp.lastIndex) !== valueAt(i)).length;
      }
      return mistakes;
    }
    return Promise.all([1, 8, 20, 600].map(length => new Thread(countMistakes, length).asyncJoin()));
  },

  "threads that change carriers"() {
    const regExps = Array.from({ length: 20 }, () => /\d+/g);
    const lock = new Lock();
    const condition = new Condition();
    let turn = 0;
    function takeTurns(index: number) {
      const found: unknown[] = [];
      for (let i = 0; i < 20; i++) {
        found.push(...new Set(regExps.slice(0, 1 + 6 * index).map(regExp => regExp.exec(numbers)?.[0])));
        lock.hold(() => {
          while (turn % 4 !== index) condition.wait(lock);
          turn++;
          condition.notifyAll();
        });
      }
      return found.join();
    }
    return [...new Set([0, 1, 2, 3].map(index => new Thread(takeTurns, index)).map(thread => thread.join()))];
  },

  // A new RegExp at the address of a dead one must not get its value.
  "RegExps that die while their thread waits"() {
    const thread = new Thread(() => {
      let mistakes = 0;
      let alive = 0;
      for (let round = 0; round < 4; round++) {
        for (let i = 0; i < 2000; i++) {
          const regExp = (mailbox.regExp = new RegExp(pattern, "y"));
          mistakes += regExp.lastIndex;
          regExp.test(text);
        }
        alive = new Thread(() => (Bun.gc(true), heapStats().objectTypeCounts.RegExp!)).join();
      }
      return [mistakes, alive < 1000];
    });
    return thread.join();
  },

  "a RegExp that no other thread gets"() {
    const stepAndRead = (holder: any) => (holder.test?.(text), holder.lastIndex);
    return repeat(() => {
      const clone = structuredClone(/\w+ ?/g);
      const found = [(clone.test(text), clone.lastIndex), stepAndRead(clone), stepAndRead({ lastIndex: 7 })];
      const sharedLater = /\w+ ?/y;
      found.push(RegExp(clone).lastIndex, (sharedLater.test(text), sharedLater.lastIndex));
      return [...found, new Thread(() => RegExp(sharedLater).lastIndex).join(), sharedLater.lastIndex];
    });
  },

  "a match that does not use lastIndex converts it"() {
    const regExp = /b+/;
    let calls = 0;
    Reflect.set(regExp, "lastIndex", { valueOf: () => calls++ });
    const match = () => repeat(() => regExp.test(text));
    return [new Thread(() => (match(), regExp.lastIndex)).join(), calls, (match(), calls)];
  },

  "an object in lastIndex does not outlive its use"() {
    const kept = Array.from({ length: 200 }, () => new RegExp(pattern, "y"));
    for (const regExp of kept) {
      const other = (mailbox.regExp = new RegExp(pattern, "y"));
      Reflect.set(other, "lastIndex", new WeakSet([other]));
      Object.assign(other.lastIndex, { other });
      Reflect.set((mailbox.regExp = regExp), "lastIndex", new WeakSet());
    }
    const count = () => (Bun.gc(true), Math.round((heapStats().objectTypeCounts.WeakSet ?? 0) / 100));
    const before = count();
    for (const regExp of kept) regExp.lastIndex = 1;
    return [before, count(), kept.every(regExp => regExp.lastIndex === 1)];
  },

  "a species constructor that returns a RegExp of the program"() {
    const regExp = Object.assign(/\w+ ?/g, {
      constructor: { [Symbol.species]: new Proxy(Object, { construct: () => words }) },
    });
    const matches = text.matchAll(regExp);
    matches.next();
    words.lastIndex = 6;
    return [new Thread(() => words.lastIndex).join(), matches.next().value?.index];
  },

  "a step of an iterator that throws"() {
    class Refusing extends RegExp {
      exec(subject: string) {
        const match = super.exec(subject);
        if (match?.index === 3) throw new Error();
        return match;
      }
    }
    const matches = text.matchAll(new Refusing(words));
    function next() {
      try {
        return matches.next().value?.index;
      } catch {
        return "threw";
      }
    }
    return [next(), new Thread(next).join(), next()];
  },

  "what is given to another thread"() {
    class Subclass extends RegExp {}
    class LeavesString extends RegExp {
      exec(subject: string) {
        const match = super.exec(subject);
        Reflect.set(this, "lastIndex", String(this.lastIndex));
        return match;
      }
    }
    function* scanWith(regExp: RegExp) {
      for (let match; (match = regExp.exec(text));) yield match;
    }
    const iterators = [
      text.matchAll(words),
      text.matchAll(new Subclass(words)),
      text.matchAll(new LeavesString(words)),
      scanWith(/\w+/g),
    ];
    return iterators.map(iterator => {
      const next = () => iterator.next().value?.index;
      return [next(), new Thread(next).join(), next()].join();
    });
  },

  "an iterator's position reaches the next thread as an index"() {
    return [true, 2.5, "3", -1, "2:word", 3n, Object(3)].map(position => {
      let seen: unknown;
      class Leaves extends RegExp {
        exec(subject: string) {
          seen = this.lastIndex;
          const match = super.exec(subject);
          Reflect.set(this, "lastIndex", position);
          return match;
        }
      }
      const matches = text.matchAll(new Leaves(".", "g"));
      matches.next();
      new Thread(() => matches.next()).join();
      return seen;
    });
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

  "freezing while another thread stores": () => freezeUnderStores("y") + freezeUnderStores("g"),
  "freezing one that is neither global nor sticky": () => freezeUnderStores(""),

  async "synchronization changes nothing"() {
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

  // Two threads take turns to settle what the loop awaits. They use plain variables, so that only the awaits synchronize.
  async "a loop that awaits other threads"() {
    const regExp = /\d+/g;
    const found: string[] = [];
    const next: ((() => void) | null)[] = [null, null];
    let isDone = false;
    const threads = [0, 1].map(
      index =>
        new Thread(async () => {
          while (!isDone) {
            const resolve = next[index];
            if (resolve) {
              next[index] = null;
              resolve();
            }
            await null;
          }
        }),
    );
    (async () => {
      for (let match; found.length <= 20 && (match = regExp.exec(numbers));) {
        const index = found.push(match[0]) & 1;
        await new Promise<void>(resolve => queueMicrotask(() => (next[index] = resolve)));
      }
      isDone = true;
    })();
    await Promise.all(threads.map(thread => thread.asyncJoin()));
    return found.join();
  },

  async "an async generator that awaits another thread"() {
    const { promise, resolve } = Promise.withResolvers<void>();
    const generator = (async function* () {
      words.test(text);
      await promise;
      yield words.exec(text)?.index;
      yield words.exec(text)?.index;
      yield words.exec(text)?.index;
    })();
    const first = generator.next();
    new Thread(() => resolve()).join();
    const found = [(await first).value, (await generator.next()).value];
    for await (const index of generator) return [...found, index];
  },

  "turns under a Lock"() {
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
