import assert from "node:assert";
import vm from "node:vm";

function inParallel<T>(fn: (thread: number) => T): T[] {
  const gate = { waiting: 4 };
  return [0, 1, 2, 3]
    .map(
      thread =>
        new Thread(() => {
          if (Atomics.sub(gate, "waiting", 1) === 1) Atomics.notify(gate, "waiting");
          for (let waiting; (waiting = Atomics.load(gate, "waiting"));) Atomics.wait(gate, "waiting", waiting);
          return fn(thread);
        }),
    )
    .map(thread => thread.join());
}

/** Calls `fn` on another thread while this one is inside `Error.prepareStackTrace` for the same error. */
function whileFormatting<T>(fn: (error: Error) => T) {
  const error = new Error("message");
  const state = { formatting: false, arrived: false };
  const other = new Thread(() => {
    Atomics.wait(state, "formatting", false);
    Atomics.store(state, "arrived", true);
    Atomics.notify(state, "arrived");
    return fn(error);
  });
  let calls = 0;
  Error.prepareStackTrace = () => {
    const call = ++calls;
    Atomics.store(state, "formatting", true);
    Atomics.notify(state, "formatting");
    Atomics.wait(state, "arrived", false);
    Bun.gc(true);
    return "prepared " + call;
  };
  error.stack;
  return { result: other.join(), error };
}

const cases: Record<string, () => void> = {
  "a stack that another thread is formatting is read when it is ready"() {
    assert.strictEqual(whileFormatting(error => error.stack).result, "prepared 1");
  },

  "a change of a stack that another thread is formatting is not lost"() {
    assert.strictEqual(whileFormatting(error => (error.stack = "stored")).error.stack, "stored");
    assert.strictEqual(whileFormatting(error => delete error.stack).error.stack, undefined);
    assert.strictEqual(whileFormatting(error => Error.captureStackTrace(error)).error.stack, "prepared 2");
    assert.strictEqual(
      whileFormatting(error => (Error as any).appendStackTrace(error, new Error())).error.stack,
      "prepared 1",
    );
  },

  "Error.prepareStackTrace can join a thread that reads the stack"() {
    Error.prepareStackTrace = error => "prepared " + new Thread(() => error.stack!.split("\n")[0]).join();
    assert.strictEqual(new Error("message").stack, "prepared Error: message");
  },

  "formatters that read each other's stacks finish"() {
    // Not made in a callback: once one of its functions is collected, a stack is formatted without the hook.
    const errors = [new Error("0"), new Error("1"), new Error("2"), new Error("3")];
    const gate = { waiting: 4 };
    Error.prepareStackTrace = error => {
      if (Atomics.sub(gate, "waiting", 1) === 1) Atomics.notify(gate, "waiting");
      for (let waiting; (waiting = Atomics.load(gate, "waiting"));) Atomics.wait(gate, "waiting", waiting);
      return typeof errors[(Number(error.message) + 1) % 4].stack;
    };
    assert.deepStrictEqual(
      inParallel(thread => errors[thread].stack),
      ["string", "string", "string", "string"],
    );
  },

  "every thread reads the same stack"() {
    class Named extends Error {
      get name() {
        return "Named";
      }
    }
    const errors = Array.from({ length: 200 }, (_, n) => new Named(String(n)));
    for (const stacks of inParallel(() => errors.map(error => error.stack))) {
      assert.deepStrictEqual(
        stacks,
        errors.map(error => error.stack),
      );
    }
  },

  "a stack has the positions of the source, on any thread and after its code is collected"() {
    type Erased = { whenTranspiled: true };
    const make = (_?: Erased) =>
      (function transient() {
        return [new Error("message")];
      })()[0];
    const position = (error: Error) => error.stack!.split("\n")[1];
    const expected = position(make());
    assert.match(expected, /at transient \(.*functions-fixture\.ts:\d+:\d+\)/);
    for (const actual of inParallel(() => position(make()))) assert.strictEqual(actual, expected);

    const errors = inParallel(() => make());
    Bun.gc(true);
    for (const error of errors) assert.strictEqual(position(error), expected);
  },

  "threads compile the functions of one script, and of its cached data"() {
    const source = `{ let base = 1; [${Array.from({ length: 100 }, (_, n) => `function f${n}() { return (() => base + ${n})(); }`)}] }`;
    const script = new vm.Script(source);
    for (const each of [script, new vm.Script(source, { cachedData: script.createCachedData() })]) {
      const functions: (() => number)[] = each.runInThisContext();
      inParallel(thread => {
        for (let i = 0; i < 100; i++) {
          const n = (i + (thread >> 1) * 50) % 100;
          assert.deepStrictEqual([functions[n].name, functions[n]()], ["f" + n, n + 1]);
        }
      });
    }
  },
};

export const names = Object.keys(cases);

if (import.meta.main) {
  cases[process.argv[2]]();
  console.log("done");
}
