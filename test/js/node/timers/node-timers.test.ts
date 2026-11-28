import jsc from "bun:jsc";
import { describe, expect, it, mock, test } from "bun:test";
import { bunEnv, bunExe, bunRun, isWindows, tempDir } from "harness";
import { AsyncLocalStorage } from "node:async_hooks";
import net, { type AddressInfo } from "node:net";
import path from "node:path";
import { clearInterval, clearTimeout, promises, setImmediate, setInterval, setTimeout } from "node:timers";
import { promisify } from "util";

for (const fn of [setTimeout, setInterval]) {
  describe(fn.name, () => {
    test("unref is possible", done => {
      const timer = fn(() => {
        done(new Error("should not be called"));
      }, 1).unref();
      const other = fn(() => {
        clearInterval(other);
        done();
      }, 2);
      if (fn === setTimeout) clearTimeout(timer);
      if (fn === setInterval) clearInterval(timer);
    });
  });
}

it("node.js util.promisify(setTimeout) works", async () => {
  const setTimeout = promisify(globalThis.setTimeout);
  await setTimeout(1);

  expect(async () => {
    await setTimeout(1).then(a => {
      throw new Error("TestPassed");
    });
  }).toThrow("TestPassed");
});

it("node.js util.promisify(setInterval) works", async () => {
  const setInterval = promisify(globalThis.setInterval) as unknown as typeof promises.setInterval;
  var runCount = 0;
  const start = performance.now();
  for await (const run of setInterval(1)) {
    if (runCount++ === 9) break;
  }
  const end = performance.now();

  expect(runCount).toBe(10);
  expect(end - start).toBeGreaterThan(9);
});

it("timers expose util.promisify.custom as a lazy accessor without loading node:util first", async () => {
  // Matches Node's lib/timers.js: an enumerable, non-configurable, getter-only accessor that resolves to
  // the timers/promises export of the same realm. A strict-mode write and Object.assign throw, a sloppy-mode
  // write is a no-op. The same probe runs in the main thread and in a worker, before either loads a module.
  const probe = `const probe = () => {
    const sym = Symbol.for("nodejs.util.promisify.custom");
    const timers = [setTimeout, setInterval, setImmediate];
    const shape = fn => {
      const d = Object.getOwnPropertyDescriptor(fn, sym);
      return d && { get: typeof d.get, set: typeof d.set, enumerable: d.enumerable, configurable: d.configurable };
    };
    const before = timers.map(shape);
    // new Function so that the directive is compiled as written, instead of going through the transpiler.
    const write = (fn, body) => { try { new Function("fn", "sym", body)(fn, sym); return "no throw"; } catch (e) { return e.constructor.name; } };
    const writes = timers.map(fn => ({
      strict: write(fn, '"use strict"; fn[sym] = 1;'),
      sloppy: write(fn, 'fn[sym] = 1;'),
      assign: write(fn, 'Object.assign(fn, { [sym]: 1 });'),
    }));
    // Read after the writes, so this also proves they changed nothing.
    const tp = require("node:timers/promises");
    const same = [setTimeout[sym] === tp.setTimeout, setInterval[sym] === tp.setInterval, setImmediate[sym] === tp.setImmediate];
    return { before, writes, same };
  };`;
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `${probe}
       const main = probe();
       const { Worker } = require("node:worker_threads");
       const worker = new Worker(${JSON.stringify(probe)} + 'require("node:worker_threads").parentPort.postMessage(probe());', {
         eval: true,
       });
       let inWorker;
       worker.once("message", result => { inWorker = result; });
       worker.once("exit", workerExitCode => {
         console.log(JSON.stringify({ main, inWorker, workerExitCode }));
       });`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  const accessor = { get: "function", set: "undefined", enumerable: true, configurable: false };
  const rejected = { strict: "TypeError", sloppy: "no throw", assign: "TypeError" };
  const expected = {
    before: [accessor, accessor, accessor],
    writes: [rejected, rejected, rejected],
    same: [true, true, true],
  };
  expect(JSON.parse(stdout)).toEqual({ main: expected, inWorker: expected, workerExitCode: 0 });
  expect(exitCode).toBe(0);
});

it("node.js util.promisify(setImmediate) works", async () => {
  const setImmediate = promisify(globalThis.setImmediate);
  await setImmediate();

  expect(async () => {
    await setImmediate().then(a => {
      throw new Error("TestPassed");
    });
  }).toThrow("TestPassed");
});

it("timers.promises === timers/promises", async () => {
  const ns = await import("node:timers/promises");
  expect(ns.default).toBe(promises);
});

type TimerWithDestroyed = NodeJS.Timeout & NodeJS.Immediate & { _destroyed: boolean };

describe("_destroyed", () => {
  it("is false by default", () => {
    const timers = [
      setTimeout(() => {}, 0),
      setInterval(() => {}, 0),
      setImmediate(() => {}),
    ] as Array<TimerWithDestroyed>;
    for (const t of timers) {
      expect(t._destroyed).toBeFalse();
    }
    clearTimeout(timers[0]);
    clearInterval(timers[1]);
    clearImmediate(timers[2]);
  });

  it("is false during the callback", async () => {
    for (const fn of [setTimeout, setInterval, setImmediate]) {
      const { promise: done, resolve } = Promise.withResolvers();
      const timer = fn(() => {
        try {
          expect(timer._destroyed).toBeFalse();
        } finally {
          resolve();
          // make sure we don't make an interval that runs forever
          clearInterval(timer);
        }
      }, 1) as TimerWithDestroyed;
      await done;
    }
  });

  it("is true after clearing", () => {
    const timeout = setTimeout(() => {}, 0) as TimerWithDestroyed;
    clearTimeout(timeout);
    expect(timeout._destroyed).toBeTrue();

    const interval = setInterval(() => {}, 0) as TimerWithDestroyed;
    clearInterval(interval);
    expect(interval._destroyed).toBeTrue();

    const immediate = setImmediate(() => {}) as TimerWithDestroyed;
    clearImmediate(immediate);
    expect(immediate._destroyed).toBeTrue();
  });

  it("is true after clearing during the callback", async () => {
    for (const [setFn, clearFn] of [
      [setTimeout, clearTimeout],
      [setInterval, clearInterval],
      [setImmediate, clearImmediate],
    ] as unknown as Array<
      [(cb: () => void, time: number) => TimerWithDestroyed, (timer: TimerWithDestroyed) => void]
    >) {
      const { promise: done, resolve } = Promise.withResolvers();
      const timer = setFn(() => {
        try {
          clearFn(timer);
          expect(timer._destroyed).toBeTrue();
        } finally {
          resolve();
        }
      }, 1);
      await done;
    }
  });

  it("is true after firing", async () => {
    let calls = 0;
    const timeout = setTimeout(() => calls++, 0) as TimerWithDestroyed;
    const immediate = setImmediate(() => calls++) as TimerWithDestroyed;
    while (calls < 2) await Bun.sleep(1);
    expect(timeout._destroyed).toBeTrue();
    expect(immediate._destroyed).toBeTrue();
  });

  it("is false when timer refreshes", async () => {
    let refreshed = false;
    const { promise: done, resolve } = Promise.withResolvers();
    const timeout = setTimeout(() => {
      if (!refreshed) {
        refreshed = true;
        timeout.refresh();
        setImmediate(() => expect(timeout._destroyed).toBeFalse());
      } else {
        resolve();
      }
    }, 2) as TimerWithDestroyed;
    await done;
    expect(timeout._destroyed).toBeTrue();
  });
});

describe("clear", () => {
  it("can clear the other kind of timer", async () => {
    const timeout1 = setTimeout(() => {
      throw new Error("timeout not cleared");
    }, 1);
    const interval1 = setInterval(() => {
      throw new Error("interval not cleared");
    }, 1);
    clearInterval(timeout1);
    clearTimeout(interval1);
  });

  it("interval/timeout do not affect immediates", async () => {
    const mockedCb = mock();
    const immediate = setImmediate(mockedCb);
    clearTimeout(immediate as any);
    clearInterval(immediate as any);

    await Bun.sleep(1);
    expect(mockedCb).toHaveBeenCalledTimes(1);
  });

  it("accepts a string", async () => {
    const timeout = setTimeout(() => {
      throw new Error("timeout not cleared");
    }, 1);
    clearTimeout((+timeout).toString());
  });

  it("rejects malformed strings", async () => {
    const mockedCb = mock();
    const timeout = setTimeout(mockedCb, 1);
    const stringId = (+timeout).toString();

    for (const badString of [" " + stringId, stringId + " ", "0" + stringId, "+" + stringId]) {
      clearTimeout(badString);
    }

    // make sure we can't cause integer overflow
    clearTimeout((2 ** 64).toString());

    // none of the above strings should cause the timeout to be cleared
    await Bun.sleep(2);
    expect(mockedCb).toHaveBeenCalled();
  });

  it("accepts UTF-16 strings", async () => {
    const timeout = setTimeout(() => {
      throw new Error("timeout not cleared");
    }, 1);
    const stringId = (+timeout).toString();
    // make a version of stringId that has the same text content, but is encoded as UTF-16
    // instead of Latin-1
    const codeUnits = new DataView(new ArrayBuffer(2 * stringId.length));
    for (let i = 0; i < stringId.length; i++) {
      codeUnits.setUint16(2 * i, stringId.charCodeAt(i), true);
    }
    const decoder = new TextDecoder("utf-16le");
    const stringIdUtf16 = decoder.decode(codeUnits);
    // make sure we succeeded in making a UTF-16 string
    expect(jsc.jscDescribe(stringIdUtf16)).toContain("8Bit:(0)");
    clearTimeout(stringIdUtf16);
  });
});

/** What `script` printed by the time its process ended by itself. */
async function runToExit(script: string) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
    // A test that times out does not end its child.
    timeout: 20_000,
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode, signalCode: proc.signalCode };
}
const printed = (stdout: string) => ({ stdout: stdout + "\n", stderr: "", exitCode: 0, signalCode: null });

describe.concurrent("Immediate.ref() holds the event loop only while the immediate is queued", () => {
  it.each([
    ["unref() and ref() in the callback", "const i = setImmediate(() => report(i.unref().ref()));"],
    [
      "process.unref() and process.ref() in the callback",
      "const i = setImmediate(() => { process.unref(i); process.ref(i); report(i); });",
    ],
    [
      "unref() in the queue, ref() in the callback",
      "const i = setImmediate(() => report(i.ref())).unref(); setImmediate(() => {});",
    ],
    [
      "ref() after the queue dropped it",
      `const i = setImmediate(() => {}).unref(); process.once("beforeExit", () => report(i.ref()));`,
    ],
  ])("%s", async (_, script) => {
    // The global keeps the collector from releasing a ref that leaked.
    const report = `function report(i) { console.log((globalThis.kept = i).hasRef()); }`;
    expect(await runToExit(report + script)).toEqual(printed("false"));
  });

  it("unref() and ref() in the queue", async () => {
    const script = `
      const i = setImmediate(() => console.log("ran"));
      console.log("after unref:", i.unref().hasRef());
      console.log("after ref:", i.ref().hasRef());`;
    expect(await runToExit(script)).toEqual(printed("after unref: false\nafter ref: true\nran"));
  });
});

describe.concurrent("writes to _repeat, _onTimeout and _idleTimeout in the first callback", () => {
  it.each([
    {
      set: "setTimeout",
      writes: "t._repeat = 1; t._onTimeout = null; clearTimeout(t); t._onTimeout = callback",
      fires: 2,
    },
    { set: "setInterval", writes: "t._idleTimeout = undefined; t._repeat = null; t.refresh()", fires: 1 },
    { set: "setInterval", writes: "t._idleTimeout = undefined; t.refresh(); t._repeat = null", fires: 1 },
  ])("$set: $writes", async ({ set, writes, fires }) => {
    const script = `
      let fires = 0;
      const callback = () => { if (++fires === 1) { ${writes} } else clearTimeout(t); };
      const t = ${set}(callback, 1);
      process.on("exit", () => console.log(fires));`;
    expect(await runToExit(script)).toEqual(printed(String(fires)));
  });
});

describe("_idleStart", () => {
  // https://github.com/oven-sh/bun/issues/26508
  // Next.js 16 Cache Components writes `t2._idleStart = t1._idleStart` so two
  // `setTimeout(fn)` calls share a deadline and both fire before any
  // `setImmediate` scheduled from `t1`'s callback.
  it("reschedules the timer when written (Next.js pattern)", async () => {
    const script = `
      async function once() {
        let immediateRan = false;
        let order = [];
        const t1 = setTimeout(() => {
          order.push("t1");
          setImmediate(() => { immediateRan = true; });
        });
        // Force the monotonic clock past a millisecond boundary so t2 would
        // land in a later event-loop turn without the _idleStart assignment.
        { const s = performance.now(); while (performance.now() - s < 2) {} }
        const { promise, resolve } = Promise.withResolvers();
        const t2 = setTimeout(() => {
          order.push("t2");
          resolve({ immediateRan, order: order.join(",") });
        });
        t2._idleStart = t1._idleStart;
        return promise;
      }
      for (let i = 0; i < 50; i++) {
        const { immediateRan, order } = await once();
        if (immediateRan) {
          console.log("FAIL: immediate ran before t2 on iteration " + i);
          process.exit(1);
        }
        if (order !== "t1,t2") {
          console.log("FAIL: wrong order " + order + " on iteration " + i);
          process.exit(1);
        }
      }
      console.log("ok");
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout.trim()).toBe("ok");
    expect(exitCode).toBe(0);
  });

  it("ignores non-finite values and cleared timers", async () => {
    const t1 = setTimeout(() => {}, 10) as any;
    t1._idleStart = "not a number";
    expect(t1._idleStart).toBe("not a number");
    t1._idleStart = NaN;
    expect(Number.isNaN(t1._idleStart)).toBeTrue();
    t1._idleStart = Infinity;
    expect(t1._idleStart).toBe(Infinity);
    clearTimeout(t1);
    t1._idleStart = 0;
    expect(t1._idleStart).toBe(0);
  });

  it("does not overflow for extreme finite values", () => {
    const t1 = setTimeout(() => {}, 10) as any;
    t1._idleStart = Number.MAX_VALUE;
    expect(t1._idleStart).toBe(Number.MAX_VALUE);
    t1._idleStart = -Number.MAX_VALUE;
    expect(t1._idleStart).toBe(-Number.MAX_VALUE);
    clearTimeout(t1);
  });
});

it.each([
  ["Timeout", () => setTimeout(() => {}, 1000)],
  ["Immediate", () => setImmediate(() => {})],
] as const)("new %s() throws", (name, create) => {
  using timer = create();
  expect(timer.constructor.name).toBe(name);
  // @ts-expect-error
  expect(() => new timer.constructor()).toThrow(
    expect.objectContaining({ name: "TypeError", code: "ERR_ILLEGAL_CONSTRUCTOR", message: "Illegal constructor" }),
  );
});

describe("symbol-keyed methods", () => {
  const timeout = setTimeout(() => {}, 1000);
  const immediate = setImmediate(() => {});
  clearTimeout(timeout);
  clearImmediate(immediate);

  it.each([
    ["Timeout", Symbol.dispose, timeout],
    ["Timeout", Symbol.toPrimitive, timeout],
    ["Immediate", Symbol.dispose, immediate],
    // Not in Node.
    ["Immediate", Symbol.toPrimitive, immediate],
  ] as const)(
    "%s.prototype[%p] has no name and no parameters, and is writable, configurable and not enumerable",
    (name, symbol, timer) => {
      const { value, ...attributes } = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(timer), symbol)!;
      expect({ name: value.name, length: value.length, ...attributes }).toEqual({
        name: "",
        length: 0,
        writable: true,
        enumerable: false,
        configurable: true,
      });
    },
  );
});

describe.each(["with", "without"])("setImmediate %s timers running", mode => {
  // TODO(@190n) #17901 did not fix this for Windows
  it.todoIf(isWindows && mode == "with")(
    "has reasonable performance when nested",
    async () => {
      const process = Bun.spawn({
        cmd: [bunExe(), path.join(__dirname, "setImmediate-fixture.ts"), mode + "-interval"],
        stdout: "pipe",
        env: bunEnv,
      });

      await process.exited;
      const out = await process.stdout.text();
      expect(process.exitCode).toBe(0);
      // if this fails, there will be a nicer error than printing out the entire string
      expect((out.match(/\n/g) ?? []).length).toBe(5000);
      expect(out).toBe("callback\n".repeat(5000));
    },
    5000,
  );
});

it("should defer microtasks when an exception is thrown in an immediate", async () => {
  expect(await bunRun(["run", path.join(import.meta.dir, "timers-immediate-exception-fixture.js")])).toSpawn();
});

it("a promise assigned to _onTimeout resolves to undefined, not the timer's arguments", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const results = [];
        const thenable = { get then() { results.push("then was read"); } };
        for (const args of [[], [1], [thenable], [1, 2], [1, 2, 3]]) {
          const { promise } = Promise.withResolvers();
          setTimeout(() => {}, 1, ...args)._onTimeout = promise;
          const value = await promise;
          results.push(Object.prototype.toString.call(value));
        }
        console.log(results.join());
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode, signalCode: proc.signalCode }).toEqual({
    stdout: Array(5).fill("[object Undefined]").join() + "\n",
    stderr: "",
    exitCode: 0,
    signalCode: null,
  });
});

it("_onTimeout is the callback inside AsyncLocalStorage.run()", () => {
  const callback = () => {};
  const timer = new AsyncLocalStorage().run(1, () => setTimeout(callback, 100_000, 1, 2));
  try {
    expect((timer as any)._onTimeout).toBe(callback);
  } finally {
    clearTimeout(timer);
  }
});

it("timers/promises clears its timers with the globals that were there when it set them", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const live = new Set();
        const set = () => {
          const timer = { ref: () => timer, unref: () => timer, hasRef: () => true };
          live.add(timer);
          return timer;
        };
        const clear = timer => void live.delete(timer);
        Object.assign(globalThis, { setTimeout: set, setInterval: set, setImmediate: set });
        Object.assign(globalThis, { clearTimeout: clear, clearInterval: clear, clearImmediate: clear });

        const promises = require("node:timers/promises");
        const counts = [];
        for (const start of [promises.setTimeout, promises.setImmediate]) {
          const controller = new AbortController();
          const options = { signal: controller.signal };
          const aborted = (start === promises.setTimeout ? start(1000, null, options) : start(null, options)).catch(() => {});
          counts.push(live.size);
          controller.abort();
          await aborted;
          counts.push(live.size);
        }
        const iterator = promises.setInterval(1000)[Symbol.asyncIterator]();
        iterator.next();
        counts.push(live.size);
        await iterator.return();
        counts.push(live.size);
        console.log(counts.join());
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "1,0,1,0,1,0\n", stderr: "", exitCode: 0 });
});

// One turn of Node's loop is the poll (I/O callbacks), the check phase (setImmediate), then the timers.
// Each script prints the order of its events. Each expected order is what Node.js v26.3.0 prints.
describe.concurrent("event loop phases", () => {
  async function run(cmd: string[], env: Record<string, string | undefined> = bunEnv, cwd?: string) {
    await using proc = Bun.spawn({ cmd: [bunExe(), ...cmd], env, cwd, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  // `pair` runs `onData` in the first I/O callback of the client of a loopback connection.
  // `log` returns a function that records events, prints them after `count`, then runs `finish`.
  const prelude = `
    const net = require("net");
    function pair(onData) {
      let serverSocket;
      const server = net.createServer(socket => {
        serverSocket = socket;
        socket.write("go");
      });
      server.listen(0, "127.0.0.1", () => {
        const client = net.connect(server.address().port, "127.0.0.1");
        client.once("data", () => onData(client, server, serverSocket));
      });
    }
    function busy(ms) {
      const end = performance.now() + ms;
      while (performance.now() < end) {}
    }
    function log(count, finish) {
      const order = [];
      return what => {
        if (order.push(what) === count) {
          console.log(order.join(","));
          finish();
        }
      };
    }
  `;
  // The callback sets a 1 ms timer, queues an immediate, and returns after the timer is due.
  const timerAndImmediate = `
    setTimeout(() => seen("timeout"), 1);
    setImmediate(() => seen("immediate"));
    busy(5);
  `;
  const inSocketCallback = `
    pair((client, server, serverSocket) => {
      const seen = log(2, () => (client.destroy(), serverSocket.destroy(), server.close()));
      ${timerAndImmediate}
    });
  `;

  // Todo on Windows: libuv runs the timers inside the poll there, and the check phase still comes before the poll.
  const nodeOrder: [string, string, string][] = [
    ["a socket 'data' callback queues", inSocketCallback, "immediate,timeout"],
    [
      "an http request handler queues",
      `const http = require("http");
       const server = http.createServer((req, res) => {
         const seen = log(2, () => (res.end(), server.close()));
         ${timerAndImmediate}
       });
       server.listen(0, () => http.get({ port: server.address().port, agent: false }, res => res.resume()));`,
      "immediate,timeout",
    ],
    [
      "a dgram 'message' callback queues",
      `const socket = require("dgram").createSocket("udp4");
       socket.on("message", () => {
         const seen = log(2, () => socket.close());
         ${timerAndImmediate}
       });
       socket.bind(0, "127.0.0.1", () => socket.send("x", socket.address().port, "127.0.0.1"));`,
      "immediate,timeout",
    ],
    [
      "the 'exit' callback of a child process queues",
      `const child = require("child_process").spawn(process.execPath, ["-e", "0"], { stdio: "ignore" });
       child.on("exit", () => {
         const seen = log(2, () => {});
         ${timerAndImmediate}
       });`,
      "immediate,timeout",
    ],
    [
      "an IPC 'message' callback queues",
      `const child = require("child_process").spawn(
         process.execPath,
         ["-e", "process.send('hi'); process.on('message', () => {});"],
         { stdio: ["ignore", "ignore", "inherit", "ipc"] },
       );
       child.on("message", () => {
         const seen = log(2, () => child.disconnect());
         ${timerAndImmediate}
       });`,
      "immediate,timeout",
    ],
    [
      "a socket callback in a Worker queues",
      `new (require("worker_threads").Worker)(${JSON.stringify(prelude + inSocketCallback)}, { eval: true });`,
      "immediate,timeout",
    ],
    [
      "a Bun.serve fetch handler queues",
      `const server = Bun.serve({
         port: 0,
         fetch() {
           const seen = log(2, () => server.stop(true));
           ${timerAndImmediate}
           return new Response("ok");
         },
       });
       fetch(server.url).then(response => response.text());`,
      "immediate,timeout",
    ],
  ];
  for (const [what, script, expected] of nodeOrder) {
    test.todoIf(isWindows)(`an immediate that ${what} runs before a timer that came due in that callback`, async () => {
      expect(await run(["-e", prelude + script])).toEqual({ stdout: expected + "\n", stderr: "", exitCode: 0 });
    });
  }

  // node:net emits 'close' from an immediate, and node:http's Agent drops the socket from its pool there.
  test.todoIf(isWindows)(
    "the 'close' of a socket that an I/O callback destroys comes before a timer that came due in that callback",
    async () => {
      const script = `${prelude}
        pair((client, server, serverSocket) => {
          const seen = log(2, () => (serverSocket.destroy(), server.close()));
          client.on("close", () => seen("close"));
          setTimeout(() => seen("timeout"), 1);
          client.destroy();
          busy(5);
        });
      `;
      expect(await run(["-e", script])).toEqual({ stdout: "close,timeout\n", stderr: "", exitCode: 0 });
    },
  );

  // The first immediate makes the client readable and returns with a timer due. Node runs the timer,
  // then the poll, then the check phase for both the immediate it queued and the one the I/O callback queued.
  test.todoIf(isWindows)("a due timer runs before the next poll, and a queued immediate after it", async () => {
    const script = `${prelude}
      pair((client, server, serverSocket) => {
        const seen = log(5, () => (client.destroy(), serverSocket.destroy(), server.close()));
        client.on("data", () => {
          seen("io");
          setImmediate(() => seen("immediate from io"));
        });
        setImmediate(() => {
          seen("immediate");
          setTimeout(() => seen("timeout"), 1);
          setImmediate(() => seen("immediate from immediate"));
          serverSocket.write("again");
          busy(8);
        });
      });
    `;
    expect(await run(["-e", script])).toEqual({
      stdout: "immediate,timeout,io,immediate from immediate,immediate from io\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test.todoIf(isWindows)(
    "an immediate that an I/O callback queues runs before a MessagePort message it posted",
    async () => {
      const script = `${prelude}
        const { port1, port2 } = new (require("worker_threads").MessageChannel)();
        pair((client, server, serverSocket) => {
          const seen = log(2, () => (port1.close(), client.destroy(), serverSocket.destroy(), server.close()));
          port2.on("message", () => seen("message"));
          port1.postMessage(1);
          setImmediate(() => seen("immediate"));
        });
      `;
      expect(await run(["-e", script])).toEqual({ stdout: "immediate,message\n", stderr: "", exitCode: 0 });
    },
  );

  test("a timer that came due in an I/O callback runs before a thread pool callback", async () => {
    const script = `${prelude}
      pair((client, server, serverSocket) => {
        const seen = log(2, () => (client.destroy(), serverSocket.destroy(), server.close()));
        require("crypto").pbkdf2("a", "b", 1, 8, "sha256", () => seen("pool"));
        setTimeout(() => seen("timeout"), 1);
        busy(20);
      });
    `;
    expect(await run(["-e", script])).toEqual({ stdout: "timeout,pool\n", stderr: "", exitCode: 0 });
  });

  // Node runs a thread pool callback in the poll phase, so the connect it
  // starts completes in a later poll, after the check phase.
  test("an immediate that a thread pool callback queues runs before the connect that callback started", async () => {
    const script = `${prelude}
      const server = net.createServer(socket => socket.end());
      server.listen(0, "127.0.0.1", () => {
        require("fs").stat(".", () => {
          const seen = log(2, () => {});
          const client = net.connect(server.address().port, "127.0.0.1");
          client.on("connect", () => seen("connect"));
          setImmediate(() => seen("immediate"));
          client.on("close", () => server.close());
          client.resume();
        });
      });
    `;
    expect(await run(["-e", script])).toEqual({ stdout: "immediate,connect\n", stderr: "", exitCode: 0 });
  });

  test("an immediate that an immediate queues runs after the next poll", async () => {
    const script = `${prelude}
      pair((client, server, serverSocket) => {
        let received = false;
        serverSocket.on("data", () => (received = true));
        setImmediate(() => {
          client.write("x");
          setImmediate(() => {
            console.log(received ? "after the poll" : "before the poll");
            client.destroy();
            serverSocket.destroy();
            server.close();
          });
        });
      });
    `;
    expect(await run(["-e", script])).toEqual({ stdout: "after the poll\n", stderr: "", exitCode: 0 });
  });

  test("a MessagePort message arrives between an immediate and the immediate it queued", async () => {
    const script = `${prelude}
      const { port1, port2 } = new (require("worker_threads").MessageChannel)();
      const seen = log(3, () => port1.close());
      port2.on("message", () => seen("message"));
      require("fs").stat(".", () => {
        setImmediate(() => {
          seen("immediate");
          port1.postMessage(1);
          setImmediate(() => seen("immediate from immediate"));
        });
      });
    `;
    expect(await run(["-e", script])).toEqual({
      stdout: "immediate,message,immediate from immediate\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("a due unref'd timer runs after an I/O callback unrefs the last handle", async () => {
    const script = `${prelude}
      const order = [];
      process.on("exit", () => console.log(order.join(",")));
      pair((client, server, serverSocket) => {
        setTimeout(() => order.push("timeout"), 1).unref();
        busy(5);
        client.unref();
        serverSocket.unref();
        server.unref();
        order.push("unref");
      });
    `;
    expect(await run(["-e", script])).toEqual({ stdout: "unref,timeout\n", stderr: "", exitCode: 0 });
  });

  // The 'unhandledRejection' listener runs only if the rejection is still unhandled when it is reported.
  test("a rejection that an I/O callback leaves unhandled is reported before an immediate can handle it", async () => {
    const script = `${prelude}
      pair((client, server, serverSocket) => {
        const seen = log(2, () => (client.destroy(), serverSocket.destroy(), server.close()));
        process.on("unhandledRejection", () => seen("unhandledRejection"));
        const rejected = Promise.reject(new Error("made in an I/O callback"));
        setImmediate(() => {
          seen("immediate");
          rejected.catch(() => {});
        });
      });
    `;
    expect(await run(["-e", script])).toEqual({ stdout: "unhandledRejection,immediate\n", stderr: "", exitCode: 0 });
  });

  test("a rejection in a timer is reported before the next I/O callback can handle it", async () => {
    const script = `${prelude}
      const order = [];
      process.on("unhandledRejection", error => order.push("unhandled: " + error.message));
      process.on("exit", () => console.log(order.join(",")));
      let rejected;
      pair((client, server, serverSocket) => {
        serverSocket.on("data", () => {
          order.push("data");
          rejected.catch(() => {});
          client.destroy();
          server.close();
        });
        setTimeout(() => {
          client.write("x");
          rejected = Promise.reject(new Error("rejected in a timer"));
        }, 1);
      });
    `;
    const { stdout, exitCode } = await run(["-e", script]);
    expect(stdout).toBe("unhandled: rejected in a timer,data\n");
    expect(exitCode).toBe(0);
  });

  // Under `bun test` a delay of 0 is due at once, so no callback has to wait for the timer.
  test.todoIf(isWindows)("setTimeout(0) beside setImmediate in an I/O callback of this process", async () => {
    const order: string[] = [];
    const { promise, resolve } = Promise.withResolvers<void>();
    const server = net.createServer(socket => socket.end("x"));
    server.listen(0, "127.0.0.1", () => {
      const client = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
      client.on("data", () => {
        const seen = (what: string) => order.push(what) === 2 && (client.destroy(), server.close(), resolve());
        setTimeout(() => seen("timeout"), 0);
        setImmediate(() => seen("immediate"));
      });
    });
    await promise;
    expect(order).toEqual(["immediate", "timeout"]);
  });

  // `expect(promise).resolves` waits for a pending promise in a nested loop.
  // There, an I/O callback does not drain the nextTick queue when it returns.
  test("in a nested loop, a nextTick queued by an I/O callback runs before an immediate it queued", async () => {
    const order: string[] = [];
    const { promise, resolve } = Promise.withResolvers<void>();
    const server = net.createServer(socket => socket.end("x"));
    server.listen(0, "127.0.0.1", () => {
      const client = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
      client.on("data", () => {
        setImmediate(() => {
          order.push("immediate");
          client.destroy();
          server.close();
          resolve();
        });
        process.nextTick(() => order.push("tick"));
      });
    });
    await expect(promise).resolves.toBeUndefined();
    expect(order).toEqual(["tick", "immediate"]);
  });

  // A preload's promise is awaited by the loop's caller. The listening server
  // keeps the loop active and the GC timer is off, so a poll that waited after
  // the promise settled would not return before the test times out.
  const preloadTest = (what: string, awaited: string, todo = false) =>
    test.todoIf(todo)(`a preload that awaits ${what} does not wait for I/O before the entry point runs`, async () => {
      using dir = tempDir("timers-phase-preload", {
        "preload.mjs": `
          import net from "node:net";
          globalThis.server = net.createServer();
          await new Promise(resolve => globalThis.server.listen(0, resolve));
          await new Promise(resolve => ${awaited});
        `,
        "main.mjs": `
          console.log("main");
          globalThis.server.close();
        `,
      });
      const env = { ...bunEnv, BUN_GC_TIMER_DISABLE: "1" };
      expect(await run(["--preload", "./preload.mjs", "./main.mjs"], env, String(dir))).toEqual({
        stdout: "main\n",
        stderr: "",
        exitCode: 0,
      });
    });
  preloadTest("a timer", "setTimeout(resolve, 1)");
  preloadTest("an immediate", "setImmediate(resolve)", isWindows);
});
