import { AsyncLocalStorage, AsyncResource } from "async_hooks";
import { heapStats } from "bun:jsc";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import http2 from "http2";
import { once } from "node:events";
import http from "node:http";
import net from "node:net";

describe("AsyncLocalStorage", () => {
  test("throw inside of AsyncLocalStorage.run() will be passed out", () => {
    const s = new AsyncLocalStorage();
    expect(() => {
      s.run(1, () => {
        throw new Error("error");
      });
    }).toThrow("error");
  });

  // The post-run restoration assert must account for getStore() falling
  // through to defaultValue once the entry is removed (debug builds only).
  test("run() works with a defaultValue and no prior context", () => {
    const s = new AsyncLocalStorage({ defaultValue: "def" });
    expect(s.run("x", () => 42)).toBe(42);
    expect(s.getStore()).toBe("def");

    // nested inside another storage's context: entry is spliced, not cleared
    const other = new AsyncLocalStorage();
    other.run(1, () => {
      const inner = new AsyncLocalStorage({ defaultValue: "d2" });
      expect(inner.run("y", () => 7)).toBe(7);
      expect(inner.getStore()).toBe("d2");
    });

    // disable() during the callback: run() finally re-enables (Node's is
    // unconditionally enterWith(prior)), so getStore() falls through to
    // defaultValue. Verified against Node v26.4.0 (both --async-context-frame
    // and --no-async-context-frame).
    const s3 = new AsyncLocalStorage({ defaultValue: "d3" });
    expect(
      s3.run("z", () => {
        s3.disable();
        return 9;
      }),
    ).toBe(9);
    expect(s3.getStore()).toBe("d3");

    // Bare disable() without run(): getStore() returns defaultValue, not
    // undefined (Node v26 both impls).
    const s4 = new AsyncLocalStorage({ defaultValue: "d4" });
    s4.enterWith("v");
    s4.disable();
    expect(s4.getStore()).toBe("d4");
  });

  // NaN is a legal store value in Node; === cannot compare it.
  // Verified against Node v26.3.0.
  test("NaN is usable as a store value and as defaultValue", () => {
    const s = new AsyncLocalStorage();
    expect(s.run(NaN, () => s.getStore())).toBeNaN();

    const withDefault = new AsyncLocalStorage({ defaultValue: NaN });
    expect(withDefault.run("x", () => 42)).toBe(42);
    expect(withDefault.getStore()).toBeNaN();

    const other = new AsyncLocalStorage();
    const s2 = new AsyncLocalStorage();
    try {
      other.enterWith("keep");
      s2.enterWith(NaN);
      expect(s2.getStore()).toBeNaN();
      expect(other.getStore()).toBe("keep");
    } finally {
      // enterWith() is not scoped: splice both back out so later tests still
      // start from an empty context.
      s2.disable();
      other.disable();
    }
  });

  // Node compares stores with the primordial ObjectIs, which userland cannot
  // reach. Subprocess: patches a global. Verified against Node v26.3.0.
  test("run() is unaffected by a userland Object.is patch", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `Object.is = () => true;
         const { AsyncLocalStorage } = require("async_hooks");
         const s = new AsyncLocalStorage();
         console.log(s.run("v", () => s.getStore()));`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), exitCode }).toEqual({ stdout: "v", exitCode: 0 });
    expect(stderr).not.toContain("AssertionError");
  });

  // run() entered on a disabled storage must still restore on the way out:
  // node's finally is an unconditional enterWith(prior), so the store must not
  // survive past run(). Verified against Node v26.3.0.
  test("run() on a disabled storage does not leak the store past the callback", () => {
    const a = new AsyncLocalStorage();
    a.disable();
    expect(a.run("Y", () => a.getStore())).toBe("Y");
    expect(a.getStore()).toBeUndefined();

    const b = new AsyncLocalStorage({ defaultValue: "D" });
    b.disable();
    expect(b.run("Y", () => b.getStore())).toBe("Y");
    expect(b.getStore()).toBe("D");

    // ...including when the callback disables it again.
    const c = new AsyncLocalStorage({ defaultValue: "D" });
    c.disable();
    c.run("Y", () => c.disable());
    expect(c.getStore()).toBe("D");
  });

  // A snapshot-restored frame can hold a value for a disabled storage, which
  // getStore() masks with defaultValue — run() must not short-circuit on that
  // comparison and leave the masked value visible. Verified against Node v26.3.0.
  test("run() inside a snapshot does not expose a disabled storage's frame value", () => {
    const als = new AsyncLocalStorage<string>();
    let snap!: <T>(fn: () => T) => T;
    als.run("X", () => {
      snap = AsyncLocalStorage.snapshot();
    });
    als.disable();
    expect(snap(() => als.exit(() => als.getStore()))).toBeUndefined();

    const withDefault = new AsyncLocalStorage<string | undefined>({ defaultValue: "D" });
    let snap2!: <T>(fn: () => T) => T;
    withDefault.run("Y", () => {
      snap2 = AsyncLocalStorage.snapshot();
    });
    withDefault.disable();
    expect(snap2(() => withDefault.run(undefined, () => withDefault.getStore()))).toBeUndefined();
  });

  // run() on a disabled storage takes the full path and re-enables it.
  // Verified against Node.
  test("run(undefined)/exit() on a disabled storage re-enables it", () => {
    const als = new AsyncLocalStorage();
    als.disable();
    als.exit(() => {});
    als.run("Y", () => {});
    expect(als.getStore()).toBeUndefined();
  });

  // Behaviour verified against Node v26.4.0.
  test("run() short-circuits when the store value is unchanged (Object.is)", () => {
    const als1 = new AsyncLocalStorage();
    const als2 = new AsyncLocalStorage();
    const als3 = new AsyncLocalStorage({ defaultValue: "d" });
    try {
      // enterWith inside a same-value run survives past the run
      als1.enterWith("A");
      als1.run("A", () => als1.enterWith("B"));
      expect(als1.getStore()).toBe("B");

      // exit() on a fresh storage is a same-value (undefined) run
      als2.exit(() => als2.enterWith("C"));
      expect(als2.getStore()).toBe("C");

      // defaultValue counts as the "current" store
      als3.run("d", () => als3.enterWith("X"));
      expect(als3.getStore()).toBe("X");
    } finally {
      // enterWith() is not scoped: splice the entries back out so later
      // tests still start from an empty context.
      als1.disable();
      als2.disable();
      als3.disable();
    }
  });

  // Reaches the else-if(hasPrevious) re-enable branch in run()'s finally.
  test("disable() mid-run then finally restores the previous value", () => {
    const als = new AsyncLocalStorage();
    als.run("outer", () => {
      als.run("inner", () => als.disable());
      // Node v26: run's finally re-enters the previous value.
      expect(als.getStore()).toBe("outer");
    });
    expect(als.getStore()).toBeUndefined();

    // hasPrevious=true via enterWith, disable() mid-run of ANOTHER storage's callback.
    const alsA = new AsyncLocalStorage();
    const alsB = new AsyncLocalStorage();
    try {
      alsA.enterWith("prev");
      alsA.run("a", () => {
        alsB.run("b", () => alsA.disable());
        // Still inside alsA.run: finally hasn't fired yet, alsA is disabled.
        expect(alsA.getStore()).toBeUndefined();
      });
      expect(alsA.getStore()).toBe("prev");
    } finally {
      // alsB is spliced out by its own run(); enterWith('prev') is not scoped.
      alsA.disable();
    }
  });
});

// Node's disable() deletes the storage from the current frame object in place,
// so every disable() reaches continuations that captured that frame.
test("consecutive disable() calls exit continuations that captured the frame", async () => {
  const a = new AsyncLocalStorage();
  const b = new AsyncLocalStorage();
  a.enterWith(1);
  b.enterWith(2);
  const seen = Promise.all([
    new Promise(resolve => setTimeout(() => resolve([a.getStore(), b.getStore()]), 1)),
    Promise.resolve().then(() => [a.getStore(), b.getStore()]),
  ]);
  a.disable();
  b.disable();
  b.enterWith(3);
  expect(await seen).toEqual([
    [undefined, undefined],
    [undefined, undefined],
  ]);
  b.disable();
});

// Verified against Node v26: run()'s finally is enterWith(prior), so a binding
// the callback installed for the same storage is replaced, not stacked.
test("run() restores its own binding after enterWith()/withScope()/exit() inside the callback", () => {
  const a = new AsyncLocalStorage();
  a.run("outer", () => {
    a.run("inner", () => {
      using _ = a.withScope("scoped");
      expect(a.getStore()).toBe("scoped");
    });
    expect(a.getStore()).toBe("outer");
  });
  expect(a.getStore()).toBe(undefined);
  a.run(1, () => {
    a.run(2, () => {
      a.enterWith(3);
    });
    expect(a.getStore()).toBe(1);
    a.exit(() => {
      a.enterWith(4);
    });
    expect(a.getStore()).toBe(1);
  });
  expect(a.getStore()).toBe(undefined);
  // enterWith() of a storage bound below the run() frames copies them; the
  // restore must still go by value.
  const b = new AsyncLocalStorage();
  b.enterWith(0);
  a.run(1, () => {
    a.run(2, () => {
      a.run(3, () => {
        b.enterWith(9);
      });
      expect([a.getStore(), b.getStore()]).toEqual([2, 9]);
    });
    expect([a.getStore(), b.getStore()]).toEqual([1, 9]);
  });
  expect([a.getStore(), b.getStore()]).toEqual([undefined, 9]);
  b.disable();
  // disable() from inside a snapshot of the prior frame exits that frame in
  // place; run() still restores the value it saw on entry.
  a.enterWith(1);
  const resource = new AsyncResource("prior-frame");
  a.run(2, () => resource.runInAsyncScope(() => a.disable()));
  expect(a.getStore()).toBe(1);
  a.disable();
});

test("re-entering a storage inside run() does not grow the context", () => {
  const als = new AsyncLocalStorage();
  const other = new AsyncLocalStorage();
  const objects = () => {
    Bun.gc(true);
    return heapStats().objectCount;
  };
  als.run(0, () => {
    const before = objects();
    for (let i = 0; i < 100_000; i++) {
      als.run(1, () => {
        using _ = als.withScope(2);
      });
      als.run(1, () => {
        als.enterWith(3);
      });
      other.run(1, () => {
        other.disable();
      });
    }
    expect(objects() - before).toBeLessThan(1000);
    expect(als.getStore()).toBe(0);
  });
});

// Node's run() exits through enterWith(prior), a fresh frame: a disable() after
// run() returned reaches continuations captured since, not ones from before it.
test("disable() after a run() does not reach continuations captured before the run()", () => {
  const a = new AsyncLocalStorage();
  const b = new AsyncLocalStorage();
  const seen: unknown[] = [];
  a.run("outer", () => {
    b.run(2, () => {
      const before = AsyncLocalStorage.snapshot();
      a.run(1, () => {
        b.run(5, () => {});
      });
      const after = AsyncLocalStorage.snapshot();
      b.disable();
      seen.push(
        before(() => b.getStore()),
        after(() => b.getStore()),
        b.getStore(),
        a.getStore(),
      );
    });
    seen.push(a.getStore(), b.getStore());
  });
  seen.push(a.getStore(), b.getStore());
  expect(seen).toEqual([2, undefined, undefined, "outer", "outer", undefined, undefined, undefined]);
});

// Node's run() enters a fresh frame, so a disable() inside it only reaches
// continuations captured since; ones captured before keep their binding.
test("disable() inside another storage's run() does not reach earlier continuations", async () => {
  const a = new AsyncLocalStorage();
  const b = new AsyncLocalStorage();
  const seen = await a.run(1, () => {
    const earlier = new Promise(resolve => setTimeout(() => resolve(a.getStore()), 1));
    let during;
    b.run(2, () => {
      during = new Promise(resolve => setTimeout(() => resolve(a.getStore()), 1));
      a.disable();
    });
    a.run(5, () => {}); // re-enable
    return Promise.all([earlier, during]);
  });
  expect(seen).toEqual([1, undefined]);
});

// Node deletes from the current frame object only: a disable() run inside a
// snapshot of an older frame does not reach frames that were already derived
// from it, but frames derived afterwards inherit the deletion.
test("disable() inside a snapshot of an older frame only affects that frame and later copies", async () => {
  const a = new AsyncLocalStorage();
  const b = new AsyncLocalStorage();
  a.enterWith(1);
  const older = new AsyncResource("older"); // snapshot of the frame with a=1
  b.enterWith("x"); // current frame now derives from it
  const derivedBefore = new Promise(resolve => setTimeout(() => resolve([a.getStore(), b.getStore()]), 1));
  older.runInAsyncScope(() => a.disable());
  expect(a.getStore()).toBe(1); // current frame was derived before the delete
  const derivedAfter = older.runInAsyncScope(() => b.run(2, () => a.getStore()));
  expect(derivedAfter).toBe(undefined);
  expect(await derivedBefore).toEqual([1, "x"]);
  a.disable();
  b.disable();
});

test("re-entering after another storage's disable() stays cheap and does not inherit deeper deletions", () => {
  const a = new AsyncLocalStorage();
  const b = new AsyncLocalStorage();
  a.enterWith(0);
  b.enterWith(0);
  b.disable();
  for (let i = 0; i < 200; i++) a.enterWith(i); // must not blow up the frame's mask
  expect([a.getStore(), b.getStore()]).toEqual([199, undefined]);
  // Verified against Node v26: the delete happened on an older frame via a
  // snapshot; re-entering b from the current frame keeps a.
  a.enterWith(1);
  const older = new AsyncResource("older");
  b.enterWith(2);
  older.runInAsyncScope(() => a.disable());
  b.enterWith(3);
  expect([a.getStore(), b.getStore()]).toEqual([1, 3]);
  a.disable();
  b.disable();
});

test("AsyncResource", () => {
  const resource = new AsyncResource("prisma-client-request");
  var called = false;
  resource.runInAsyncScope(
    () => {
      called = true;
    },
    null,
    "foo",
    "bar",
  );
  expect(called).toBe(true);
});

describe("async context passes through", () => {
  test("syncronously", () => {
    const s = new AsyncLocalStorage();
    s.run("value", () => {
      expect(s.getStore()).toBe("value");
    });
    expect(s.getStore()).toBe(undefined);
    s.run("value", () => {
      s.run("second", () => {
        expect(s.getStore()).toBe("second");
      });
      expect(s.getStore()).toBe("value");
    });
    expect(s.getStore()).toBe(undefined);
  });
  test("promise.then", async () => {
    const s = new AsyncLocalStorage<string>();
    let resolve!: () => void;
    const promise = new Promise<void>(r => (resolve = r));
    let v!: string;
    s.run("value", () => {
      promise.then(() => {
        v = s.getStore()!;
      });
    });
    resolve();
    await promise;
    expect(v).toBe("value");
    expect(s.getStore()).toBe(undefined);
  });
  test("nested promises", async () => {
    const s = new AsyncLocalStorage<string>();
    let resolve!: () => void;
    let resolve2!: () => void;
    const promise = new Promise<void>(r => (resolve = r));
    const promise2 = new Promise<void>(r => (resolve2 = r));
    let v!: string;
    const resolved = Promise.resolve(5);
    // console.log(1);
    s.run("value", () => {
      // console.log(2);
      promise.then(() => {
        // console.log(3);
        new Promise<void>(resolve => {
          // console.log(4);
          setTimeout(() => {
            // console.log(5);
            resolve();
          }, 1);
        }).then(() => {
          // console.log(6);
          resolved.then(() => {
            // console.log(7);
            v = s.getStore()!;
            resolve2();
          });
        });
      });
    });
    resolve();
    await promise2;
    expect(v).toBe("value");
    expect(s.getStore()).toBe(undefined);
  });
  test("await 1", async () => {
    const s = new AsyncLocalStorage<string>();
    await s.run("value", async () => {
      expect(s.getStore()).toBe("value");
      await 1;
      expect(s.getStore()).toBe("value");
    });
    expect(s.getStore()).toBe(undefined);
  });
  test("await an actual promise", async () => {
    const s = new AsyncLocalStorage<string>();
    await s.run("value", async () => {
      expect(s.getStore()).toBe("value");
      await Promise.resolve(1);
      expect(s.getStore()).toBe("value");
      await Bun.sleep(2);
      expect(s.getStore()).toBe("value");
    });
    expect(s.getStore()).toBe(undefined);
  });
  test("setTimeout", async () => {
    let resolve: (x: string) => void;
    const promise = new Promise<string>(r => (resolve = r));
    const s = new AsyncLocalStorage<string>();
    s.run("value", () => {
      expect(s.getStore()).toBe("value");
      setTimeout(() => {
        resolve(s.getStore()!);
      }, 2);
    });
    expect(s.getStore()).toBe(undefined);
    expect(await promise).toBe("value");
  });
  test("setInterval", async () => {
    let resolve: (x: string[]) => void;
    const promise = new Promise<string[]>(r => (resolve = r));
    const s = new AsyncLocalStorage<string>();
    await s.run("value", () => {
      expect(s.getStore()).toBe("value");
      const array: string[] = [];
      const interval = setInterval(() => {
        array.push(s.getStore()!);
        if (array.length === 3) {
          clearInterval(interval);
          resolve(array);
        }
      }, 5);
    });
    expect(s.getStore()).toBe(undefined);
    expect(await promise).toEqual(["value", "value", "value"]);
  });
  test("setImmediate", async () => {
    let resolve: (x: string) => void;
    const promise = new Promise<string>(r => (resolve = r));
    const s = new AsyncLocalStorage<string>();
    await s.run("value", () => {
      expect(s.getStore()).toBe("value");
      setImmediate(() => {
        resolve(s.getStore()!);
      });
    });
    expect(s.getStore()).toBe(undefined);
    expect(await promise).toBe("value");
  });
  test("process.nextTick", async () => {
    let resolve: (x: string) => void;
    const promise = new Promise<string>(r => (resolve = r));
    const s = new AsyncLocalStorage<string>();
    await s.run("value", () => {
      expect(s.getStore()).toBe("value");
      process.nextTick(() => {
        resolve(s.getStore()!);
      });
    });
    expect(s.getStore()).toBe(undefined);
    expect(await promise).toBe("value");
  });
  test("queueMicrotask", async () => {
    let resolve: (x: string) => void;
    const promise = new Promise<string>(r => (resolve = r));
    const s = new AsyncLocalStorage<string>();
    await s.run("value", () => {
      expect(s.getStore()).toBe("value");
      queueMicrotask(() => {
        resolve(s.getStore()!);
      });
    });
    expect(s.getStore()).toBe(undefined);
    expect(await promise).toBe("value");
  });
  test("promise catch", async () => {
    const s = new AsyncLocalStorage<string>();
    let reject!: () => void;
    let promise = new Promise<void>((_, r) => (reject = r));
    let v!: string;
    s.run("value", () => {
      promise = promise.catch(() => {
        v = s.getStore()!;
      });
    });
    reject();
    await promise;
    expect(v).toBe("value");
    expect(s.getStore()).toBe(undefined);
  });
  test("promise finally", async () => {
    const s = new AsyncLocalStorage<string>();
    let resolve!: () => void;
    let promise = new Promise<void>(r => (resolve = r));
    let v!: string;
    s.run("value", () => {
      promise = promise.finally(() => {
        v = s.getStore()!;
      });
    });
    resolve();
    await promise;
    expect(v).toBe("value");
    expect(s.getStore()).toBe(undefined);
  });
  test("fetch", async () => {
    using server = Bun.serve({
      port: 0,
      fetch() {
        return new Response("OK");
      },
    });
    const s = new AsyncLocalStorage<string>();
    await s.run("value", async () => {
      expect(s.getStore()).toBe("value");
      const response = await fetch(server.url) //
        .then(r => {
          expect(s.getStore()).toBe("value");
          return true;
        });
      expect(s.getStore()).toBe("value");
      expect(response).toBe(true);
    });
    expect(s.getStore()).toBe(undefined);
  });
  test("Bun.spawn() onExit", async () => {
    const s = new AsyncLocalStorage<string>();
    let value: string | undefined;
    let resolve!: () => void;
    const promise = new Promise<void>(r => (resolve = r));
    await s.run("value", () => {
      expect(s.getStore()).toBe("value");

      const x = Bun.spawn({
        cmd: [bunExe(), "help"],
        env: bunEnv,
        onExit(subprocess, exitCode, signalCode, error) {
          value = s.getStore()!;
          resolve();
        },
      });

      expect(s.getStore()).toBe("value");
    });
    expect(s.getStore()).toBe(undefined);
    await promise;
    expect(value).toBe("value");
  });
  test("Bun.serve", async () => {
    const s = new AsyncLocalStorage<string>();
    await s.run("value", async () => {
      expect(s.getStore()).toBe("value");

      using server = Bun.serve({
        port: 0,
        fetch(request, server) {
          return new Response(s.getStore()!);
        },
      });

      const response = await fetch("http://" + server.hostname + ":" + server.port);
      expect(await response.text()).toBe("value");

      expect(s.getStore()).toBe("value");
    });
    expect(s.getStore()).toBe(undefined);
  });
  test("readable stream .start", async () => {
    const s = new AsyncLocalStorage<string>();
    let stream!: ReadableStream;
    s.run("value", async () => {
      stream = new ReadableStream({
        start(controller) {
          controller.enqueue(s.getStore()!);
          controller.close();
        },
      });
    });
    const reader = stream.getReader();
    const result = await reader.read();
    expect(result.value).toBe("value");
    const result2 = await reader.read();
    expect(result2.done).toBe(true);
    expect(s.getStore()).toBe(undefined);
  });
  test("readable stream .pull", async () => {
    const s = new AsyncLocalStorage<string>();
    let stream!: ReadableStream;
    s.run("value", async () => {
      stream = new ReadableStream(
        {
          start(controller) {
            controller.enqueue(new Uint8Array(500));
          },
          pull(controller) {
            controller.enqueue(s.getStore()!);
            controller.close();
          },
        },
        {
          highWaterMark: 1,
          size() {
            return 500;
          },
        },
      );
    });
    const reader = stream.getReader();
    const result = await reader.read();
    const result2 = await reader.read();
    expect(result2.value).toBe("value");
    const result3 = await reader.read();
    expect(result3.done).toBe(true);
    expect(s.getStore()).toBe(undefined);
  });
  test("readable stream .pull 2", async () => {
    const s = new AsyncLocalStorage<string>();
    let stream!: ReadableStream;
    let n = 0;
    s.run("value", async () => {
      stream = new ReadableStream(
        {
          start(controller) {
            controller.enqueue(new Uint8Array(500));
          },
          async pull(controller) {
            controller.enqueue(s.getStore()!);
            n++;
            if (n < 5) {
              await new Promise(r => setTimeout(r, 1));
            } else {
              controller.close();
            }
          },
        },
        {
          highWaterMark: 1,
          size() {
            return 500;
          },
        },
      );
    });
    expect(s.getStore()).toBe(undefined);
    const reader = stream.getReader();
    const result = await reader.read();
    const result2 = await reader.read();
    expect(result2.value).toBe("value");
    const result3 = await reader.read();
    expect(result3.value).toBe("value");
    const result4 = await reader.read();
    expect(result4.value).toBe("value");
    const result5 = await reader.read();
    expect(result5.value).toBe("value");
    const result6 = await reader.read();
    expect(result6.value).toBe("value");
    const result7 = await reader.read();
    expect(result7.done).toBe(true);
    expect(s.getStore()).toBe(undefined);
  });
  test("readable stream .cancel", async () => {
    const s = new AsyncLocalStorage<string>();
    let stream!: ReadableStream;
    let value: string | undefined;
    let resolve!: () => void;
    let promise = new Promise<void>(r => (resolve = r));
    s.run("value", async () => {
      stream = new ReadableStream({
        start(controller) {},
        cancel(reason) {
          value = s.getStore();
          resolve();
        },
      });
    });
    expect(s.getStore()).toBe(undefined);
    const reader = stream.getReader();
    reader.cancel();
    await promise;
    expect(value).toBe("value");
  });
  test("readable stream direct .pull", async () => {
    const s = new AsyncLocalStorage<string>();
    let stream!: ReadableStream;
    let value: string | undefined;
    let value2: string | undefined;
    let resolve!: () => void;
    let promise = new Promise<void>(r => (resolve = r));
    s.run("value", async () => {
      stream = new ReadableStream({
        type: "direct",
        pull(controller) {
          value = s.getStore();
          controller.write("hello");
          controller.close();
          resolve();
        },
        cancel(reason) {},
      });
    });
    expect(s.getStore()).toBe(undefined);
    const reader = stream.getReader();
    await reader.read();
    await promise;
    expect(value).toBe("value");
  });
  test("readable stream direct .cancel", async () => {
    const s = new AsyncLocalStorage<string>();
    let stream!: ReadableStream;
    let value: string | undefined;
    let value2: string | undefined;
    let resolve!: () => void;
    let promise = new Promise<void>(r => (resolve = r));
    s.run("value", async () => {
      stream = new ReadableStream({
        type: "direct",
        pull(controller) {
          value = s.getStore();
          controller.write("hello");
        },
        cancel(reason) {
          value2 = s.getStore();
          resolve();
        },
      });
    });
    expect(s.getStore()).toBe(undefined);
    const reader = stream.getReader();
    await reader.read();
    await reader.cancel();
    await promise;
    expect(value).toBe("value");
    expect(value2).toBe("value");
  });
  test("Websocket Server", async () => {
    const s = new AsyncLocalStorage<string>();
    let values_server: string[] = [];
    const { promise, resolve } = Promise.withResolvers();
    await s.run("value", async () => {
      expect(s.getStore()).toBe("value");

      using server = Bun.serve({
        port: 0,
        fetch(request, server) {
          if (server.upgrade(request)) return null as any;
          return new Response(s.getStore()!);
        },
        websocket: {
          open(ws) {
            values_server.push("open:" + s.getStore());
          },
          message(ws, message) {
            values_server.push("message:" + s.getStore());
            ws.close();
          },
          close(ws, code, message) {
            values_server.push("close:" + s.getStore());
          },
        },
      });

      const ws = new WebSocket("ws://" + server.hostname + ":" + server.port);
      ws.addEventListener("open", () => {
        ws.send("hello");
      });
      ws.addEventListener("close", () => {
        resolve();
      });
      await promise;
    });
    expect(s.getStore()).toBe(undefined);
    expect(values_server).toEqual(["open:value", "message:value", "close:value"]);
  });
  test.todo("WebSocket client", async () => {
    const s = new AsyncLocalStorage<string>();
    let values_client: string[] = [];
    const { promise, resolve } = Promise.withResolvers();
    await s.run("value", async () => {
      expect(s.getStore()).toBe("value");

      using server = Bun.serve({
        port: 0,
        fetch(request, server) {
          if (server.upgrade(request)) return null as any;
          return new Response(s.getStore()!);
        },
        websocket: {
          open(ws) {},
          message(ws, message) {
            ws.close();
          },
          close(ws, code, message) {},
        },
      });

      const ws = new WebSocket("ws://" + server.hostname + ":" + server.port);
      ws.addEventListener("open", () => {
        ws.send("hello");
        values_client.push("open:" + s.getStore());
      });
      ws.addEventListener("close", () => {
        resolve();
        values_client.push("close:" + s.getStore());
      });
    });
    expect(s.getStore()).toBe(undefined);
    await promise;
    expect(values_client).toEqual(["open:value", "close:value"]);
  });
  test("node:fs callback", async () => {
    const fs = require("fs");
    const s = new AsyncLocalStorage<string>();
    let resolve: (x: string) => void;
    const promise = new Promise<string>(r => (resolve = r));
    await s.run("value", async () => {
      expect(s.getStore()).toBe("value");
      fs.readFile(import.meta.path, () => {
        resolve(s.getStore()!);
      });
      expect(s.getStore()).toBe("value");
    });
    expect(s.getStore()).toBe(undefined);
    expect(await promise).toBe("value");
  });
  test("node:fs/promises", async () => {
    const fs = require("fs").promises;
    const s = new AsyncLocalStorage<string>();
    let v!: string;
    await s.run("value", async () => {
      expect(s.getStore()).toBe("value");
      await fs.readFile(import.meta.path).then(() => {
        v = s.getStore()!;
      });
      expect(s.getStore()).toBe("value");
    });
    expect(s.getStore()).toBe(undefined);
    expect(v).toBe("value");
  });
  test("http2 client stream: native events see request-time context; user emit sees caller context", async () => {
    const s = new AsyncLocalStorage<string>();
    const server = http2.createServer();
    server.on("stream", stream => {
      (stream as http2.ServerHttp2Stream).respond({ ":status": 200 });
      stream.end("ok");
    });
    await new Promise<void>(r => server.listen(0, r));
    const port = (server.address() as import("net").AddressInfo).port;
    const client = http2.connect(`http://127.0.0.1:${port}`);
    try {
      const req = s.run("REQUEST", () => client.request({ ":path": "/" }));

      // Native-driven events observe the context captured at request() time.
      const responseStore = new Promise(r => req.on("response", () => r(s.getStore())));
      const dataStore = new Promise(r => req.on("data", () => r(s.getStore())));
      const endStore = new Promise(r => req.on("end", () => r(s.getStore())));
      const closeStore = new Promise(r => req.on("close", () => r(s.getStore())));
      req.end();
      expect(await responseStore).toBe("REQUEST");
      expect(await dataStore).toBe("REQUEST");
      expect(await endStore).toBe("REQUEST");
      expect(await closeStore).toBe("REQUEST");

      // User-initiated emit() observes the CALLER's context (Node semantics —
      // only native→JS callbacks re-enter the resource scope; Bun swaps the
      // frame at the #Handlers seam, not by overriding emit()).
      let customStore;
      req.on("custom", () => {
        customStore = s.getStore();
      });
      s.run("USER", () => req.emit("custom"));
      expect(customStore).toBe("USER");

      // Session-level 'close' must observe the SESSION's construction-time
      // context (undefined here), not the last stream's — Node fires it in
      // the Http2Session AsyncWrap scope, not any Http2Stream's. The
      // withStreamFrame-wrapped streamEnd calls self.destroy() while the
      // stream's frame is installed, so destroy() must run its own emits in
      // the session frame.
      const sessionCloseStore = new Promise(r => client.on("close", () => r(s.getStore())));
      client.close();
      expect(await sessionCloseStore).toBeUndefined();
    } finally {
      if (!client.destroyed) client.destroy();
      await new Promise(r => server.close(r));
    }
  });
  // An error in the window between onSocket() and onSocketNT() must still see
  // the request's context: the socket listeners are frame-wrapped, and an
  // unset frame would clear it. Verified against Node v26.3.0.
  test("http: a socket error before onSocketNT keeps the request's context", async () => {
    const http = require("http");
    const net = require("net");
    const s = new AsyncLocalStorage<string>();
    const { promise, resolve, reject } = Promise.withResolvers<string>();

    const agent = new http.Agent();
    let injected: import("net").Socket | undefined;
    agent.createConnection = function () {
      const sock = new net.Socket();
      injected = sock;
      let armed = false;
      const on = sock.on.bind(sock);
      sock.on = function (ev, fn) {
        const r = on(ev, fn);
        // Arm once, during onSocket()'s own socket.on("error") registration, so
        // it fires before onSocket()'s process.nextTick(onSocketNT, ...).
        if (ev === "error" && !armed) {
          armed = true;
          process.nextTick(() => sock.emit("error", new Error("boom")));
        }
        return r;
      };
      return sock;
    };

    try {
      s.run("X", () => {
        const req = http.request({ host: "127.0.0.1", port: 1, agent });
        // Assert on the injected error specifically: a connect-refusal error
        // reaching here instead means the pre-onSocketNT window was missed and
        // the test would otherwise pass without exercising the fix.
        req.on("error", err => resolve(`${(err as Error).message}|${s.getStore()}`));
        req.on("response", () => reject(new Error("unexpected response")));
        req.end();
      });

      expect(await promise).toBe("boom|X");
    } finally {
      injected?.destroy();
      agent.destroy();
    }
  });

  test("http agent reuse: req 'error'/'close' see the reused request's context", async () => {
    const http = require("http");
    const net = require("net");
    const s = new AsyncLocalStorage<string>();
    let dataHits = 0;
    // Keep-alive reuses ONE connection: first request served, second RST'd.
    const server = net.createServer(sock => {
      sock.on("data", () => {
        dataHits++;
        if (dataHits === 1) sock.write("HTTP/1.1 200 OK\r\nConnection: keep-alive\r\nContent-Length: 2\r\n\r\nok");
        else sock.resetAndDestroy();
      });
    });
    await new Promise<void>(r => server.listen(0, r));
    const port = (server.address() as import("net").AddressInfo).port;
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    try {
      const { errorStore, closeStore } = await new Promise<{ errorStore: unknown; closeStore: unknown }>(
        (resolve, reject) => {
          s.run("first", () => {
            const r1 = http.request({ host: "127.0.0.1", port, agent }, res => {
              res.resume();
              res.on("end", () => {
                // setImmediate() lets the agent register the freed socket.
                setImmediate(() => {
                  s.run("second", () => {
                    const r2 = http.request({ host: "127.0.0.1", port, agent });
                    let errorStore: unknown, closeStore: unknown;
                    r2.on("error", () => {
                      errorStore = s.getStore();
                    });
                    r2.on("close", () => {
                      closeStore = s.getStore();
                      resolve({ errorStore, closeStore });
                    });
                    r2.end();
                  });
                });
              });
            });
            r1.on("error", reject);
            r1.end();
          });
        },
      );
      expect(errorStore).toBe("second");
      expect(closeStore).toBe("second");
    } finally {
      agent.destroy();
      await new Promise(r => server.close(r));
    }
  });
  test("http.request clears its captured async-context frame on 'close'", async () => {
    const http = require("http");
    const server = http.createServer((_req, res) => res.end("ok"));
    await new Promise<void>(r => server.listen(0, r));
    const port = (server.address() as import("net").AddressInfo).port;
    const agent = new http.Agent({ keepAlive: true });
    const s = new AsyncLocalStorage<object>();
    let req: any;
    try {
      await s.run(
        { marker: true },
        () =>
          new Promise<void>((resolve, reject) => {
            req = http.request({ host: "127.0.0.1", port, agent }, res => {
              res.resume();
            });
            req.on("error", reject);
            req.on("close", resolve);
            req.end();
          }),
      );
      // req is retained past 'close'; closeRequest() must have cleared the
      // frame slot so the store is not pinned by the retained request. This
      // is Bun's counterpart to Node's parser.initialize resource leak (Bun's
      // parser binding ignores the resource argument, so the vendored
      // test-async-local-storage-http-parser-leak.js is a compat-only no-op
      // — this is the coverage that fails if the closeRequest cleanup drops).
      const kClientAsyncContext = Object.getOwnPropertySymbols(req).find(
        sym => sym.description === "kClientAsyncContext",
      );
      expect(kClientAsyncContext).toBeDefined();
      expect(req[kClientAsyncContext!]).toBeUndefined();
    } finally {
      agent.destroy();
      await new Promise(r => server.close(r));
    }
  });
  // http2 counterpart of the http1 cleanup above: a stream/session retained
  // past its terminal event must not pin the store.
  test("http2 clears its captured async-context frame on stream and session close", async () => {
    const server = http2.createServer((_req, res) => res.end("ok"));
    await new Promise<void>(r => server.listen(0, r));
    const port = (server.address() as import("net").AddressInfo).port;
    const s = new AsyncLocalStorage<object>();
    let stream: any, client: any;
    let closed!: Promise<void>;
    try {
      await s.run(
        { marker: true },
        () =>
          new Promise<void>((resolve, reject) => {
            client = http2.connect(`http://127.0.0.1:${port}`);
            client.on("error", reject);
            // Registered before the await: the session can close on its own and
            // this must not miss the event.
            closed = new Promise<void>(r => client.on("close", () => r()));
            stream = client.request({ ":path": "/" });
            stream.on("error", reject);
            stream.resume();
            stream.on("close", () => resolve());
            stream.end();
          }),
      );
      const frameSym = Object.getOwnPropertySymbols(stream).find(
        sym => sym.description === "::bunhttp2asynccontextframe::",
      );
      expect(frameSym).toBeDefined();
      expect(stream[frameSym!]).toBeUndefined();

      client.close();
      await closed;
      expect(client[frameSym!]).toBeUndefined();
    } finally {
      if (client && !client.destroyed) client.destroy();
      await new Promise(r => server.close(r));
    }
  });

  // The session frame is read-and-cleared before the emit, so a throwing
  // 'close' listener cannot leave a retained session pinning the store.
  // Subprocess: the listener throws, which the test runner would otherwise
  // claim as its own failure.
  test("http2 clears the session frame even if a 'close' listener throws", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const { AsyncLocalStorage } = require("async_hooks");
         const http2 = require("http2");
         const als = new AsyncLocalStorage();
         const server = http2.createServer((_q, r) => r.end("ok"));
         server.listen(0, () => {
           let client;
           als.run({ marker: true }, () => {
             client = http2.connect("http://127.0.0.1:" + server.address().port);
             const s = client.request({ ":path": "/" });
             s.resume();
             s.on("close", () => client.close());
             s.end();
           });
           client.on("close", () => { throw new Error("listener boom"); });
           client.on("error", () => {});
           // The throw IS the condition: it can only come from the 'close'
           // emit, which runs strictly after the read-and-clear.
           process.on("uncaughtException", err => {
             if (err.message !== "listener boom") throw err;
             const sym = Object.getOwnPropertySymbols(client)
               .find(x => x.description === "::bunhttp2asynccontextframe::");
             console.log(sym === undefined ? "SYMBOL-MISSING" : client[sym] === undefined ? "CLEARED" : "PINNED");
             server.close();
           });
         });`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), exitCode }).toEqual({ stdout: "CLEARED", exitCode: 0 });
    expect(stderr).not.toContain("AssertionError");
  });

  // destroy(err) with no 'error' listener throws out of the emit, which must
  // not skip the frame clear (the 'close' tick after it never runs).
  test("http2 clears the session frame when destroy(err) throws past the emit", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const { AsyncLocalStorage } = require("async_hooks");
         const http2 = require("http2");
         const als = new AsyncLocalStorage();
         const server = http2.createServer((_q, r) => r.end("ok"));
         server.listen(0, () => {
           let client;
           als.run({ marker: true }, () => {
             client = http2.connect("http://127.0.0.1:" + server.address().port);
           });
           client.on("connect", () => {
             try { client.destroy(new Error("boom")); } catch {}
             const sym = Object.getOwnPropertySymbols(client)
               .find(x => x.description === "::bunhttp2asynccontextframe::");
             console.log(sym === undefined ? "SYMBOL-MISSING" : client[sym] === undefined ? "CLEARED" : "PINNED");
             // Drain rather than process.exit(), like the siblings.
             server.close();
           });
         });`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), exitCode }).toEqual({ stdout: "CLEARED", exitCode: 0 });
    expect(stderr).not.toContain("AssertionError");
  });

  // _destroy emits 'aborted' (and can reach user code via end()/push(null))
  // before it finishes; the clear must not sit downstream of that. The throw is
  // swallowed into the stream's 'error', so this leak is otherwise silent.
  test("http2 clears the stream frame even if an 'aborted' listener throws", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const { AsyncLocalStorage } = require("async_hooks");
         const http2 = require("http2");
         const als = new AsyncLocalStorage();
         const server = http2.createServer((_q, r) => { r.write("a"); });
         server.listen(0, () => {
           const client = http2.connect("http://127.0.0.1:" + server.address().port);
           let st;
           // endStream:false keeps the writable side open: like Node, destroy()
           // only emits 'aborted' for a stream whose writable side has not ended
           // (a plain GET ends it up front, so 'aborted' would never fire).
           als.run({ marker: true }, () => {
             st = client.request({ ":path": "/" }, { endStream: false });
             st.resume();
           });
           st.on("aborted", () => { throw new Error("aborted boom"); });
           st.on("response", () => st.destroy());
           // The throw is swallowed into the stream's 'error' — that event IS
           // the condition, and it fires after _destroy has unwound. ('close'
           // never arrives: the throw aborts the destroy.)
           st.on("error", err => {
             if (err.message !== "aborted boom") throw err;
             const sym = Object.getOwnPropertySymbols(st)
               .find(x => x.description === "::bunhttp2asynccontextframe::");
             console.log(sym === undefined ? "SYMBOL-MISSING" : st[sym] === undefined ? "CLEARED" : "PINNED");
             // Tear the session down and let the loop drain: exiting with the
             // session still open leaks it, which aborts under ASAN.
             client.destroy();
             server.close();
           });
         });`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), exitCode }).toEqual({ stdout: "CLEARED", exitCode: 0 });
    expect(stderr).not.toContain("AssertionError");
  });

  // The upgrade/connect branch emits before closeRequest(), which carries the
  // clear; a throwing handler must not leave the request pinning the store.
  test("http clears the request frame even if an 'upgrade' handler throws", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const { AsyncLocalStorage } = require("async_hooks");
         const http = require("http");
         const net = require("net");
         const als = new AsyncLocalStorage();
         const server = net.createServer(sock => {
           sock.once("data", () => sock.write("HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: x\\r\\nConnection: Upgrade\\r\\n\\r\\n"));
         });
         server.listen(0, "127.0.0.1", () => {
           let req;
           als.run({ marker: true }, () => {
             req = http.request({ host: "127.0.0.1", port: server.address().port, headers: { Connection: "Upgrade", Upgrade: "x" } });
             req.end();
           });
           req.on("error", () => {});
           let upgraded;
           req.on("upgrade", (_res, socket) => { upgraded = socket; throw new Error("upgrade boom"); });
           process.on("uncaughtException", err => {
             if (err.message !== "upgrade boom") throw err;
             const sym = Object.getOwnPropertySymbols(req)
               .find(x => x.description === "kClientAsyncContext");
             console.log(sym === undefined ? "SYMBOL-MISSING" : req[sym] === undefined ? "CLEARED" : "PINNED");
             // Close the upgraded socket too: exiting with it open leaks it,
             // which aborts under ASAN.
             upgraded?.destroy();
             server.close();
           });
         });`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), exitCode }).toEqual({ stdout: "CLEARED", exitCode: 0 });
    expect(stderr).not.toContain("AssertionError");
  });

  // run()'s same-value short-circuit must not spread its rest args, or a
  // tampered Array.prototype[Symbol.iterator] breaks it. The main path is
  // already covered by test-repl-array-prototype-tempering.js.
  test("run() short-circuit survives a deleted Array.prototype[Symbol.iterator]", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const { AsyncLocalStorage } = require("async_hooks");
          require("node:util");
          const als = new AsyncLocalStorage();
          als.enterWith("v");
          delete Array.prototype[Symbol.iterator];
          console.log(als.run("v", (a, b) => a + "/" + b, "x", "y"));
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).not.toContain("Spread syntax");
    expect(stderr).not.toContain("is not iterable");
    expect(stdout.trim()).toBe("x/y");
    expect(exitCode).toBe(0);
  });

  test("Bun.build plugin", async () => {
    const s = new AsyncLocalStorage<string>();
    let a = undefined as string | undefined;
    await s.run("value", async () => {
      return Bun.build({
        entrypoints: [import.meta.path],
        target: "bun",
        plugins: [
          {
            name: "test",
            setup(build) {
              a = s.getStore();
            },
          },
        ],
      });
    });
    expect(a).toBe("value");
  });
});

describe("async generators", () => {
  // WebKit c8b6308aaa69 introduced a cooperative async-generator driver
  // (InternalMicrotask::AsyncGeneratorDriverResume) as the fast path for
  // `for await` over a pristine async generator. It must capture and
  // restore Bun's async context like every other resume-body microtask.
  test("for await over an async generator preserves the store", async () => {
    const als = new AsyncLocalStorage();
    async function* gen() {
      yield 1;
      yield 2;
      yield 3;
    }
    const seen: unknown[] = [];
    await als.run("STORE_A", async () => {
      for await (const x of gen()) {
        seen.push([x, als.getStore()]);
      }
      seen.push(["done", als.getStore()]);
    });
    expect(seen).toEqual([
      [1, "STORE_A"],
      [2, "STORE_A"],
      [3, "STORE_A"],
      ["done", "STORE_A"],
    ]);
  });

  test("for await body sees its own store, not an interleaved one", async () => {
    const als = new AsyncLocalStorage();
    async function* gen() {
      yield 1;
      yield 2;
    }
    const seen: unknown[][] = [];
    await Promise.all([
      als.run("A", async () => {
        for await (const x of gen()) seen.push(["A-loop", x, als.getStore()]);
      }),
      als.run("B", async () => {
        for await (const x of gen()) seen.push(["B-loop", x, als.getStore()]);
      }),
    ]);
    for (const [tag, , store] of seen) {
      expect(store).toBe(tag === "A-loop" ? "A" : "B");
    }
    expect(seen.length).toBe(4);
  });

  test("thrown from async generator preserves the store in the catch", async () => {
    const als = new AsyncLocalStorage();
    async function* gen() {
      yield 1;
      throw new Error("boom");
    }
    let caughtStore: unknown;
    await als.run("STORE_X", async () => {
      try {
        for await (const _ of gen()) {
          expect(als.getStore()).toBe("STORE_X");
        }
      } catch (e) {
        expect((e as Error).message).toBe("boom");
        caughtStore = als.getStore();
      }
    });
    expect(caughtStore).toBe("STORE_X");
  });
});

// A frame installed with enterWith() inside an event-loop callback belongs to
// that callback: it must not be inherited by unrelated callbacks that run later
// (they run under whatever they captured when scheduled, like Node's
// CallbackScope), and anything it references must become collectable.
describe("enterWith() does not leak past the callback that called it", () => {
  async function run(src: string) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", src],
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    return { stdout: stdout.trim().split("\n"), exitCode };
  }
  const prelude = `const { AsyncLocalStorage } = require("node:async_hooks"); const als = new AsyncLocalStorage(); const seen = []; process.on("exit", () => { seen.push("exit:" + als.getStore()); console.log(seen.join("\\n")); });`;

  test.concurrent("timers, immediates, I/O callbacks", async () => {
    const { stdout, exitCode } = await run(
      prelude +
        `
        const fs = require("node:fs");
        setTimeout(() => { als.enterWith("timer1"); seen.push("timer1:" + als.getStore()); }, 1);
        setTimeout(() => { seen.push("timer2:" + als.getStore()); }, 20);
        setImmediate(() => { als.enterWith("immediate1"); });
        setImmediate(() => { seen.push("immediate2:" + als.getStore()); });
        setImmediate(() => { queueMicrotask(() => als.enterWith("immediate3-microtask")); process.nextTick(() => als.enterWith("immediate3-tick")); });
        setImmediate(() => { seen.push("immediate4:" + als.getStore()); });
        setTimeout(() => { Promise.resolve().then(() => { als.enterWith("timer5-reaction"); }); }, 5);
        setTimeout(() => { seen.push("timer6:" + als.getStore()); }, 5);
        fs.readFile(__filename, () => {
          als.enterWith("readFile");
          setTimeout(() => { seen.push("timer-in-readFile:" + als.getStore()); }, 1);
          fs.readFile(__filename, () => { seen.push("readFile2:" + als.getStore()); });
        });
        setTimeout(() => { seen.push("timer3:" + als.getStore()); }, 60);
      `,
    );
    expect(stdout.toSorted()).toEqual([
      "exit:undefined",
      "immediate2:undefined",
      "immediate4:undefined",
      "readFile2:readFile",
      "timer-in-readFile:readFile",
      "timer1:timer1",
      "timer2:undefined",
      "timer3:undefined",
      "timer6:undefined",
    ]);
    expect(exitCode).toBe(0);
  });

  test.concurrent("immediates behind one that throws", async () => {
    const { stdout, exitCode } = await run(
      prelude +
        `
        process.on("uncaughtException", () => { seen.push("uncaughtException:" + als.getStore()); });
        setImmediate(() => { als.enterWith("immediate1"); throw new Error("thrown"); });
        setImmediate(() => { seen.push("immediate2:" + als.getStore()); als.enterWith("immediate2"); throw new Error("thrown"); });
        setImmediate(() => { seen.push("immediate3:" + als.getStore()); });
      `,
    );
    expect(stdout).toEqual([
      "uncaughtException:immediate1",
      "immediate2:undefined",
      "uncaughtException:immediate2",
      "immediate3:undefined",
      "exit:undefined",
    ]);
    expect(exitCode).toBe(0);
  });

  const callbacksBehindModuleBody = {
    setTimeout: `setTimeout(note, 1);`,
    setImmediate: `setImmediate(note);`,
    MessagePort: `const { port1, port2 } = new MessageChannel(); port1.onmessage = () => { port1.close(); note(); }; port2.postMessage(1);`,
    PerformanceObserver: `new PerformanceObserver(note).observe({ entryTypes: ["mark"] }); performance.mark("mark");`,
    gzip: `(await import("node:zlib")).gzip("text", note);`,
    unhandledRejection: `process.once("unhandledRejection", note); Promise.reject(new Error("rejected"));`,
    "Bun.serve": `const server = Bun.serve({ port: 0, fetch() { note(); return new Response("ok"); } }); fetch(server.url).then(() => server.stop());`,
  };
  const ends = { "ends": "", "awaits": "await new Promise(resolve => setTimeout(resolve, 20));" };
  for (const [callback, source] of Object.entries(callbacksBehindModuleBody)) {
    for (const [end, rest] of Object.entries(ends)) {
      test.concurrent(`a module's body that calls enterWith() and then ${end}: ${callback}`, async () => {
        using dir = tempDir("async-context-of-module-body", {
          "main.mjs": `
            import { AsyncLocalStorage } from "node:async_hooks";
            const als = new AsyncLocalStorage();
            const note = () => console.log(String(als.getStore()));
            ${source}
            als.enterWith("body");
            ${rest}
          `,
        });
        await using proc = Bun.spawn({
          cmd: [bunExe(), "main.mjs"],
          cwd: String(dir),
          env: bunEnv,
          stdout: "pipe",
          stderr: "inherit",
        });
        const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
        expect(stdout).toBe("undefined\n");
        expect(exitCode).toBe(0);
      });
    }
  }

  test.concurrent("promise reactions and microtasks run under the frame they captured", async () => {
    const { stdout, exitCode } = await run(
      prelude +
        `
        const early = Promise.resolve().then(() => { als.enterWith("reaction1"); seen.push("reaction1:" + als.getStore()); });
        Promise.resolve().then(() => { seen.push("reaction2:" + als.getStore()); });
        queueMicrotask(() => { seen.push("microtask:" + als.getStore()); });
        process.nextTick(() => { seen.push("nextTick:" + als.getStore()); });
        (async () => { await early; seen.push("after-await:" + als.getStore()); })();
        als.run("run", () => {
          Promise.resolve().then(() => { seen.push("reaction-in-run:" + als.getStore()); });
        });
        // top-level enterWith after everything above was scheduled: none of it inherits this
        als.enterWith("top");
        seen.push("sync:" + als.getStore());
        setTimeout(() => { seen.push("timer-after-top:" + als.getStore()); });
      `,
    );
    expect(stdout.toSorted()).toEqual([
      "after-await:undefined",
      "exit:undefined",
      "microtask:undefined",
      "nextTick:undefined",
      "reaction-in-run:run",
      "reaction1:reaction1",
      "reaction2:undefined",
      "sync:top",
      "timer-after-top:top",
    ]);
    expect(exitCode).toBe(0);
  });

  test.concurrent(
    "a server handler's enterWith() is not seen by the next request and its store is collectable",
    async () => {
      const { stdout, exitCode } = await run(
        prelude +
          `
        const registry = new FinalizationRegistry(id => { collected++; });
        let collected = 0;
        const server = Bun.serve({
          port: 0,
          fetch(req) {
            const inherited = als.getStore();
            const store = { id: new URL(req.url).pathname, payload: new Uint8Array(1024 * 1024) };
            registry.register(store, store.id);
            als.enterWith(store);
            return new Response(String(inherited && inherited.id));
          },
        });
        (async () => {
          for (let i = 0; i < 20; i++) {
            const res = await fetch(server.url + "req" + i);
            seen.push(await res.text());
          }
          server.stop(true);
          for (let i = 0; i < 20 && collected < 19; i++) { Bun.gc(true); await new Promise(r => setTimeout(r, 10)); }
          // every store but (at most) the last one must be gone
          const inherited = seen.filter(body => body !== "undefined");
          seen.length = 0;
          seen.push("inherited:" + inherited.length);
          seen.push("collected>=19:" + (collected >= 19));
        })();
      `,
      );
      expect(stdout).toEqual(["inherited:0", "collected>=19:true", "exit:undefined"]);
      expect(exitCode).toBe(0);
    },
  );

  test.concurrent("a job that the main module queued before it made the first storage", async () => {
    const { stdout, exitCode } = await run(`
      process.on("unhandledRejection", () => console.log(String(als.getStore())));
      Promise.reject(1).then(() => {});
      const als = new (require("node:async_hooks").AsyncLocalStorage)();
      als.enterWith("body");
    `);
    expect(stdout).toEqual(["undefined"]);
    expect(exitCode).toBe(0);
  });

  test.concurrent("a handler of node:http that makes the first storage behind an await", async () => {
    const { stdout, exitCode } = await run(`
      let als;
      const server = require("node:http").createServer(async (request, response) => {
        console.log(request.url + ":" + als?.getStore());
        await null;
        als ??= new (require("node:async_hooks").AsyncLocalStorage)();
        als.enterWith(request.url);
        response.end();
        if (request.url === "/second") server.close();
      });
      server.listen(0, "127.0.0.1", () => {
        // Both requests arrive in one read.
        require("node:net")
          .connect(server.address().port, "127.0.0.1")
          .resume()
          .write("GET /first HTTP/1.1\\r\\nHost: h\\r\\n\\r\\nGET /second HTTP/1.1\\r\\nHost: h\\r\\nConnection: close\\r\\n\\r\\n");
      });
    `);
    expect(stdout).toEqual(["/first:undefined", "/second:undefined"]);
    expect(exitCode).toBe(0);
  });
});

describe("a store that a file enters while it loads is in place for the main module if nothing else is still loading", () => {
  const files = {
    "setup.cjs": `
      const { AsyncLocalStorage } = require("node:async_hooks");
      globalThis.als = new AsyncLocalStorage();
      als.enterWith("setup");
    `,
    "setup.mjs": `
      import { AsyncLocalStorage } from "node:async_hooks";
      globalThis.als = new AsyncLocalStorage();
      als.enterWith("setup");
    `,
    "awaits.mjs": `await null;`,
    "imports-commonjs.mjs": `import "./setup.cjs"; console.log(als.getStore());`,
    "imports-await.mjs": `import "./setup.mjs"; import "./awaits.mjs"; console.log(als.getStore());`,
    "main.cjs": `console.log(als.getStore());`,
  };
  test.concurrent.each([
    ["an imported CommonJS file", ["imports-commonjs.mjs"]],
    ["a module in front of a top-level await", ["imports-await.mjs"]],
    ["a preloaded CommonJS file", ["--preload", "./setup.cjs", "main.cjs"]],
  ])("%s", async (_, args) => {
    using dir = tempDir("async-context-of-setup", files);
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...args],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout).toBe("setup\n");
    expect(exitCode).toBe(0);
  });
});

// As in Node.js, an event from the event loop runs in the context that its object was created in (C), whatever the
// contexts are that its listener was added in (L) and that the event was caused in (P).
describe("events run in the context that Node.js runs them in", () => {
  const cases: Record<string, { source: string; seen: string }> = {
    MessagePort: {
      source: `
        const { port1, port2 } = C(() => new MessageChannel());
        L(() => {
          port1.onmessage = () => { see("message")(); port1.close(); };
        });
        P(() => port2.postMessage(1));
      `,
      seen: "message=C",
    },
    "MessagePort of node:worker_threads": {
      source: `
        const { MessageChannel } = require("node:worker_threads");
        const { port1, port2 } = C(() => new MessageChannel());
        const onMessage = () => { see("message")(); P(() => port2.close()); };
        L(() => port1.on("message", onMessage).on("close", see("close")));
        P(() => port2.postMessage(1));
      `,
      seen: "message=C close=C",
    },
    "MessagePort made in no context": {
      source: `
        const { port1, port2 } = new MessageChannel();
        L(() => {
          port1.onmessage = ({ data }) => { see("message")(); if (data === 2) port1.close(); };
        });
        P(() => { port2.postMessage(1); port2.postMessage(2); });
      `,
      seen: "message=undefined message=undefined",
    },
    BroadcastChannel: {
      source: `
        const a = C(() => new BroadcastChannel("channel")), b = new BroadcastChannel("channel");
        L(() => {
          a.onmessage = () => { see("message")(); a.close(); b.close(); };
        });
        P(() => b.postMessage(1));
      `,
      seen: "message=C",
    },
    Worker: {
      source: `
        const { Worker } = require("node:worker_threads");
        const worker = C(() => new Worker("require('node:worker_threads').parentPort.once('message', function (it) { this.postMessage(it) })", { eval: true }));
        L(() => worker.on("online", see("online")).on("message", see("message")).on("exit", see("exit")));
        P(() => worker.postMessage(1));
      `,
      seen: "online=C message=C exit=C",
    },
    "Worker's error": {
      source: `
        const { Worker } = require("node:worker_threads");
        const worker = C(() => new Worker("throw new Error('thrown')", { eval: true }));
        L(() => worker.on("error", see("error")).on("exit", see("exit")));
      `,
      seen: "error=C exit=C",
    },
    "Worker's stdout": {
      source: `
        const { Worker } = require("node:worker_threads");
        const worker = C(() => new Worker("console.log(1)", { eval: true, stdout: true }));
        L(() => worker.stdout.once("data", see("data")));
      `,
      seen: "data=C",
    },
    "AbortSignal.timeout()": {
      source: `
        const signal = C(() => AbortSignal.timeout(5));
        const done = keepAlive();
        L(() => signal.addEventListener("abort", () => { see("abort")(); done(); }));
      `,
      seen: "abort=C",
    },
    "AbortSignal.any()": {
      source: `
        const signal = C(() => AbortSignal.timeout(5));
        const any = P(() => AbortSignal.any([signal]));
        const done = keepAlive();
        L(() => any.addEventListener("abort", () => { see("abort")(); done(); }));
      `,
      seen: "abort=C",
    },
    AbortController: {
      source: `
        const controller = C(() => new AbortController());
        L(() => controller.signal.addEventListener("abort", see("abort")));
        P(() => controller.abort());
      `,
      seen: "abort=P",
    },
    PerformanceObserver: {
      source: `
        const done = keepAlive();
        const observer = C(() => new PerformanceObserver(() => { see("entries")(); observer.disconnect(); done(); }));
        L(() => observer.observe({ entryTypes: ["mark"] }));
        P(() => performance.mark("a"));
        C(() => performance.mark("b"));
      `,
      seen: "entries=P",
    },
    unhandledRejection: {
      source: `
        L(() => process.on("unhandledRejection", reason => { see(reason)(); als.enterWith("entered"); }));
        Promise.reject("first");
        P(() => Promise.reject("second"));
        C(async () => { await 1; als.enterWith("later"); throw "third"; });
      `,
      seen: "first=undefined second=P third=later",
    },
  };
  if (!isWindows) {
    cases.signals = {
      source: `
        L(() => process.on("SIGUSR2", see("first")));
        const done = keepAlive();
        C(() => process.on("SIGUSR2", () => { see("second")(); done(); }));
        P(() => process.kill(process.pid, "SIGUSR2"));
      `,
      seen: "first=L second=L",
    };
    cases["a signal whose first listener is in a ShadowRealm"] = {
      source: `
        const realm = new ShadowRealm();
        L(() => realm.evaluate('void process.on("SIGUSR2", () => {})'));
        const done = keepAlive();
        process.on("SIGUSR2", () => { see("main")(); done(); });
        process.kill(process.pid, "SIGUSR2");
      `,
      seen: "main=undefined",
    };
  }
  for (const [name, { source, seen }] of Object.entries(cases)) {
    test.concurrent(name, async () => {
      const prelude = `
        const { AsyncLocalStorage } = require("node:async_hooks");
        const als = new AsyncLocalStorage();
        const seen = [];
        const see = name => () => { seen.push(name + "=" + als.getStore()); };
        const [C, L, P] = ["C", "L", "P"].map(name => callback => als.run(name, callback));
        const keepAlive = () => { const timer = setInterval(() => {}, 1000); return () => clearInterval(timer); };
        process.on("exit", () => console.log(seen.join(" ")));
      `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", prelude + source],
        env: bunEnv,
        stdout: "pipe",
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(stdout).toBe(seen + "\n");
      expect(exitCode).toBe(0);
    });
  }
});

test.skipIf(isWindows)("a signal keeps no store once its listeners are removed", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const { AsyncLocalStorage } = require("node:async_hooks");
        const als = new AsyncLocalStorage();
        const stores = ["SIGUSR2", "SIGHUP", "SIGWINCH", "SIGURG", "SIGIO", "SIGTTIN", "SIGTTOU", "SIGCONT"].map(name => {
          const store = {};
          als.run(store, () => process.on(name, () => {}));
          process.removeAllListeners(name);
          return new WeakRef(store);
        });
        const alive = () => stores.filter(it => it.deref()).length;
        (async () => {
          for (let i = 0; i < 20 && alive() > 2; i++) {
            Bun.gc(true);
            await new Promise(resolve => setTimeout(resolve, 10));
          }
          console.log(alive() <= 2);
        })();
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe("true\n");
  expect(exitCode).toBe(0);
});

describe.concurrent.each([
  "AbortSignal.timeout(ms)",
  "AbortSignal.any([new AbortController().signal, AbortSignal.timeout(ms)])",
  "AbortSignal.any([AbortSignal.timeout(1e7), AbortSignal.any([AbortSignal.timeout(ms)])])",
])("%s", signal => {
  async function run(source: string) {
    const prelude = `
      const als = new (require("node:async_hooks").AsyncLocalStorage)();
      const createSignal = ms => ${signal};
      const collect = async () => { await new Promise(setImmediate); Bun.gc(true); };
      using server = Bun.serve({ port: 0, fetch: () => new Response("body") });
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", prelude + source], env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  test("does not keep the store of a fetch() that is over", async () => {
    const result = await run(`
      const stores = await Promise.all(Array.from({ length: 20 }, () => als.run({}, async () => {
        const store = als.getStore();
        store.response = await fetch(server.url, { signal: createSignal(1e6) });
        await store.response.text();
        return new WeakRef(store);
      })));
      const alive = () => stores.filter(it => it.deref()).length;
      for (let i = 0; i < 10 && alive() > 2; i++) await collect();
      console.log(alive() <= 2 ? "collected" : alive());
    `);
    expect(result).toEqual({ stdout: "collected\n", stderr: "", exitCode: 0 });
  });

  test("after a collection, aborts an unread body and a pipe, and calls a new listener with the store", async () => {
    const result = await run(`
      const { jest } = require("bun:test");
      const { setImmediate } = globalThis;
      jest.useFakeTimers();
      globalThis.setImmediate = setImmediate;
      const signal = als.run("store", createSignal, 1e6);
      const response = await fetch(server.url, { signal: createSignal(1e6) });
      globalThis.responseBesidePipe = await (signal => {
        new ReadableStream().pipeTo(new WritableStream(), { signal }).catch(error => console.log(error.name));
        return fetch(server.url, { signal });
      })(createSignal(1e6));
      await collect();
      await collect();
      signal.onabort = () => console.log(als.getStore());
      jest.advanceTimersByTime(1e6);
      console.log(await response.text().catch(error => error.name));
    `);
    expect(result).toEqual({ stdout: "store\nTimeoutError\nTimeoutError\n", stderr: "", exitCode: 0 });
  });

  test("after a collection, calls a new listener of a Request's signal with the store", async () => {
    const result = await run(`
      const { jest } = require("bun:test");
      const { setImmediate } = globalThis;
      jest.useFakeTimers();
      globalThis.setImmediate = setImmediate;
      const createRequest = () => new Request(server.url, { signal: createSignal(1e6) });
      const requests = als.run("store", () => [createRequest(), createRequest().clone(), createRequest()]);
      globalThis.response = await fetch(requests[2]);
      await collect();
      await collect();
      for (const { signal } of requests) signal.onabort = () => console.log(als.getStore());
      jest.advanceTimersByTime(1e6);
    `);
    expect(result).toEqual({ stdout: "store\n".repeat(3), stderr: "", exitCode: 0 });
  });
});

// With a store active, awaiting and .then() must not allocate side objects to
// carry the frame (it rides in the reaction / microtask itself).
test("an active store adds no per-await / per-then helper allocations", () => {
  const als = new AsyncLocalStorage();
  const N = 5000;
  const count = () => {
    Bun.gc(true);
    return heapStats().objectTypeCounts.InternalFieldTuple ?? 0;
  };
  const keep: unknown[] = [];
  const never = new Promise(() => {});
  const delta = als.run({ store: 1 }, () => {
    const before = count();
    for (let i = 0; i < N; i++) {
      keep.push(
        (async () => {
          await never;
        })(),
      );
      keep.push(never.then(() => {}));
      keep.push(
        never.then(
          () => {},
          () => {},
        ),
      );
    }
    return count() - before;
  });
  expect(keep.length).toBe(N * 3);
  expect(delta).toBeLessThan(50);
});

// A callback captured inside exit() or a nested run() cannot see the outer
// store, so it must not keep it alive either.
test("exit() and nested run() release the shadowed outer store", async () => {
  const als = new AsyncLocalStorage();
  const other = new AsyncLocalStorage();
  const N = 20;
  const timers: ReturnType<typeof setTimeout>[] = [];
  const pending: Promise<unknown>[] = [];
  const never = new Promise(() => {});
  function arm() {
    timers.push(setTimeout(() => {}, 1_000_000).unref());
    pending.push(never.then(() => {}));
  }
  const modes = [
    (fn: () => void) => als.exit(fn),
    (fn: () => void) => als.run(undefined, fn),
    (fn: () => void) => als.run({ inner: true }, fn),
    (fn: () => void) => other.run(1, () => als.run({ inner: true }, () => other.run(2, fn))),
  ];
  const refs: WeakRef<object>[][] = modes.map(() => []);
  for (const [m, mode] of modes.entries()) {
    for (let i = 0; i < N; i++) {
      const outer = { payload: new Uint8Array(64 * 1024) };
      refs[m].push(new WeakRef(outer));
      als.run(outer, () => {
        mode(arm);
        expect(als.getStore()).toBe(outer);
      });
    }
  }
  expect(als.getStore()).toBeUndefined();
  const alive = () => refs.map(mode => mode.filter(r => r.deref() !== undefined).length);
  for (let i = 0; i < 20 && Math.max(...alive()) > N / 2; i++) {
    Bun.gc(true);
    await new Promise(r => setTimeout(r, 10));
  }
  expect(timers.length + pending.length).toBe(modes.length * N * 2);
  // without the fix every store of an affected mode is retained
  for (const n of alive()) expect(n).toBeLessThanOrEqual(N / 2);
  for (const t of timers) clearTimeout(t);
});

// node runs 'uncaughtException' handlers inside the async context the failing callback was STARTED in:
// not whatever was current where the exception is finally reported, and not a context the callback
// entered itself before it threw.
test("an uncaughtException handler reads the store the callback that threw was started in", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const { AsyncLocalStorage } = require("node:async_hooks");
        const fs = require("node:fs");
        const { EventEmitter } = require("node:events");
        const als = new AsyncLocalStorage();
        const seen = {};
        // How each callback is scheduled; every one is scheduled inside als.run("outer").
        const sources = {
          "process.nextTick": boom => process.nextTick(boom),
          setTimeout: boom => setTimeout(boom, 1),
          setImmediate: boom => setImmediate(boom),
          "fs.readFile callback": boom => fs.readFile(__filename, boom),
          "an EventEmitter listener, emitted from a timer": boom => { const e = new EventEmitter(); e.on("x", boom); setTimeout(() => e.emit("x"), 1); },
        };
        const names = [];
        for (const name of Object.keys(sources)) names.push(name + ": throws", name + ": throws inside its own run()");
        // A timer made with no store at all, whose callback enters one and throws there.
        names.push("setTimeout with no store: throws inside its own run()");
        process.on("uncaughtException", error => {
          seen[error.message] = String(als.getStore());
          if (Object.keys(seen).length === names.length) {
            console.log(JSON.stringify(seen));
            process.exit(0);
          }
        });
        for (const [name, schedule] of Object.entries(sources)) {
          als.run("outer", () => schedule(() => { throw new Error(name + ": throws"); }));
          als.run("outer", () => schedule(() => als.run("inner", () => { throw new Error(name + ": throws inside its own run()"); })));
        }
        setTimeout(() => als.run("inner", () => { throw new Error("setTimeout with no store: throws inside its own run()"); }), 1);
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const expected: Record<string, string> = {};
  for (const name of [
    "process.nextTick",
    "setTimeout",
    "setImmediate",
    "fs.readFile callback",
    "an EventEmitter listener, emitted from a timer",
  ]) {
    expected[name + ": throws"] = "outer";
    expected[name + ": throws inside its own run()"] = "outer";
  }
  expected["setTimeout with no store: throws inside its own run()"] = "undefined";
  expect({ stdout: stdout && JSON.parse(stdout), stderr, exitCode }).toEqual({
    stdout: expected,
    stderr: "",
    exitCode: 0,
  });
});

// What node does, with no Bun.ModuleGraph anywhere: a server socket's own events arrive in nobody's async
// context, and a request's events keep the context its socket became ready in.
test("node:http: socket events of a server and of a client request run in the async context node runs them in", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const { AsyncLocalStorage } = require("node:async_hooks");
        const http = require("node:http");
        const net = require("node:net");
        const util = require("node:util");
        const als = new AsyncLocalStorage();
        const out = {};
        const store = () => String(als.getStore());

        // 1. A server started inside a store: what its connections' sockets hear is not in that store.
        const server = http.createServer((request, response) => {
          request.socket.on("close", () => { out["server: request.socket 'close'"] = store(); step2(); });
          response.end("ok");
        });
        server.on("upgrade", (request, socket) => {
          socket.on("data", () => { out["server: upgraded socket 'data'"] = store(); });
          socket.on("end", () => socket.end());
          socket.on("close", () => { out["server: upgraded socket 'close'"] = store(); step3(); });
        });
        als.run("the store at listen()", () => server.listen(0, "127.0.0.1", () => {
          // A plain request whose connection closes.
          const socket = net.connect(server.address().port, "127.0.0.1", () => socket.end("GET / HTTP/1.1\\r\\nHost: x\\r\\nConnection: close\\r\\n\\r\\n"));
          socket.resume();
        }));
        function step2() {
          // An upgrade: the peer writes, then closes.
          const socket = net.connect(server.address().port, "127.0.0.1", () => {
            socket.write("GET / HTTP/1.1\\r\\nHost: x\\r\\nConnection: Upgrade\\r\\nUpgrade: probe\\r\\n\\r\\n");
            setTimeout(() => { socket.write("hello"); setTimeout(() => socket.end(), 20); }, 20);
          });
          socket.resume();
        }

        // 2. An Agent whose createConnection answers later, from a store of its own: the request's events
        // keep that one, as in node.
        function step3() {
          const agent = new http.Agent();
          out["util.inspect(agent) mentions ownerFrame"] = util.inspect(agent).includes("ownerFrame");
          out["own symbols of an Agent"] = Object.getOwnPropertySymbols(agent).map(String).filter(name => name.includes("ownerFrame"));
          agent.createConnection = (options, callback) => {
            als.run("the store createConnection answered in", () => setTimeout(() => callback(null, net.connect(options)), 5));
          };
          als.run("the requester's store", () => {
            const request = http.get({ port: server.address().port, host: "127.0.0.1", agent }, response => {
              out["client: 'response'"] = store();
              response.resume();
              response.on("end", () => {
                console.log(JSON.stringify(out));
                process.exit(0);
              });
            });
            request.on("socket", () => { out["client: 'socket'"] = store(); });
          });
        }
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout && JSON.parse(stdout), stderr, exitCode }).toEqual({
    stdout: {
      "server: request.socket 'close'": "undefined",
      "server: upgraded socket 'data'": "undefined",
      "server: upgraded socket 'close'": "undefined",
      "util.inspect(agent) mentions ownerFrame": false,
      "own symbols of an Agent": [],
      "client: 'socket'": "the store createConnection answered in",
      "client: 'response'": "the store createConnection answered in",
    },
    stderr: "",
    exitCode: 0,
  });
});

test("node:http: 'close' of a server's socket runs in no store when the response that closes the connection waited for 'drain'", async () => {
  const als = new AsyncLocalStorage<string>();
  const { promise: storeAtClose, resolve: onClose } = Promise.withResolvers<string>();
  const server = http.createServer((request, response) => {
    request.socket.once("close", () => onClose(String(als.getStore())));
    als.run("the request's store", () => {
      expect(response.write(Buffer.alloc(3_000_000, "x"))).toBe(false);
      response.once("drain", () => response.end());
    });
  });
  als.run("the store at listen()", () => server.listen(0, "127.0.0.1"));
  await once(server, "listening");
  const client = net.connect((server.address() as net.AddressInfo).port, "127.0.0.1");
  try {
    client.resume().write("GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n");
    expect(await storeAtClose).toBe("undefined");
  } finally {
    client.destroy();
    server.close();
  }
});

test("AsyncLocalStorage.bind() names the argument when it is not a function", () => {
  // @ts-expect-error
  expect(() => AsyncLocalStorage.bind(1)).toThrow(
    'The "fn" argument must be of type function. Received type number (1)',
  );
});
