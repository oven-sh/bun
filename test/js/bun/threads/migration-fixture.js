import { Database } from "bun:sqlite";
import assert from "node:assert";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, createHmac } from "node:crypto";
import fs from "node:fs";
import { PassThrough } from "node:stream";
import { StringDecoder } from "node:string_decoder";

const many = (count, run) => Array.from({ length: count }, (_, i) => new Thread(run, i));
const joinAll = threads => threads.map(thread => thread.join());
const COUNT = 24;

function barrierOfCondition(count) {
  const [lock, condition] = [new Lock(), new Condition()];
  let arrived = 0;
  return () =>
    lock.hold(() => {
      const end = arrived - (arrived % count) + count;
      if (++arrived === end) condition.notifyAll();
      while (arrived < end) condition.wait(lock);
    });
}

function barrierOfAtomics(count) {
  const gate = { arrived: 0, round: 0 };
  return () => {
    const round = Atomics.load(gate, "round");
    if (Atomics.add(gate, "arrived", 1) % count === count - 1) {
      Atomics.add(gate, "round", 1);
      Atomics.notify(gate, "round");
    }
    while (Atomics.load(gate, "round") === round) Atomics.wait(gate, "round", round);
  };
}

// Calls it on many Threads, with a function that waits for all of them.
function withEachBarrier(run) {
  return [barrierOfCondition(COUNT), barrierOfAtomics(COUNT)].map(meet => joinAll(many(COUNT, i => run(i, meet))));
}

class Point {
  constructor(x, y) {
    this.x = x;
    this.y = y;
  }
}

// Nothing but its frame has what it uses after the wait.
function descend(depth, seed, meet) {
  const [half, text, big] = [seed / 2 + 0.25, `n${seed}`, BigInt(seed) << 70n];
  const points = Array.from({ length: 20 }, (_, i) => new Point(seed + i, [text + i]));
  const counts = new Map([[text, seed]]);
  let sum = 0;
  for (let i = 0; i < 2; i++) {
    sum += depth ? descend(depth - 1, seed * 3 + i, meet) : (meet(), 1);
    points.push(new Point(sum, [text]));
    counts.set(text, counts.get(text) + points.length);
  }
  for (const { x, y } of points) sum += x + y[0].length;
  return (sum + half * 4 + counts.get(text) + Number(big >> 70n)) % 1_000_003;
}

class Tagged extends Error {
  constructor(message, options) {
    super(message, options);
    this.tag = 1;
  }
}
/** @param {Tagged} from @param {Tagged} to */
function copyTag(from, to, meet, addend) {
  const tag = from.tag;
  meet();
  to.tag = tag + addend;
  return Object.values(to)[0];
}

const cases = {
  "frames keep their values"() {
    const expected = Array.from({ length: COUNT }, (_, i) => descend(6, i, () => {}));
    assert.deepStrictEqual(
      withEachBarrier((i, meet) => descend(6, i, meet)),
      [expected, expected],
    );
  },

  // On ARM64 a callee keeps eight doubles and six integers for its caller.
  "numbers stay in their registers"() {
    function mix(seed, meet) {
      let [a, b, c, d, e, f, g, h] = [seed / 2, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5];
      let [p, q, r, s] = [seed | 0, 1, 2, 3];
      for (let round = 0; round < 20; round++) {
        meet();
        ((a -= h / 3), (b -= a), (c -= b), (d -= c), (e -= d), (f -= e), (g -= f), (h -= g / 7));
        ((p ^= s << 1), (q ^= p), (r ^= q << 1), (s ^= r));
      }
      return a + b + c + d + e + f + g + h + p + q + r + s;
    }
    const expected = Array.from({ length: COUNT }, (_, i) => mix(i, () => {}));
    assert.deepStrictEqual(withEachBarrier(mix), [expected, expected]);
  },

  "frames of callbacks, iterators and spread calls"() {
    const add = (meet, ...terms) => (meet(), terms.reduce((a, b) => a + b));
    const run = (seed, meet) => {
      let sum = 0;
      for (let round = 0; round < 10; round++) {
        const list = [seed, round, 3];
        list.forEach(each => (meet(), (sum += each)));
        sum += list.map(each => (meet(), { each }))[0].each;
        sum += add(meet, ...list) + add(meet, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, seed) + add.apply(null, [meet, round]);
        for (const key in { a: 1, [`k${seed}`]: 2 }) (meet(), (sum += key.length));
        for (const [key, value] of new Map([[seed, round]])) (meet(), (sum += key * value));
        sum += `${seed} ${round}`.replace(/\d+/g, digits => (meet(), digits + digits)).length;
        sum += [seed, -1].sort((a, b) => a - b)[1] + JSON.parse("1", (_, value) => (meet(), value));
      }
      return sum;
    };
    const expected = Array.from({ length: COUNT }, (_, i) => run(i, () => {}));
    assert.deepStrictEqual(withEachBarrier(run), [expected, expected]);
  },

  // At first only one Thread builds strings, so it ends them on VMs that have begun none.
  "a string is built across waits"() {
    function build(meet, count) {
      let text = "";
      for (let i = 0; i < count; i++) {
        for (let k = 0; k < 500; k++) text += k & 1 ? "odd " : "even ";
        meet();
      }
      return text;
    }
    withEachBarrier((i, meet) => {
      for (let round = 0; round < 12; round++) {
        if (i && round < 6) for (let k = 0; k < 10; k++) meet();
        else if (build(meet, 10) !== "even odd ".repeat(2500)) throw new Error("Wrong text");
        if (!i) Bun.gc(true);
      }
    });
  },

  "a Map is changed on another VM"() {
    function count(meet) {
      const map = new Map();
      for (let round = 0; round < 200; round++) {
        const key = round % 3;
        const before = map.get(key) ?? 0;
        map.clear();
        for (let k = 0; k < 3; k++) map.set((2 * round + k) % 3, 1);
        meet();
        map.set(key, before + 2);
        for (const [each, value] of map) if (each !== key && value !== 1) throw new Error("Wrong entry");
      }
    }
    withEachBarrier((i, meet) => count(meet));

    function lookUp(meet) {
      const [first, second, same] = JSON.parse('["first", "second", "first"]');
      const map = new Map();
      map.set(first, "value");
      map.set(second, "other");
      if (!map.has(first)) throw new Error("Missing");
      meet();
      map.clear();
      map.set(second, "other");
      map.set(same, "value");
      meet();
      if (map.get(same) !== "value") throw new Error("Wrong value");
    }
    withEachBarrier((i, meet) => {
      for (let round = 0; round < 100; round++) i ? (meet(), meet()) : lookUp(meet);
    });
  },

  "a Thread keeps its kernel thread once it has asked for that one's time"() {
    withEachBarrier((i, meet) => {
      for (let round = 0; round < 10; round++) meet();
      process.threadCpuUsage();
      const before = fs.readlinkSync("/proc/thread-self");
      for (let round = 0; round < 5; round++) meet();
      assert.strictEqual(fs.readlinkSync("/proc/thread-self"), before);
    });
  },

  // Each VM goes by the first instance that it sees.
  "fields of a subclass of Error lie elsewhere on another VM"() {
    const [wide, narrow] = [new Tagged("wide", { cause: 0 }), new Tagged()];
    withEachBarrier((i, meet) => {
      for (let round = 0; round < 20; round++) {
        if (i) meet();
        else if (copyTag(wide, narrow, meet, round) !== round + 1) throw new Error("Wrong field");
      }
    });
  },

  "state of a Thread"() {
    const [local, storage] = [new ThreadLocal(), new AsyncLocalStorage()];
    withEachBarrier((i, meet) => {
      const thread = Thread.current;
      for (let round = 0; round < 50; round++) {
        local.value = { round, i };
        /(\d+)-(\d+)/.exec(`${i}-${round}`);
        storage.run({ i }, () => {
          meet();
          if (storage.getStore().i !== i) throw new Error("The store of another Thread");
        });
        meet();
        const state = [RegExp.$1, RegExp.$2, local.value.i, local.value.round, Thread.current === thread].join();
        if (state !== [i, round, i, round, true].join()) throw new Error(state);
      }
    });
  },

  "exceptions end the holds that they leave"() {
    function isHeld(lock) {
      try {
        return lock.hold(() => false);
      } catch {
        return true;
      }
    }
    function thrower(meet) {
      meet();
      throw new RangeError("thrown");
    }
    withEachBarrier((i, meet) => {
      const [outer, inner] = [new Lock(), new Lock()];
      for (let round = 0; round < 50; round++) {
        outer.hold(() => {
          try {
            inner.hold(() => thrower(meet));
          } catch (error) {
            meet();
            if (error.message !== "thrown" || isHeld(inner) || !isHeld(outer)) throw new Error("Wrong state");
          }
        });
        if (isHeld(outer)) throw new Error("Still held");
      }
    });
    const meet = barrierOfCondition(COUNT);
    for (const thread of many(COUNT, () => thrower(meet))) assert.throws(() => thread.join(), { stack: /thrower/ });
  },

  "the stack overflows after a wait"() {
    const recurse = depth => recurse(depth + 1) + 1;
    withEachBarrier((i, meet) => {
      for (let round = 0; round < 5; round++) meet();
      assert.throws(() => recurse(0), RangeError);
    });
  },

  "no write under a Lock is lost"() {
    const [lock, shared] = [new Lock(), { count: 0, list: [], map: new Map() }];
    const meet = barrierOfAtomics(200);
    const run = i => {
      for (let round = 0; round < 40; round++) {
        // Or a Thread may do all its rounds before the next has started.
        if (!(round % 8)) meet();
        lock.hold(() => {
          const { count } = shared;
          if (!(count % 8)) Atomics.wait({ x: 0 }, "x", 0, 0.05);
          shared.count = count + 1;
          shared.list.push({ i });
          shared.map.set(count, i);
        });
      }
    };
    joinAll(many(200, run));
    assert.deepStrictEqual([shared.count, shared.list.length, shared.map.size], [8000, 8000, 8000]);
  },

  // Each is the owner of what it has made on its last VM, and its neighbor writes to that too.
  "no write to a Thread's own objects is lost"() {
    const made = new Array(COUNT).fill(null);
    withEachBarrier((i, meet) => {
      for (let round = 0; round < 30; round++) {
        const own = (made[i] = { list: [], map: new Map() });
        meet();
        for (const { list, map } of [own, made[(i + 1) % COUNT]])
          for (let k = 0; k < 100; k++) (list.push(k), map.set(i * 100 + k, k));
        meet();
        if (own.list.length !== 200 || own.map.size !== 200) throw new Error(`${own.list.length}, ${own.map.size}`);
      }
    });
  },

  "Threads join their siblings"() {
    const inputsOf = i => (i < 32 ? [] : [1, 8, 29].map(k => (i & ~31) - 32 + ((i + k) & 31)));
    const combine = (i, inputs) => ({
      sum:
        inputs.reduce(
          (sum, input) => sum + input.sum,
          descend(1, i, () => {}),
        ) % 1009,
    });
    const [threads, expected, start] = [[], [], barrierOfCondition(33)];
    for (let i = 0; i < 1500; i++) {
      const inputs = inputsOf(i).map(j => threads[j]);
      threads.push(new Thread(() => (i < 32 && start(), combine(i, joinAll(inputs)))));
      expected.push(
        combine(
          i,
          inputsOf(i).map(j => expected[j]),
        ),
      );
    }
    start();
    assert.deepStrictEqual(joinAll(threads), expected);
  },

  async "a Thread starts its event loop after a wait"() {
    const results = withEachBarrier((i, meet) => {
      const thread = Thread.current;
      for (let round = 0; round < 10; round++) meet();
      const promise = Bun.sleep(1).then(() => Thread.current === thread);
      meet();
      return promise;
    });
    assert.deepStrictEqual(await Promise.all(results.flat()), new Array(2 * COUNT).fill(true));
  },

  "a Thread can go on using what belongs to a VM"() {
    const makers = [
      () =>
        (
          memory => () =>
            memory.grow(1)
        )(new WebAssembly.Memory({ initial: 0 })),
      () =>
        (
          database => () =>
            database.query("SELECT 1").get()
        )(new Database()),
      () =>
        (
          stream => () =>
            stream.write("text")
        )(new PassThrough()),
      () =>
        (
          stream => () =>
            stream.getReader().releaseLock()
        )(new ReadableStream()),
      () =>
        (
          promise => () =>
            promise.catch(() => {})
        )(Promise.reject(new Error("handled later"))),
      () =>
        (
          timer => () =>
            clearTimeout(timer)
        )(setTimeout(() => process.exit(1), 1e6)),
    ];
    withEachBarrier((i, meet) => {
      for (let round = 0; round < 10; round++) meet();
      const use = makers[i % makers.length]();
      for (let round = 0; round < 5; round++) (meet(), use());
    });
  },

  "a Thread moves with objects that any thread can use"() {
    withEachBarrier((i, meet) => {
      const [start, url, headers, form] = [performance.now(), new URL("http://a/"), new Headers(), new FormData()];
      const [blob, encoder, decoder] = [new Blob(["text"]), new TextEncoder(), new TextDecoder()];
      const hashes = () => [createHash("md5"), createHmac("md5", "key"), new Bun.CryptoHasher("md5")];
      const [running, keys, glob] = [hashes(), url.searchParams.keys(), new Bun.Glob("*")];
      const base64 = new StringDecoder("base64");
      for (let round = 0; round < 10; round++) {
        meet();
        for (const list of [url.searchParams, headers, form]) list.append(`k${round}`, `${i}`);
        for (const hash of running) hash.update(`${round}`);
        assert.strictEqual(keys.next().value, `k${round}`);
        assert.strictEqual(base64.write(Buffer.from("a")), round % 3 === 2 ? "YWFh" : "");
        assert.strictEqual(decoder.decode(encoder.encode(headers.get("k0"))), form.get("k0"));
        assert.ok(performance.now() >= start && blob.slice(1).size === 3 && glob.match("a"));
      }
      assert.deepStrictEqual(
        running.map(hash => hash.digest("hex")),
        hashes().map(hash => hash.update("0123456789").digest("hex")),
      );
      performance.mark("mark");
      for (let round = 0; round < 3; round++) meet();
      assert.strictEqual(performance.getEntriesByName("mark").length, 1);
    });
  },

  // Nothing is preempted here, and of three Threads on two VMs two share one.
  "a woken Thread does not wait for the one that runs on its VM"() {
    const meet = barrierOfCondition(3);
    const arrived = new Int32Array(30);
    const run = i => {
      for (let round = 0; round < arrived.length; round++) {
        meet();
        if (round % 3 !== i) for (Atomics.add(arrived, round, 1); Atomics.load(arrived, round) < 2;);
      }
    };
    joinAll(many(3, run));
  },

  // There are two stacks, and the third Thread keeps one.
  "two Threads take turns on the last stack"() {
    const [started, go, meet, end] = [3, 3, 2, 2].map(barrierOfAtomics);
    const pair = many(2, () => {
      (started(), go());
      for (let round = 0; round < 100; round++) meet();
    });
    started();
    const third = new Thread(() => JSON.parse("0", () => (go(), end())));
    joinAll(pair);
    end();
    third.join();
  },

  async "Threads are terminated while they move"() {
    for (let i = 0; i < 10; i++) {
      const worker = new Worker(import.meta.url);
      await new Promise((resolve, reject) => ((worker.onmessage = resolve), (worker.onerror = reject)));
      await new Promise(resolve => (worker.addEventListener("close", resolve), worker.terminate()));
    }
  },
};

if (Bun.isMainThread) {
  await cases[process.argv[2]]();
  console.log("ok");
} else {
  const [meet, never, started] = [barrierOfCondition(COUNT), barrierOfAtomics(COUNT), barrierOfAtomics(2)];
  many(COUNT, i => {
    for (let round = 0; ; round++) {
      descend(1, i, meet);
      if (!i && round > 10 && round < 20) new Thread(() => never());
      if (!i && round === 30) started();
    }
  });
  started();
  postMessage(0);
}
