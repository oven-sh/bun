import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows } from "harness";

// https://bugs.webkit.org/show_bug.cgi?id=293319
// AbortController.signal.reason is lost after garbage collection
describe("AbortController GC", () => {
  // https://bugs.webkit.org/show_bug.cgi?id=236353
  // verifyGC + collectContinuously is prohibitively slow under Windows CI and
  // the code path under test is platform-independent.
  test.skipIf(isWindows)(
    "reason is marked across concurrent GC (write barrier / output constraint)",
    async () => {
      // verifyGC asserts on reachable cells the concurrent collector missed.
      // Before the fix, abort() after the controller was scanned stored the
      // reason with no write barrier / output constraint, leaving it unmarked.
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
            const controllers = [];
            for (let iter = 0; iter < 500; iter++) {
              const c = new AbortController();
              controllers.push(c);
              const garbage = [];
              for (let j = 0; j < 50; j++) garbage.push({ a: j, b: new Array(10).fill(j) });
              c.abort(new Error("reason-" + iter));
            }
            let lost = 0;
            for (const c of controllers) {
              if (!(c.signal.reason instanceof Error)) lost++;
            }
            console.log("PASS lost=" + lost);
          `,
        ],
        env: {
          ...bunEnv,
          BUN_JSC_verifyGC: "1",
          BUN_JSC_collectContinuously: "1",
          // `bun -e` sets numberOfGCMarkers=1 for one-shot startup, which
          // serializes marking and hides the race. Restore parallel marking.
          BUN_JSC_numberOfGCMarkers: "8",
        },
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      // On failure verifyGC prints "GC Verifier: ERROR cell ... was not marked"
      // to stderr and aborts before stdout is reached. stderr is included for
      // diagnostics only; debug/ASAN builds may emit benign warnings there.
      expect({ stdout: stdout.trim(), exitCode, stderr }).toEqual({
        stdout: "PASS lost=0",
        exitCode: 0,
        stderr: expect.not.stringContaining("was not marked"),
      });
    },
    120_000,
  );

  test("signal.reason survives GC when only controller is retained", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          function createAbortedController(message) {
            const controller = new AbortController();
            controller.abort(new Error(message));
            return controller;
          }

          const errorMessage = "my potato";
          const controller = createAbortedController(errorMessage);

          // Force GC multiple times to trigger collection of signal.reason
          // if it's not properly marked
          for (let i = 0; i < 10; i++) {
            Bun.gc(true);
          }

          if (controller.signal.reason?.message !== errorMessage) {
            console.error("FAIL: reason was", controller.signal.reason);
            process.exit(1);
          }
          console.log("PASS");
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(stdout.trim()).toBe("PASS");
    expect(exitCode).toBe(0);
  });

  // JSC's parallel marker threads must not prune the dependent signal's source set.
  test("AbortSignal.any() dependent signals survive parallel GC after their sources are collected", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const noop = () => {};
          function makeBatch(n) {
            const out = [];
            for (let i = 0; i < n; i++) {
              // The controllers (and their signals) are dropped, so every source of the
              // dependent signal is collected, leaving only dead weak references behind.
              const a = new AbortController();
              const b = new AbortController();
              const c = new AbortController();
              const dep = AbortSignal.any([a.signal, b.signal, c.signal]);
              dep.addEventListener("abort", noop);
              out.push(dep);
            }
            return out;
          }
          const keep = [];
          for (let round = 0; round < 24; round++) {
            keep.push(makeBatch(100));
            if (keep.length > 6) keep.shift();
            Bun.gc(true);
          }
          console.log("PASS");
        `,
      ],
      env: {
        ...bunEnv,
        // `bun -e` defaults to a single GC marker; the weak-handle visit has to happen on
        // the parallel marker threads to reach the cross-thread mutation.
        BUN_JSC_numberOfGCMarkers: "8",
      },
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    // stderr is only reported for diagnostics; debug/ASAN builds may emit benign warnings.
    expect({ stdout: stdout.trim(), exitCode, stderr }).toEqual({
      stdout: "PASS",
      exitCode: 0,
      stderr: expect.any(String),
    });
  });

  // collectContinuously is very slow on Windows CI; the code under test is
  // identical across platforms.
  test.skipIf(isWindows)(
    "AbortSignal.abort()'s default reason survives GC for fetch / throwIfAborted / any",
    async () => {
      // The default DOMException for AbortSignal.abort() was stored in
      // m_reason (a JSC::Weak) before the JSAbortSignal wrapper existed, so a
      // GC during toJSNewlyCreated()'s allocation could collect it and fetch
      // would reject with `null`. collectContinuously makes that GC likely.
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
            const bad = [];
            for (let i = 0; i < 10000; i++) {
              const sig = AbortSignal.abort();
              const err = await fetch("http://127.0.0.1:1/", { signal: sig }).catch(e => e);
              if (err?.name !== "AbortError") bad.push("fetch rejection " + Bun.inspect(err));
              else if (err !== sig.reason) bad.push("fetch rejection !== signal.reason");
            }
            for (let i = 0; i < 10000; i++) {
              const signal = AbortSignal.abort();
              try { signal.throwIfAborted(); bad.push("throwIfAborted did not throw"); }
              catch (e) {
                if (e?.name !== "AbortError") bad.push("throwIfAborted " + Bun.inspect(e));
                else if (e !== signal.reason) bad.push("throwIfAborted !== signal.reason");
              }
              const source = AbortSignal.abort();
              const any = AbortSignal.any([source]);
              if (any.reason?.name !== "AbortError") bad.push("any.reason " + Bun.inspect(any.reason));
              else if (any.reason !== source.reason) bad.push("any.reason !== source.reason");
            }
            console.log(bad.length ? "bad=" + bad.length + " first=" + bad[0] : "bad=0");
          `,
        ],
        env: { ...bunEnv, BUN_JSC_collectContinuously: "1" },
        stderr: "pipe",
        stdout: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout: stdout.trim(), stderr }).toEqual({ stdout: "bad=0", stderr: "" });
      expect(exitCode).toBe(0);
    },
    60_000,
  );

  test("signal.reason survives GC with many controllers", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const controllers = [];
          for (let i = 0; i < 100; i++) {
            const c = new AbortController();
            c.abort({ index: i, data: "x".repeat(100) });
            controllers.push(c);
          }

          for (let i = 0; i < 10; i++) {
            Bun.gc(true);
          }

          for (let i = 0; i < 100; i++) {
            const reason = controllers[i].signal.reason;
            if (!reason || reason.index !== i) {
              console.error("FAIL at index", i, "reason:", reason);
              process.exit(1);
            }
          }
          console.log("PASS");
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(stdout.trim()).toBe("PASS");
    expect(exitCode).toBe(0);
  });

  // The signal's wrapper owns the JS functions of its event listeners
  // (JSEventListener::m_wrapper). It must not be collected once aborted while the
  // retained controller still exposes the signal, or those listeners are lost.
  test("abort event listeners survive GC when only controller is retained", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          let fired = 0;
          const controllers = [];
          for (let i = 0; i < 200; i++) {
            const ac = new AbortController();
            ac.signal.addEventListener("abort", () => {
              fired++;
            });
            ac.signal.tag = i;
            ac.abort();
            controllers.push(ac);
          }
          if (fired !== 200) {
            console.error("FAIL: expected 200 abort events before GC, got", fired);
            process.exit(1);
          }

          for (let i = 0; i < 10; i++) {
            Bun.gc(true);
          }

          let lostTags = 0;
          for (let i = 0; i < controllers.length; i++) {
            if (controllers[i].signal.tag !== i) lostTags++;
          }
          for (const ac of controllers) {
            ac.signal.dispatchEvent(new Event("abort"));
          }
          if (lostTags !== 0 || fired !== 400) {
            console.error("FAIL: lostTags =", lostTags, "fired =", fired);
            process.exit(1);
          }
          console.log("PASS");
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect({ stdout: stdout.trim(), exitCode, stderr }).toEqual({ stdout: "PASS", exitCode: 0, stderr });
  });

  // https://dom.spec.whatwg.org/#abort-signal-garbage-collection
  describe("a dependent signal that script cannot reach", () => {
    async function run(script: string) {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
            const turn = () => new Promise(resolve => setImmediate(resolve));
            async function collect() {
              for (let i = 0; i < 4; i++) {
                Bun.gc(true);
                await turn();
              }
            }
            ${script}
          `,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout: stdout.trim(), stderr }).toEqual({ stdout: "PASS", stderr: "" });
      expect(exitCode).toBe(0);
    }

    test.concurrent("removes the listeners that were added with it", () =>
      run(`
        const controller = new AbortController();
        const target = new EventTarget();
        let calls = 0;
        (() => {
          for (let i = 0; i < 20; i++) {
            const signal = AbortSignal.any([AbortSignal.any([controller.signal])]);
            target.addEventListener("x", () => calls++, { signal });
          }
        })();
        await collect();
        target.dispatchEvent(new Event("x"));
        controller.abort();
        target.dispatchEvent(new Event("x"));
        console.log(calls === 20 ? "PASS" : "calls: " + calls);
      `),
    );

    test.concurrent("aborts a pipe", () =>
      run(`
        const controller = new AbortController();
        const reasons = [];
        const source = () => new ReadableStream({ cancel: reason => void reasons.push(reason) });
        (() => {
          for (let i = 0; i < 20; i++) {
            const signal = AbortSignal.any([controller.signal]);
            source().pipeTo(new WritableStream(), { signal }).catch(() => {});
            source().pipeThrough(new TransformStream(), { signal });
          }
        })();
        await collect();
        controller.abort("stop");
        await turn();
        const right = reasons.filter(it => it === "stop").length;
        console.log(right === 40 ? "PASS" : "canceled: " + right);
      `),
    );

    // https://github.com/oven-sh/bun/issues/51192
    test.concurrent("aborts a pipe when a timeout is over, or another source aborts", () =>
      run(`
        import { jest } from "bun:test";
        jest.useFakeTimers({ doNotFake: ["setImmediate"] });
        const pipe = signal => new ReadableStream({ pull: () => new Promise(() => {}) })
          .pipeTo(new WritableStream(), { signal })
          .then(() => "done", error => error.name ?? error);
        const [first, second] = [new AbortController(), new AbortController()];
        const pipes = [
          pipe(AbortSignal.any([AbortSignal.timeout(1000)])),
          pipe(AbortSignal.any([AbortSignal.timeout(1e6), first.signal])),
          pipe(AbortSignal.any([AbortSignal.timeout(1e6), second.signal])),
        ];
        await collect();
        jest.advanceTimersByTime(1000);
        first.abort("first");
        // It discards the timeouts.
        jest.useRealTimers();
        await collect();
        second.abort("second");
        const results = String(await Promise.all(pipes));
        console.log(results === "TimeoutError,first,second" ? "PASS" : results);
      `),
    );

    const signals = ["request.signal", "AbortSignal.any([request.signal])"];
    test.concurrent.each(signals)("aborts a pipe when the client of a request is gone: %s", signal =>
      run(`
        const { promise, resolve } = Promise.withResolvers();
        const arrived = Promise.withResolvers();
        const server = Bun.serve({
          port: 0,
          idleTimeout: 0,
          fetch(request) {
            new ReadableStream({ cancel: () => resolve("PASS") })
              .pipeTo(new WritableStream(), { signal: ${signal} })
              .catch(() => {});
            arrived.resolve();
            return new Promise(() => {});
          },
        });
        const client = new AbortController();
        fetch(server.url, { signal: client.signal }).catch(() => {});
        await arrived.promise;
        await collect();
        client.abort();
        console.log(await promise);
        process.exit();
      `),
    );

    test.concurrent("is collected along with what listens, or a pipe that knows its controller", () =>
      run(`
        import { heapStats } from "bun:jsc";
        const controller = new AbortController();
        (() => {
          for (let i = 0; i < 200; i++) {
            const signal = AbortSignal.any([controller.signal]);
            new EventTarget().addEventListener("x", () => {}, { signal });
            const known = new AbortController();
            const dependent = AbortSignal.any([known.signal]);
            dependent.addEventListener("abort", () => {}, { signal: known.signal });
            const abandoned = new AbortController();
            new ReadableStream({ pull: () => abandoned.signal.throwIfAborted() })
              .pipeTo(new WritableStream(), { signal: AbortSignal.any([abandoned.signal]) });
          }
        })();
        await collect();
        const left = heapStats().objectTypeCounts.AbortSignal;
        controller.abort();
        console.log(left < 50 ? "PASS" : "left: " + left);
      `),
    );

    test.concurrent("leaves nothing on its sources when a pipe ends", () =>
      run(`
        import { heapStats } from "bun:jsc";
        const controllers = [new AbortController(), new AbortController()];
        const signals = controllers.map(it => it.signal);
        for (let i = 0; i < 200; i++) {
          const pipe = i % 4 === 0
            ? new ReadableStream()
            : new ReadableStream({ start: controller => controller.close() });
          const last = new AbortController();
          const done = pipe.pipeTo(new WritableStream(), { signal: AbortSignal.any([...signals, last.signal]) });
          if (i % 4 === 0) last.abort();
          await done.catch(() => {});
        }
        await collect();
        const left = heapStats().objectTypeCounts.AbortSignal;
        console.log(left < 50 ? "PASS" : "left: " + left);
      `),
    );
  });
});

describe("fetch(request) rejects with the reason of the signal each time", () => {
  function withController(makeSignal: (signal: AbortSignal) => AbortSignal, makeReason?: () => Error) {
    return (url: string) => {
      const controller = new AbortController();
      const request = new Request(url, { signal: makeSignal(controller.signal) });
      controller.abort(makeReason?.());
      return request;
    };
  }
  const abortError = { isDOMException: true, name: "AbortError", code: 20 };
  const timeoutError = { isDOMException: true, name: "TimeoutError", code: 23 };
  const makeOwnError = () => new RangeError("the program's own");
  const ownError = { isDOMException: false, name: "RangeError", code: undefined };
  const requests: Record<string, [makeRequest: (url: string) => Request, error: object]> = {
    "controller.abort()": [withController(signal => signal), abortError],
    "controller.abort(), for a clone of the request": [
      url => withController(signal => signal)(url).clone() as Request,
      abortError,
    ],
    "AbortSignal.abort()": [url => new Request(url, { signal: AbortSignal.abort() }), abortError],
    "AbortSignal.timeout()": [url => new Request(url, { signal: AbortSignal.timeout(1) }), timeoutError],
    "AbortSignal.any() of a signal that aborts later": [
      withController(signal => AbortSignal.any([signal])),
      abortError,
    ],
    "AbortSignal.any() of an aborted signal": [
      url => new Request(url, { signal: AbortSignal.any([AbortSignal.abort()]) }),
      abortError,
    ],
    "AbortSignal.any() of AbortSignal.timeout()": [
      url => new Request(url, { signal: AbortSignal.any([AbortSignal.timeout(1)]) }),
      timeoutError,
    ],
    "controller.abort(error)": [withController(signal => signal, makeOwnError), ownError],
    "AbortSignal.abort(error)": [url => new Request(url, { signal: AbortSignal.abort(makeOwnError()) }), ownError],
    "AbortSignal.abort(error), for a clone of the request": [
      url => new Request(url, { signal: AbortSignal.abort(makeOwnError()) }).clone() as Request,
      ownError,
    ],
    "AbortSignal.abort(error), for a request made from the request": [
      url => new Request(new Request(url, { signal: AbortSignal.abort(makeOwnError()) })),
      ownError,
    ],
    "AbortSignal.any() of a signal that aborts later with an error": [
      withController(signal => AbortSignal.any([signal]), makeOwnError),
      ownError,
    ],
    "AbortSignal.any() of the signal of another request": [
      url => {
        const other = new Request(url, { signal: AbortSignal.abort(makeOwnError()) });
        return new Request(url, { signal: AbortSignal.any([other.signal]) });
      },
      ownError,
    ],
    "AbortSignal.any() of AbortSignal.abort(error)": [
      url => new Request(url, { signal: AbortSignal.any([AbortSignal.abort(makeOwnError())]) }),
      ownError,
    ],
  };

  const rejectionOf = (request: Request) =>
    fetch(request).then(
      () => "it was answered",
      error => error,
    );
  const describeError = (error: any) => ({
    isDOMException: error instanceof DOMException,
    name: error?.name,
    code: error?.code,
  });

  // In the turn that made an object, the stack can still hold it.
  async function collectGarbage() {
    for (let i = 0; i < 3; i++) {
      Bun.gc(true);
      await new Promise(resolve => setImmediate(resolve));
    }
  }

  async function expectRejections(request: Request, expected: object) {
    const errors: object[] = [];
    await collectGarbage();
    for (let i = 0; i < 4; i++) {
      errors.push(describeError(await rejectionOf(request)));
      await collectGarbage();
    }
    expect(errors).toEqual(Array(4).fill(expected));

    const first = await rejectionOf(request);
    await collectGarbage();
    expect(await rejectionOf(request)).toBe(first);
    expect(request.signal.reason).toBe(first);
    expect(await rejectionOf(request)).toBe(first);
  }

  test.each(Object.keys(requests))("%s", async name => {
    await using server = Bun.serve({ port: 0, fetch: () => new Promise<Response>(() => {}) });
    const [makeRequest, error] = requests[name];
    await expectRejections(makeRequest(server.url.href), error);
  });

  test("a request of Bun.serve() whose client has gone", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          let request;
          const clientHasGone = Promise.withResolvers();
          const server = Bun.serve({
            port: 0,
            fetch(received) {
              request = received;
              const start = controller => controller.enqueue("start");
              return new Response(new ReadableStream({ start, cancel: () => clientHasGone.resolve() }));
            },
          });
          const client = new AbortController();
          await fetch(server.url, { signal: client.signal });
          client.abort();
          await clientHasGone.promise;
          for (let i = 0; i < 4; i++) {
            for (let j = 0; j < 3; j++) {
              Bun.gc(true);
              await new Promise(resolve => setImmediate(resolve));
            }
            console.log(await fetch(request).then(() => "it was answered", error => error?.name + " " + error?.code));
          }
          process.exit(0);
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "AbortError 20\n".repeat(4), stderr: "", exitCode: 0 });
  });
});
