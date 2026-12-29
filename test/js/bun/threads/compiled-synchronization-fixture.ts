// Lock, Condition and Atomics where compiled code does them in line. Prints the name of each case that has passed. Arguments: [case] [scale].
import { edenGC } from "bun:jsc";

const scale = Number(process.argv[3] ?? 1);

function same(actual: unknown, expected: unknown) {
  if (!Object.is(actual, expected)) throw new Error(`expected ${String(expected)}, got ${String(actual)}`);
}
// The build knows nothing of what comes out.
const hidden = (value: unknown): any => (new WeakRef([value]).deref() as any)[scale > 0 ? 0 : "x"];

function onThreads<T>(count: number, body: (index: number) => T): T[] {
  return Array.from({ length: count }, (_, index) => new Thread(body, index)).map(thread => thread.join());
}

function outcomeOf(body: () => unknown) {
  try {
    return body();
  } catch (error) {
    return `${(error as Error).name}: ${(error as Error).message}`;
  }
}

function waitFor(view: Int32Array<SharedArrayBuffer>, index: number, value: number) {
  for (let spins = 0, seen; (seen = Atomics.load(view, index)) < value; spins++) {
    if (spins > 100000) Atomics.wait(view, index, seen, 0.1);
  }
}

class Queue {
  lock = new Lock();
  notEmpty = new Condition();
  notFull = new Condition();
  items: number[] = [];

  send(item: number) {
    this.lock.hold(() => {
      while (this.items.length === 3) this.notFull.wait(this.lock);
      this.items.push(item);
      this.notEmpty.notify();
    });
  }

  receive() {
    const item = this.lock.hold(() => {
      while (!this.items.length) this.notEmpty.wait(this.lock);
      return this.items.shift()!;
    });
    this.notFull.notify();
    return item;
  }
}

class Link {
  constructor(
    readonly payload: number[],
    public next: Link | null,
  ) {}
}

class Fields {
  loose: any = 0;
  amount: number = 0;
  flag: boolean = false;
  link: Link | null = null;
  text: string = "";
}

type Step = (o: Fields, a: any, b: any) => unknown;
const steps: [string, string, Step][] = [
  ["load", "loose", o => Atomics.load(o, "loose")],
  ["store", "loose", (o, a) => Atomics.store(o, "loose", a)],
  ["exchange", "loose", (o, a) => Atomics.exchange(o, "loose", a)],
  ["compareExchange", "loose", (o, a, b) => Atomics.compareExchange(o, "loose", a, b)],
  ["add", "loose", (o, a) => Atomics.add(o, "loose", +a)],
  ["sub", "loose", (o, a) => Atomics.sub(o, "loose", +a)],
  ["and", "loose", (o, a) => Atomics.and(o, "loose", +a)],
  ["or", "loose", (o, a) => Atomics.or(o, "loose", +a)],
  ["xor", "loose", (o, a) => Atomics.xor(o, "loose", +a)],
  ["load", "amount", o => Atomics.load(o, "amount")],
  ["exchange", "amount", (o, a) => Atomics.exchange(o, "amount", a)],
  ["compareExchange", "amount", (o, a, b) => Atomics.compareExchange(o, "amount", a, b)],
  ["add", "amount", (o, a) => Atomics.add(o, "amount", +a)],
  ["sub", "amount", (o, a) => Atomics.sub(o, "amount", +a)],
  ["or", "amount", (o, a) => Atomics.or(o, "amount", +a)],
  ["load", "flag", o => Atomics.load(o, "flag")],
  ["exchange", "flag", (o, a) => Atomics.exchange(o, "flag", a)],
  ["compareExchange", "flag", (o, a, b) => Atomics.compareExchange(o, "flag", a, b)],
  ["load", "link", o => Atomics.load(o, "link")],
  ["exchange", "link", (o, a) => Atomics.exchange(o, "link", a)],
  ["compareExchange", "link", (o, a, b) => Atomics.compareExchange(o, "link", a, b)],
  ["store", "text", (o, a) => Atomics.store(o, "text", a)],
  ["compareExchange", "text", (o, a, b) => Atomics.compareExchange(o, "text", a, b)],
];

const cases: Record<string, () => unknown> = {
  holdExcludes() {
    const outer = new Lock();
    const inner = new Lock();
    const totals = { count: 0 };
    const view = new Float64Array(1);
    const turns = 100000 * scale;
    let variable = 0;
    onThreads(4, () => {
      for (let i = 0; i < turns; i++) {
        outer.hold(() => {
          totals.count++;
          inner.hold(() => view[0]++);
          variable++;
        });
        inner.hold(() => view[0]++);
      }
    });
    same(`${totals.count} ${variable} ${view[0]}`, `${4 * turns} ${4 * turns} ${8 * turns}`);
  },

  holdEndsWhenItThrows() {
    const outer = new Lock();
    const inner = new Lock();
    const caught = onThreads(3, () => {
      let count = 0;
      for (let i = 0; i < 3000; i++) {
        try {
          const result = outer.hold(() => {
            try {
              return inner.hold(() => {
                if (i % 3) throw i;
                return i;
              });
            } catch (error) {
              if (i % 3 === 2) throw error;
              return inner.hold(() => error);
            }
          });
          same(result, i);
        } catch (error) {
          same(error, i);
          count++;
        }
      }
      return count;
    });
    same(caught.join(), "1000,1000,1000");
  },

  holdEndsWhenStackOverflows() {
    const locks: Lock[] = [];
    function descend(): number {
      const lock = new Lock();
      locks.push(lock);
      return lock.hold(() => descend() + 1);
    }
    same(String(onThreads(1, () => outcomeOf(descend))[0]).split(":")[0], "RangeError");
    for (const lock of locks) lock.hold(() => {});
  },

  refusedHoldLeavesLockAsItIs() {
    const lock = new Lock();
    const again = () => outcomeOf(() => lock.hold(() => "free"));
    for (let i = 0; i < 3; i++) {
      lock.hold(() => {
        same(again(), "Error: Lock is not recursive");
        same(
          outcomeOf(() => lock.hold(hidden(1))),
          "TypeError: Lock.prototype.hold requires a function",
        );
        same(again(), "Error: Lock is not recursive");
      });
      for (const receiver of [1, undefined, {}, new Condition()]) {
        same(
          outcomeOf(() => lock.hold.call(hidden(receiver), () => 1)),
          "TypeError: Lock.prototype.hold called on an incompatible receiver",
        );
      }
      same(again(), "free");
    }
  },

  // It would not be if this program extended Lock or stored to a property of that name.
  holdIsCompiled() {
    const isCompiled = () => new Error().stack!.split("\n")[2].includes("hold (native");
    same(new Lock().hold(isCompiled), true);
    same(hidden(new Lock()).hold(isCompiled), true);
    same(hidden((lock: Lock) => lock.hold(isCompiled))(new Lock()), true);
  },

  async holdsOfCoroutines() {
    const lock = new Lock();
    let count = 0;
    function* counted() {
      for (let i = 0; i < 2000; i++) yield lock.hold(() => count++);
    }
    async function run() {
      for (const _ of counted()) {
        await lock.hold(async () => {
          count++;
          await null;
          lock.hold(() => count++);
        });
      }
    }
    await Promise.all([new Thread(run).asyncJoin(), new Thread(run).asyncJoin(), run()]);
    same(count, 18000);
  },

  async asyncWaitEndsHold() {
    const lock = new Lock();
    const condition = new Condition();
    const stage = new Int32Array(new SharedArrayBuffer(4));
    const other = new Thread(() => {
      waitFor(stage, 0, 1);
      return lock.hold(() => {
        Atomics.store(stage, 0, 2);
        waitFor(stage, 0, 3);
        same(condition.notify(), 1);
        return outcomeOf(() => lock.hold(() => "free"));
      });
    });
    const woken = lock.hold(() => {
      same(new Error().stack!.includes("hold (native"), true);
      const promise = condition.asyncWait(lock);
      Atomics.store(stage, 0, 1);
      waitFor(stage, 0, 2);
      return promise;
    });
    Atomics.store(stage, 0, 3);
    same(other.join(), "Error: Lock is not recursive");
    hidden(await woken)();
  },

  // The release comes about when the other thread stops spinning, behind stores that miss the cache, and no other follows it.
  onlyReleaseWakesSleeper() {
    const lock = new Lock();
    const stage = new Int32Array(new SharedArrayBuffer(256));
    const far = new Int32Array(1 << 24).fill(1);
    const rounds = 3000 * scale;
    onThreads(2, isWaiter => {
      for (let round = 1; round <= rounds; round++) {
        if (isWaiter) {
          waitFor(stage, 0, round);
          lock.hold(() => {});
          Atomics.store(stage, 32, round);
          continue;
        }
        lock.hold(() => {
          Atomics.store(stage, 0, round);
          for (const end = performance.now() + Math.random() * 0.04; performance.now() < end;);
          for (let i = 0; i < 24; i++) far[Math.imul(round * 24 + i, 0x9e3779b1) >>> 8] = i;
        });
        waitFor(stage, 32, round);
      }
    });
  },

  // Long enough for the waiters to stop looking by themselves.
  async longHoldWakesWaiters() {
    for (const isAsync of [false, true]) {
      const lock = new Lock();
      const waiter = lock.hold(() => {
        const thread = new Thread(() => (isAsync ? lock.asyncHold(() => 1) : lock.hold(() => 1)));
        Bun.sleepSync(200);
        return thread;
      });
      same(await waiter.join(), 1);
    }
  },

  async oldLocksKeepTheirWaiters() {
    const locks = Array.from({ length: 300 }, () => new Lock());
    Bun.gc(true);
    const results = locks.map((lock, i) => lock.asyncHold(() => i));
    edenGC();
    for (let i = 0; i < 300; i++) results.push(new Lock().asyncHold(() => 300 + i));
    (await Promise.all(results)).forEach((result, i) => same(result, i));
  },

  async waitersGetTheirTurn() {
    const lock = new Lock();
    const state = { turns: 0, inside: 0, hasBegun: false };
    const visit = (turns: number) => {
      same(++state.inside, 1);
      state.hasBegun = !turns;
      for (const end = performance.now() + 2; performance.now() < end;);
      state.inside--;
      return (state.turns += turns);
    };
    const greedy = new Thread(() => {
      while (lock.hold(() => visit(0)) < 20);
    });
    for (let i = 0; i < 20; i++) {
      while (!state.hasBegun);
      if (i < 10) lock.hold(() => visit(1));
      else await lock.asyncHold(() => visit(1));
    }
    greedy.join();
  },

  // On one carrier a sleeper that is merely woken cannot win the lock, because it does not run until the holder blocks.
  sleeperIsHandedTheLock() {
    onThreads(1, () => {
      let fairRounds = 0;
      for (let round = 0; round < 20; round++) {
        const lock = new Lock();
        const state = { hasStarted: false, hadTurn: false };
        const sleeper = lock.hold(() => {
          const thread = new Thread(() => ((state.hasStarted = true), lock.hold(() => (state.hadTurn = true))));
          while (!state.hasStarted) Atomics.wait(state, "hasStarted", false, 1);
          // The lock is fair to a waiter after a millisecond.
          Atomics.wait(state, "hadTurn", false, 3);
          return thread;
        });
        fairRounds += Number(lock.hold(() => state.hadTurn));
        sleeper.join();
      }
      same(fairRounds > 10, true);
    });
  },

  queueDeliversEachItemOnce() {
    const queue = new Queue();
    const count = 3000 * scale;
    const received = new Uint8Array(3 * count);
    onThreads(6, index => {
      for (let i = 0; i < count; i++) {
        if (index < 3) queue.send(index * count + i);
        else received[queue.receive()]++;
      }
    });
    same(
      received.every(times => times === 1),
      true,
    );
  },

  notifyAllCountsAndWakes() {
    const lock = new Lock();
    const condition = new Condition();
    let arrived = 0;
    onThreads(5, () => {
      for (let round = 1; round <= 300 * scale; round++) {
        lock.hold(() => {
          if (++arrived === round * 5)
            same(`${condition.notify()} ${condition.notifyAll()} ${condition.notify()}`, "1 3 0");
          while (arrived < round * 5) condition.wait(lock);
        });
      }
    });
  },

  eachIsSynchronizationPointOfLastIndex() {
    const lock = new Lock();
    const condition = new Condition();
    const counter = { hits: 0 };
    const words = /\w+/g;
    const mail = { asked: 0, answered: 0 };
    const other = new Thread(() => {
      Atomics.add(counter, "hits", 1);
      while (mail.asked >= 0) {
        // On ARM64 the plain store to `asked` can arrive before the 1, which would then replace the 2.
        if (mail.asked <= mail.answered || words.lastIndex !== 1) continue;
        words.lastIndex = 2;
        Atomics.add(mail, "answered", 1);
      }
    });
    function diverge() {
      words.lastIndex = 1;
      for (mail.asked++; mail.answered < mail.asked;);
      same(words.lastIndex, 1);
    }
    const seen: number[] = [];
    for (let i = 0; i < 2; i++) {
      seen.push((diverge(), lock.hold(() => words.lastIndex)));
      seen.push((lock.hold(() => diverge()), words.lastIndex));
      seen.push((diverge(), condition.notify(), words.lastIndex));
      seen.push((diverge(), Atomics.load(counter, "hits"), words.lastIndex));
      seen.push((diverge(), Atomics.add(counter, "hits", 1), words.lastIndex));
      seen.push((diverge(), Atomics.compareExchange(counter, "hits", -1, 0), words.lastIndex));
    }
    mail.asked = -1;
    other.join();
    same(seen.join(""), "222222222222");
  },

  conversionUnderLockSeesNewMethod() {
    for (let round = 0; round < 8 * scale; round++) {
      class Base {}
      class Derived extends Base {
        x = 1;
      }
      const lock = new Lock();
      const change = { isMade: false };
      const turns = new Int32Array(new SharedArrayBuffer(4));
      const reader = new Thread(() => {
        const o = hidden(new Derived());
        const bytes = new Uint8Array(1 << 22);
        for (let turn = 0; ; turn++) {
          Atomics.store(turns, 0, turn);
          bytes.fill(turn);
          let number = 0;
          if (lock.hold(() => ((number = o * 1), change.isMade))) return number;
        }
      });
      waitFor(turns, 0, 30);
      hidden(Base.prototype).valueOf = () => round;
      lock.hold(() => (change.isMade = true));
      same(reader.join(), round);
    }
  },

  threadLocalsAreApart() {
    const local = new ThreadLocal<number>();
    onThreads(3, index => {
      same(local.value, undefined);
      local.value = index;
      for (let i = 0; i < 1000; i++) local.value = local.value! + 1;
      same(local.value, index + 1000);
    });
    same(local.value, undefined);
  },

  // More of them than compiled code remembers the places of. A new one can have the address of a dead one.
  threadLocalsKeepTheirValues() {
    const kept = Array.from({ length: 100 }, () => new ThreadLocal<{ owner: number; turn: number }>());
    const useThem = (owner: number) => {
      for (let turn = 0; turn < 40; turn++) {
        for (const local of kept) {
          const value = local.value;
          same(value?.owner, turn ? owner : undefined);
          same(value?.turn, turn ? turn - 1 : undefined);
          local.value = { owner, turn };
        }
        for (let i = 0; i < 50; i++) {
          const short = new ThreadLocal<number>();
          same(short.value, undefined);
          short.value = turn;
          same(short.value, turn);
        }
        if (turn % 2 === 0) turn % 4 ? edenGC() : Bun.gc(true);
      }
    };
    const threads = [1, 2, 3, 4].map(owner => new Thread(useThem, owner));
    useThem(0);
    for (const thread of threads) thread.join();
    for (const local of kept) same(local.value!.owner, 0);
  },

  // A read of one that its thread has not set keeps nothing.
  readsOfUnsetThreadLocalsAreFree() {
    const locals = Array.from({ length: 1000 }, () => new ThreadLocal());
    const countSet = () => {
      let set = 0;
      for (const local of locals) if (local.value !== undefined) set++;
      return set;
    };
    for (let i = 0; i < 100; i++) same(new Thread(countSet).join(), 0);
    Bun.gc(true);
    const before = process.memoryUsage.rss();
    for (let i = 0; i < 3000; i++) same(new Thread(countSet).join(), 0);
    const megabytes = (process.memoryUsage.rss() - before) / 1e6;
    if (megabytes > 100) throw new Error(`${megabytes} MB`);
  },

  // Each new one can move the values of the others, and make compiled code forget where one of them is.
  threadLocalsAreFoundWhileTheyMove() {
    onThreads(2, () => {
      const count = new ThreadLocal<number>();
      count.value = 0;
      const others: ThreadLocal<number>[] = [];
      for (let i = 1; i <= 300; i++) {
        const local = new ThreadLocal<number>();
        local.value = i;
        others.push(local);
        count.value = count.value! + 1;
        for (const other of others) other.value = other.value! + 1;
        same(count.value, i);
      }
      for (const [i, local] of others.entries()) same(local.value, i + 1 + 300 - i);
    });
  },

  // The Threads take turns on their carriers, and can go on on another one.
  threadLocalsFollowTheirThread() {
    const [number, object] = [new ThreadLocal<number>(), new ThreadLocal<{ owner: number; turns: number }>()];
    const [lock, moved, turn] = [new Lock(), new Condition(), { of: 0 }];
    const threads = 20;
    const turns = onThreads(threads, owner => {
      number.value = owner;
      object.value = { owner, turns: 0 };
      const more: ThreadLocal<number>[] = [];
      for (let round = 0; round < 20; round++) {
        lock.hold(() => {
          while (turn.of % threads !== owner) {
            same(number.value, owner);
            moved.wait(lock);
            same(number.value, owner);
            same(object.value!.owner, owner);
          }
          turn.of++;
          moved.notifyAll();
        });
        object.value!.turns++;
        // The table of this thread's values grows on whichever carrier it is.
        for (let i = 0; i < 5; i++) {
          const local = new ThreadLocal<number>();
          local.value = round;
          more.push(local);
        }
        for (const [i, local] of more.entries()) same(local.value, Math.floor(i / 5));
        const child = new Thread(() => {
          same(number.value, undefined);
          return (number.value = -1);
        });
        same(child.join(), -1);
        same(number.value, owner);
      }
      return object.value!.turns;
    });
    for (const count of turns) same(count, 20);
    same(number.value, undefined);
  },

  // An element of an array goes through the runtime.
  atomicsAgreeWithRuntime() {
    const numbers = [0, -0, 1, -1, 5, hidden(2.5) * 2, 0.5, NaN, 2 ** 31 - 1, -(2 ** 31), 2 ** 31, 2 ** 53, Infinity];
    const texts = ["ab", hidden("a") + "b", ""];
    const links = [null, new Link([], null), new Link([], null)];
    const all = [...numbers, ...texts, ...links, true, false, undefined, 2n ** 70n, hidden(2n) ** 70n];
    const valuesOf: Record<string, unknown[]> = {
      loose: all,
      amount: numbers,
      flag: [true, false],
      link: links,
      text: texts,
    };
    const o = new Fields();
    const compare = () => {
      for (const [name, key, step] of steps) {
        const values = valuesOf[key];
        const operands = name === "compareExchange" ? all : name.length > 3 ? values : numbers;
        for (const before of values) {
          for (const operand of operands) {
            const model = [(hidden(o)[key] = before)];
            const replacement = values[1];
            same(
              outcomeOf(() => step(o, operand, replacement)),
              outcomeOf(() => hidden(Atomics)[name](model, 0, operand, replacement)),
            );
            same(hidden(o)[key], model[0]);
          }
        }
      }
    };
    onThreads(1, compare);
    compare();
  },

  atomicsLoseNoUpdate() {
    const o = new Fields();
    const turns = 100000 * scale;
    o.loose = 2 ** 31 - 4 * turns;
    o.amount = -turns;
    let guarded = 0;
    onThreads(4, () => {
      for (let i = 0; i < turns; i++) {
        Atomics.add(o, "loose", 1);
        Atomics.sub(o, "amount", -1);
        for (
          let seen = Atomics.load(o, "amount");
          seen !== (seen = Atomics.compareExchange(o, "amount", seen, seen + 1));
        );
        if (i % 100) continue;
        while (Atomics.exchange(o, "flag", true));
        guarded++;
        Atomics.store(o, "flag", false);
      }
    });
    same(`${o.loose} ${o.amount} ${guarded}`, `${2 ** 31} ${7 * turns} ${turns / 25}`);
  },

  // Fields that hold only Booleans are one byte each.
  atomicsOnNeighboringBytes() {
    class Gates {
      left: boolean = false;
      right: boolean = false;
      isOpen: boolean = true;
    }
    const gates = new Gates();
    const passed = [0, 0];
    onThreads(4, index => {
      for (let i = 0; i < 20000 * scale; i++) {
        if (index & 1) while (Atomics.exchange(gates, "left", true) === true);
        else while (Atomics.compareExchange(gates, "right", false, true) !== false);
        passed[index & 1]++;
        same(index & 1 ? gates.left : gates.right, Atomics.load(gates, "isOpen"));
        same(index & 1 ? Atomics.store(gates, "left", false) : Atomics.store(gates, "right", false), false);
      }
    });
    same(passed.join(), `${40000 * scale},${40000 * scale}`);
    same(JSON.stringify(gates), '{"left":false,"right":false,"isOpen":true}');
  },

  atomicsKeepWhatTheyStore() {
    const holders = Array.from({ length: 200 }, () => new Fields());
    Bun.gc(true);
    for (let round = 0; round < 6 * scale; round++) {
      onThreads(2, () => {
        for (const o of holders) {
          const link = new Link([round], null);
          do link.next = Atomics.load(o, "link");
          while (Atomics.compareExchange(o, "link", link.next, link) !== link.next);
        }
        let garbage: Link[] = [];
        for (let i = 0; i < 500000; i++) garbage[i & 63] = new Link([-1], null);
        return garbage;
      });
    }
    for (const o of holders) {
      let left = 12 * scale;
      for (let link = o.link; link; link = link.next) same(link.payload[0], --left >> 1);
      same(left, 0);
    }
  },

  atomicsSeeFrozenAndDeletedFields() {
    class Gauge {
      level: any = 0;
    }
    const changes: ((o: any) => unknown)[] = [
      o => hidden(Object).freeze(o),
      o => hidden(Reflect).deleteProperty(o, "level"),
      o => hidden(Object).defineProperty(o, "level", { writable: false }),
      o => hidden(Object).defineProperty(o, "level", { get: () => 1 }),
    ];
    for (const change of changes) {
      const gauge = new Gauge();
      const writers = [0, 1].map(
        adds =>
          new Thread(outcomeOf, () => {
            for (;;) adds ? Atomics.add(gauge, "level", 1) : Atomics.store(gauge, "level", 1);
          }),
      );
      while (!Atomics.load(gauge, "level"));
      change(gauge);
      for (const writer of writers) same(String(writer.join()).split(":")[0], "TypeError");
    }
  },

  // One thread says that it will sleep and then asks for a flag. The other raises the flag and then asks whether it sleeps.
  // Stores that miss the cache hold the first store back.
  loadsComeBehindEarlierStores() {
    class Flag {
      raised = 0;
    }
    const far = new Int32Array(1 << 23).fill(1);
    const name = hidden("raised");
    const { load, compareExchange } = hidden({ load: Atomics.load, compareExchange: Atomics.compareExchange });
    const [sleeping, raised, started] = [0, 32, 64];
    const rounds = Math.ceil(20000 * scale);
    const failures: number[] = [];
    for (let way = 0; way < 9; way++) {
      const words = new Int32Array(new SharedArrayBuffer(512));
      const seenBySleeper = new Int32Array(rounds);
      const seenByWaker = new Int32Array(rounds).fill(rounds);
      // This thread owns it, so its lock is no fence here.
      const flag: any = new Flag();
      const waker = new Thread(() => {
        Atomics.store(words, started, 1);
        for (let round = 1; round < rounds; round++) {
          if (way === 6) Atomics.store(words, raised, round);
          else Atomics.store(flag, "raised", round);
          seenByWaker[round] = Atomics.load(words, sleeping);
          waitFor(words, sleeping, round);
        }
      });
      waitFor(words, started, 1);
      for (let round = 1; round < rounds; round++) {
        let seen = flag.raised;
        for (let i = 0; i < 8; i++) far[Math.imul((way * rounds + round) * 8 + i + seen, 0x9e3779b1) >>> 9] = 1;
        words[sleeping] = round;
        if (way === 0) seen = Atomics.load(flag, "raised");
        else if (way === 1) seen = Atomics.compareExchange(flag, "raised", -1, 0);
        else if (way === 2) seen = Atomics.load(flag, name);
        else if (way === 3) seen = Atomics.compareExchange(flag, name, -1, 0);
        else if (way === 4) seen = load(flag, name);
        else if (way === 5) seen = compareExchange(flag, name, -1, 0);
        else if (way === 6) seen = Atomics.load(words, raised);
        else if (way === 7) seen = Atomics.wait(flag, "raised", seen, 0) === "timed-out" ? seen : rounds;
        else seen = Atomics.waitAsync(flag, "raised", seen, 0).value === "timed-out" ? seen : rounds;
        seenBySleeper[round] = seen;
      }
      waker.join();
      // In the round whose flag the sleeper has missed, the waker has seen that it sleeps.
      failures.push(seenBySleeper.filter((seen, round) => seen + 1 < rounds && seenByWaker[seen + 1] < round).length);
    }
    same(failures.join(), "0,0,0,0,0,0,0,0,0");
  },
};

for (const name of process.argv[2] && process.argv[2] !== "all" ? [process.argv[2]] : Object.keys(cases)) {
  await cases[name]();
  console.log(name);
}
