import { drainMicrotasks, heapStats } from "bun:jsc";
import { Database } from "bun:sqlite";
import assert, { deepStrictEqual as same } from "node:assert";
import { AsyncLocalStorage } from "node:async_hooks";
import { addAbortListener, EventEmitter, once } from "node:events";
import { writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { Socket } from "node:net";
import { resolve } from "node:path";
import { addAbortSignal, Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { inspect } from "node:util";
import vm from "node:vm";

const ignore = () => {};
const onThread = (fn, ...args) => new Thread(fn, ...args).asyncJoin();
const outcomeOf = promise => promise.then(() => "complete").catch(() => "cut");
const sink = options => new Writable({ write: (_, __, done) => done(), ...options }).on("error", ignore);
// Behind the task of an abort.
const turn = () => onThread(ignore).then(() => Bun.sleep(1));

async function until(condition) {
  for (const end = Date.now() + 60_000; !condition(); await Bun.sleep(1)) assert(Date.now() < end, String(condition));
}

/** On the main thread and on a Thread, with a signal of its own and another thread's. No task runs during `fire()`. */
async function everywhere(fn) {
  const run = (foreign, controller = foreign ?? new AbortController()) =>
    fn(controller.signal, () => new Thread(() => controller.abort("reason")).join(), !foreign);
  await run();
  await onThread(run);
  await onThread(run, new AbortController());
  await run(await onThread(() => new AbortController()));
}

async function each(table, fn) {
  for (const [name, row] of Object.entries(table)) {
    await everywhere((...args) => fn(row, ...args)).catch(cause => {
      throw new Error(name, { cause });
    });
  }
}

const reads = {
  aborted: signal => same(signal.aborted, true),
  reason: signal => same(signal.reason, "reason"),
  throwIfAborted: signal => assert.throws(() => signal.throwIfAborted(), /reason/),
};

async function* rows(stop) {
  yield "half";
  await turn();
  stop();
}

/** Each ends its work in the ordinary way after `stop()`. */
const followers = {
  pipeTo(signal, stop) {
    const pull = source => turn().then(() => (stop(), source.close()));
    return outcomeOf(new ReadableStream({ pull }).pipeTo(new WritableStream(), { signal }));
  },
  pipeline: (signal, stop) => outcomeOf(pipeline(rows(stop), sink(), { signal })),
  Readable: (signal, stop) => outcomeOf(Readable.from(rows(stop), { signal }).toArray()),
  Writable(signal, stop) {
    const stream = sink({ signal });
    stop();
    return outcomeOf(once(stream.end(), "finish"));
  },
  "events.once"(signal, stop) {
    const emitter = new EventEmitter();
    const event = once(emitter, "done", { signal });
    stop();
    emitter.emit("done");
    return outcomeOf(event);
  },
  "a listener with the signal option"(signal, stop) {
    let outcome = "cut";
    const target = new EventTarget();
    target.addEventListener("done", () => (outcome = "complete"), { signal });
    stop();
    target.dispatchEvent(new Event("done"));
    return outcome;
  },
  "a transaction"(signal, stop) {
    using db = new Database();
    db.run("CREATE TABLE t (a); BEGIN; INSERT INTO t VALUES (1)");
    signal.onabort = () => db.run("ROLLBACK");
    stop();
    if (db.inTransaction) db.run("COMMIT");
    return db.query("SELECT * FROM t").get() ? "complete" : "cut";
  },
  async "http.request"(signal, stop) {
    let outcome;
    const fetch = request => (outcome = outcomeOf(request.text())).then(() => new Response());
    using server = Bun.serve({ port: 0, fetch });
    const request = http.request(server.url.href, { method: "POST", signal }).on("error", ignore);
    request.write("half");
    await until(() => outcome);
    stop();
    request.end();
    return await outcome;
  },
};

function waitOnce(lock, wait) {
  const condition = new Condition();
  new Thread(() => lock.hold(() => condition.notifyAll()));
  return wait(condition);
}

const holds = {
  hold: (lock, f) => lock.hold(f),
  "hold, called indirectly": (lock, f) => Reflect.apply(lock[["ho", "ld"].join("")], lock, [f]),
  "an inner hold": (lock, f) => lock.hold(() => (new Lock().hold(f), f())),
  "a wait loop": (lock, f) => lock.hold(() => (f(), waitOnce(lock, it => it.wait(lock)), f())),
  asyncHold: (lock, f) => lock.asyncHold(f),
  "an async function": (lock, f) => lock.asyncHold(async () => f()),
  "an async function that awaits": (lock, f) => lock.asyncHold(async () => (f(), await null)),
  async "a release function"(lock, f) {
    const release = await lock.asyncHold();
    f();
    await null;
    release();
  },
  async "hand over hand"(lock, f) {
    const release = await lock.asyncHold();
    f();
    await null;
    new Lock().hold(release);
  },
  async asyncWait(lock, f) {
    const release = await lock.hold(() => waitOnce(lock, it => it.asyncWait(lock)));
    f();
    await null;
    release();
  },
};

async function callsNoListenerUnderLock(step, signal, fire) {
  let n = 0;
  const lock = new Lock();
  signal.onabort = () => lock.hold(() => n++);
  lock.hold(() => (fire(), assert(signal.aborted), step(signal), same(n, 0)));
  await until(() => n);
  await turn();
  same(n, 1);
}

const cases = {
  async "a read calls each listener once, on its own thread and without the reader's store"() {
    const storage = new AsyncLocalStorage();
    await each(reads, async (read, signal, fire) => {
      const calls = [];
      signal.onabort = event => calls.push([Thread.current.id, storage.getStore(), event.target.reason, signal.reason]);
      fire();
      new Thread(read, signal).join();
      same(calls, []);
      storage.run("store", () => (read(signal), same(storage.getStore(), "store")));
      same(calls.length, 1);
      read(signal);
      await turn();
      same(calls, [[Thread.current.id, undefined, "reason", "reason"]]);
    });
  },

  async "a read delivers another thread's timeout"() {
    const [signal, state] = [AbortSignal.timeout(1), { listens: 0 }];
    const reader = onThread(() => {
      signal.onabort = () => (state.isStopped = true);
      Atomics.store(state, "listens", 1);
      Atomics.notify(state, "listens");
      while (!signal.aborted) Bun.sleepSync(1);
      return state.isStopped;
    });
    Atomics.wait(state, "listens", 0);
    same(await reader, true);
  },

  async "a read calls the listeners of an ended Thread on the one that takes its place"() {
    const [first, second, state] = [new AbortController(), new AbortController(), { n: 0 }];
    await onThread(() => {
      first.signal.onabort = () => state.n++;
      second.signal.onabort = () => {
        new Thread(() => first.abort()).join();
        state.seen = [first.signal.aborted, state.n];
      };
    });
    second.abort();
    await until(() => state.seen);
    same(state.seen, [true, 1]);
  },

  async "a read in a built-in module calls no listener"() {
    const calls = {
      Writable: signal => sink({ signal }),
      addAbortListener: signal => addAbortListener(signal, ignore),
      "events.once": signal => once(new EventEmitter(), "done", { signal }),
      "timers/promises": signal => sleep(1, 0, { signal }),
      pipeline: signal => pipeline(Readable.from([]), sink(), { signal }),
      Socket: signal => new Socket({ signal }).on("error", ignore),
      "util.inspect": signal => inspect(signal, { getters: true, showHidden: true }),
    };
    await each(calls, async (call, signal, fire) => {
      let n = 0;
      signal.onabort = () => n++;
      fire();
      Promise.resolve(call(signal)).catch(ignore);
      same([n, signal.aborted, n], [0, true, 1]);
    });
  },

  async "pipeline() fails with the abort of its destination"() {
    await everywhere(async (signal, fire) => {
      const [from, to] = [new Readable({ read: ignore }), sink({ signal })];
      fire();
      await assert.rejects(pipeline(from, to, { signal }), { code: "ABORT_ERR" });
      assert(from.destroyed);
    });
  },

  async "inspecting a signal, or reading another, calls no listener"() {
    await everywhere((signal, fire) => {
      let n = 0;
      signal.onabort = () => n++;
      fire();
      assert.match(Bun.inspect({ signal }), /aborted: true/);
      assert(AbortSignal.abort().aborted);
      assert(AbortSignal.any([signal]).aborted);
      same(n, 0);
    });
  },

  async "under a Lock, listeners wait for the microtask after its release"() {
    const ofLibrary = signal => void sleep(1, 0, { signal }).catch(ignore);
    for (const read of [...Object.values(reads), ofLibrary]) {
      await each(holds, async (hold, signal, fire) => {
        let n = 0;
        const [lock, stream] = [new Lock(), sink({ signal })];
        signal.addEventListener("abort", () => lock.hold(() => n++));
        await hold(lock, () => (fire(), read(signal), stream.end(), same(n, 0)));
        if (read !== ofLibrary) same(n, 1);
        await turn();
        same(n, 1);
      });
    }
  },

  async "a read after the release of a Lock does not wait"() {
    await everywhere(async (signal, fire) => {
      let n = 0;
      const lock = new Lock();
      signal.onabort = () => lock.hold(() => n++);
      lock.hold(() => (fire(), assert(signal.aborted)));
      same([n, signal.aborted, n], [0, true, 1]);
      await turn();
      same(n, 1);
    });
  },

  async "nothing that runs under a Lock calls the listeners"() {
    const steps = {
      join: signal => new Thread(() => signal.aborted).join(),
      "join of an async function": signal => new Thread(async () => (await null, signal.aborted)).join(),
      "Atomics.wait": () => Atomics.wait({ a: 0 }, "a", 0, 1),
      spawnSync: () => Bun.spawnSync([process.env.BUN, "--version"]),
      HTMLRewriter: () => new HTMLRewriter().on("p", { element: async () => await null }).transform("<p>"),
      drainMicrotasks: () => drainMicrotasks(),
    };
    await each(steps, callsNoListenerUnderLock);
  },

  async "require() under a Lock does not call the listeners"() {
    const step = () => {
      const path = resolve(`${crypto.randomUUID()}.mjs`);
      writeFileSync(path, "export default 1");
      createRequire(path)(path);
    };
    await each({ step }, callsNoListenerUnderLock);
  },

  async "a listener can take a Lock whose holder waits for the reader's"() {
    await everywhere(async (signal, fire) => {
      const [a, b, state] = [new Lock(), new Lock(), { hasB: 0, n: 0 }];
      signal.onabort = () => b.hold(() => state.n++);
      await a.hold(() => {
        new Thread(() =>
          b.hold(() => (Atomics.store(state, "hasB", 1), Atomics.notify(state, "hasB"), a.hold(ignore))),
        );
        Atomics.wait(state, "hasB", 0);
        fire();
        assert(signal.aborted);
      });
      same(state.n, 1);
    });
  },

  async "a listener that is added after a check gets the event, whatever reads the signal in between"() {
    const steps = {
      nothing: ignore,
      ...reads,
      Writable: signal => sink({ signal }).end(),
      "timers/promises": signal => sleep(1, 0, { signal }).catch(ignore),
      "events.once": signal => once(new EventEmitter(), "done", { signal }).catch(ignore),
      inspect: signal => Bun.inspect(signal),
      "another signal": () => AbortSignal.abort().aborted,
      close: () => new ReadableStream({ start: it => it.close() }),
    };
    for (const earlier of [false, true]) {
      for (const awaits of [false, true]) {
        await each(steps, async (step, signal, fire, isOwn) => {
          // The first listener of another thread's signal gets no event once this thread has been told `true`.
          if (!isOwn && !earlier && [...Object.values(reads), steps.inspect].includes(step)) return;
          const calls = [];
          const dependent = earlier ? AbortSignal.any([signal]) : undefined;
          if (earlier) signal.addEventListener("abort", () => calls.push("earlier"));
          assert(!signal.aborted);
          fire();
          step(signal);
          if (awaits) await null;
          signal.addEventListener("abort", () => calls.push("later"));
          dependent?.addEventListener("abort", () => calls.push("dependent"));
          await turn();
          const isTooLate = earlier && awaits && Object.values(reads).includes(step);
          same(calls, isTooLate ? ["earlier"] : earlier ? ["earlier", "later", "dependent"] : ["later"]);
        });
      }
    }
  },

  async "so does one of a signal that a listener has aborted, and a new onabort"() {
    await everywhere(async (signal, fire) => {
      const [relay, calls] = [new AbortController(), []];
      signal.onabort = () => relay.abort();
      fire();
      same([relay.signal.aborted, signal.aborted], [false, true]);
      signal.onabort = () => calls.push("handler");
      relay.signal.addEventListener("abort", () => calls.push("relay"));
      await turn();
      same(calls, ["handler", "relay"]);
    });
  },

  async "the next read or abort() calls such listeners, in the order of their phases"() {
    for (const again of [it => it.signal.aborted, it => it.abort(), it => it.abort(1)]) {
      for (const run of [(fn, it) => fn(it), onThread]) {
        await run(async controller => {
          const [{ signal }, calls] = [controller, []];
          const dependent = AbortSignal.any([signal]);
          new Thread(() => controller.abort()).join();
          assert(signal.aborted);
          Bun.inspect(dependent);
          sink({ signal: dependent });
          dependent.addEventListener("abort", () => calls.push("dependent"));
          signal.addEventListener("abort", () => calls.push("bubble"));
          signal.addEventListener("abort", () => calls.push("capture"), true);
          again(controller);
          same(calls.splice(0), ["capture", "bubble", "dependent"]);
          await turn();
          same(calls, []);
        }, new AbortController());
      }
    }
  },

  async "a signal that has only ever read as aborted has no event for them"() {
    await everywhere(async (signal, fire) => {
      const [relay, dependent] = [new AbortController(), AbortSignal.any([signal])];
      let bornAborted;
      signal.onabort = () => (relay.abort(), (bornAborted = AbortSignal.any([signal])));
      fire();
      assert(signal.aborted && relay.signal.aborted && dependent.aborted);
      for (const it of [relay.signal, dependent, bornAborted, new Request("data:,", { signal }).signal])
        it.onabort = assert.fail;
      await turn();
    });
  },

  async "a controller whose stream a read has ended only throws after the task"() {
    const consumers = {
      fromWeb: (stream, signal) => Readable.fromWeb(stream, { signal }).on("error", ignore),
      addAbortSignal: (stream, signal) => addAbortSignal(signal, stream),
      pipeTo: (stream, signal) => stream.pipeTo(new WritableStream(), { signal }).catch(ignore),
      "a listener": (_, signal, source) => (signal.onabort = () => source.close()),
      "a listener, with a queue": (_, signal, it) =>
        (signal.onabort = () => (it.enqueue(new Uint8Array(1)), it.close())),
    };
    for (const type of [undefined, "bytes"]) {
      await each(consumers, async (consume, signal, fire) => {
        let source, other;
        consume(new ReadableStream({ type, start: it => void (source = it) }), signal, source);
        new ReadableStream({ type, start: it => void (other = it) }).cancel();
        fire();
        assert(signal.aborted);
        for (let i = 0; i < 20; i++, await null) source.enqueue(new Uint8Array(1));
        source.close();
        assert.throws(() => other.close(), { code: "ERR_INVALID_STATE" });
        await turn();
        assert.throws(() => source.close(), { code: "ERR_INVALID_STATE" });

        const next = new AbortController();
        let transformer;
        consumers.fromWeb(new TransformStream({ start: it => void (transformer = it) }).readable, next.signal);
        new Thread(() => next.abort()).join();
        assert(next.signal.aborted);
        transformer.enqueue("more");
        assert.throws(() => source.close(), { code: "ERR_INVALID_STATE" });
        await turn();
      });
    }
  },

  async "a listener that is added after the thread's own abort() gets no event"() {
    for (const run of [(fn, it) => fn(it), onThread]) {
      await run(controller => {
        const dependent = AbortSignal.any([controller.signal]);
        new Thread(() => controller.abort()).join();
        assert(controller.signal.aborted);
        controller.abort();
        controller.signal.onabort = dependent.onabort = assert.fail;
        return turn();
      }, new AbortController());
    }
  },

  async "work that the abort starts is not aborted"() {
    await everywhere(async (signal, fire) => {
      let attempts = 0;
      const attempt = () =>
        new Promise((resolve, reject) => {
          if (++attempts < 100) signal.addEventListener("abort", reject, { once: true });
          setTimeout(resolve, 1, signal.aborted);
        });
      const run = () => attempt().catch(run);
      const result = run();
      fire();
      assert(signal.aborted);
      same([await result, attempts], [true, 2]);
    });
  },

  async "the task repeats no call of the read"() {
    const add = (signal, f) => signal.addEventListener("abort", f, { once: true });
    const programs = {
      "added again": (signal, read, f) => (add(signal, f), read(), add(signal, f)),
      "set again": (signal, read, f) => ((signal.onabort = f), read(), (signal.onabort = null), (signal.onabort = f)),
      "adds itself"(signal, read, f) {
        const listener = async () => (f(), await null, add(signal, listener));
        add(signal, listener);
        read();
      },
      "adds another": (signal, read, f) => (add(signal, () => (f(), add(signal, f))), read()),
      "stops the event"(signal, read, f) {
        add(signal, event => (f(), event.stopImmediatePropagation()));
        read();
        add(signal, f);
      },
    };
    await each(programs, async (program, signal, fire) => {
      let n = 0;
      program(
        signal,
        () => (fire(), assert(signal.aborted)),
        () => void n++,
      );
      await turn();
      same(n, 1);
    });
  },

  async "the task does not wait for the end of an asyncHold()"() {
    await everywhere((signal, fire) =>
      new Lock().asyncHold(() => {
        const event = once(signal, "abort");
        fire();
        assert(signal.aborted);
        return event;
      }),
    );
  },

  async "the source of an upload can still use its controller after a read"() {
    for (const hasBegun of [false, true]) {
      for (const method of ["close", "enqueue"]) {
        await everywhere(async (signal, fire) => {
          let outcome,
            source,
            cancels = 0;
          using server = Bun.serve({
            port: 0,
            fetch: it => (outcome = outcomeOf(it.text())).then(() => new Response()),
          });
          const body = new ReadableStream({ start: it => (source = it).enqueue("half"), cancel: () => void cancels++ });
          const result = fetch(server.url.href, { method: "POST", body, signal }).catch(it => it);
          if (hasBegun) await until(() => outcome);
          fire();
          if (signal.aborted) source[method]("more");
          same([await result, (await outcome) ?? "cut"], ["reason", "cut"]);
          same(cancels, 1);
        });
      }
    }
  },

  async "an endless upload stops though its source ignores what it has read"() {
    const bodies = {
      stream: next => new ReadableStream({ pull: it => it.enqueue(next()) }),
      async *generator(next) {
        for (;;) yield next();
      },
      direct: (next, isOpen = true) =>
        new ReadableStream({
          type: "direct",
          async pull(it) {
            while (isOpen) await it.write(next());
          },
          cancel: () => void (isOpen = false),
        }),
    };
    await each(bodies, async (bodyOf, signal, fire) => {
      let n = 0;
      using server = Bun.serve({ port: 0, fetch: it => outcomeOf(it.text()).then(() => new Response()) });
      const body = bodyOf(() => (++n === 5 && (fire(), signal.aborted), assert(n < 10_000), new Uint8Array(4096)));
      same(await fetch(server.url.href, { method: "POST", body, signal }).catch(it => it), "reason");
      assert(n < 10_000);
    });
  },

  async "such a listener keeps its signal alive"() {
    await everywhere(async (signal, fire) => {
      let n = 0;
      const dependents = Array.from({ length: 50 }, () => AbortSignal.any([signal]));
      fire();
      assert(signal.aborted);
      while (dependents.length) dependents.pop().onabort = () => n++;
      Bun.gc(true);
      await turn();
      same(n, 50);
    });
  },

  async "a listener can close, detach and collect what the reader is using"() {
    await each(reads, async (read, signal, fire) => {
      const [bytes, db, stream] = [new Uint8Array(4096).fill(7), new Database(), sink({ signal })];
      signal.onabort = () => {
        signal.onabort = null;
        bytes.buffer.transfer(0);
        db.close();
        stream.destroy();
        read(signal);
        fire();
        Bun.gc(true);
      };
      fire();
      same([bytes[100], read(signal), bytes[100]], [7, undefined, undefined]);
    });
  },

  async "the error of a listener is uncaught, and is not the reader's"() {
    const errors = [];
    process.on("uncaughtException", error => errors.push(error.message));
    await each(reads, async (read, signal, fire) => {
      let n = 0;
      signal.addEventListener("abort", () => assert.fail("of the listener"));
      signal.addEventListener("abort", () => n++);
      fire();
      read(signal);
      same(n, 1);
      await until(() => errors.length);
      same(errors.splice(0), ["of the listener"]);
    });
  },

  async "listeners that read one another's signals do not run out of stack"() {
    await onThread(async () => {
      let n = 0;
      const all = Array.from({ length: 10_000 }, () => new AbortController());
      all.forEach((it, i) => (it.signal.onabort = () => (all[i + 1]?.signal.aborted, n++)));
      new Thread(() => all.forEach(it => it.abort("reason"))).join();
      assert(all[0].signal.aborted);
      await turn();
      same(n, all.length);
    });
  },

  async "a timeout of node:vm in one listener does not lose the next"() {
    await everywhere(async (signal, fire) => {
      let [n, isInside] = [0, true];
      signal.addEventListener("abort", () => {
        while (isInside);
      });
      signal.addEventListener("abort", () => n++);
      fire();
      assert.throws(() => vm.runInNewContext("signal.aborted", { signal }, { timeout: 20 }), /timed out/);
      isInside = false;
      await turn();
      same(n, 1);
    });
  },

  async "a Thread that never returns to its event loop does not keep the signals that it has read"() {
    await onThread(() => {
      for (let i = 0; i < 2000; i++) {
        const controller = new AbortController();
        controller.signal.addEventListener("abort", ignore);
        new Thread(() => controller.abort("reason")).join();
        new Lock().hold(() => controller.signal.aborted);
        assert(controller.signal.aborted);
      }
      Bun.gc(true);
      const { AbortSignal: count = 0 } = heapStats().objectTypeCounts;
      assert(count < 200, String(count));
    });
  },
};

const derived = [it => it, it => AbortSignal.any([it]), signal => new Request("data:,", { signal }).signal];

for (const [name, follow] of Object.entries(followers)) {
  cases[`${name} does not succeed after a read`] = async () => {
    for (const derive of derived) {
      await each(reads, async (read, signal, fire) => {
        same(await follow(derive(signal), () => (fire(), read(signal))), "cut");
      });
    }
  };
}

export const names = Object.keys(cases);

if (import.meta.main) {
  await cases[process.argv[2]]();
  console.log("done");
}
