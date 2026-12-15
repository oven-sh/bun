import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

const ofAnyObject = [
  "o.key",
  "o.length",
  "Object[JSON.parse('\"hasOwn\"')](o, 'key')",
  "(await Promise.resolve().then(() => o), 1)",
  "o.constructor === Object",
  "o instanceof Point",
  "o instanceof Object",
  "Object.getPrototypeOf(o) === null",
  "Reflect.getPrototypeOf(o) === null",
  "Object.prototype.isPrototypeOf(o)",
  "Object.create(o) instanceof Point",
  "Object.create(o).key = 2",
  "({ __proto__: o }).added = 2",
  "Object.create(o)[7] = 2",
  "Object.create(Object.create(o))[0] = 2",
  "Object.setPrototypeOf([1], o)[1] = 2",
  "JSON.stringify(o)",
];

const ofArray = [
  "o?.length",
  "(({ length }) => length)(o)",
  "o[lengthKey]",
  "'length' in o",
  "Reflect.get(o, 'length')",
  "Object.hasOwn(o, 'length')",
  "Object.create(o).length",
  "{ let n = 0; for (let i = 0; i < o.length; i++) n++; return n; }",
  "{ const [first] = o; return first; }",
  "[...o]",
  "Math.max(...o)",
  "Math.max.apply(null, o)",
  "Array.from(o)",
  "new Set(o).size",
  "Array.prototype.keys.call(o).next()",
  ...["at", "includes", "join", "pop", "shift", "slice"].map(name => `Array.prototype.${name}.call(o, 0)`),
  ...["map", "find", "sort"].map(name => `Array.prototype.${name}.call(o, () => 0)`),
];

const kinds = {
  "{ key: 1 }": [],
  "{ set 7(value) {} }": [],
  "new Point()": ["o.hidden", "o.hidden = 2", "o.increment()", "o.constant()"],
  "[1, 2]": ofArray,
  "[]": ofArray,
  "new Map([[1, 2]])": ["o.get(1)", "o.size"],
  "Promise.resolve(1)": ["await o", "await o.then(x => x)", "await Promise.all([o])"],
  "new Proxy({ key: 1 }, { has: () => true })": ["'other' in o"],
  "new Proxy(function () { return 1; }, {})": ["o()", "new o()"],
};

// Restricting an object that has heirs takes every array off its fast paths, so that comes last.
const makesHeir = (operation: string) => /create|__proto__|setPrototypeOf/.test(operation);

// Each operation has its own code, so that the compiler knows what it is given.
const check = (create: string, operation: string) => `
  await (async () => {
    const name = ${JSON.stringify(`${create}: ${operation}`)};
    const operation = ${operation.includes("await") ? "async" : ""} o => ${operation};
    const object = ${create};
    const expected = JSON.stringify(await operation(${create}));
    ${makesHeir(operation) ? "" : "await operation(object);"}
    const untouched = Thread.restrict(${create});
    Thread.restrict(object);
    const refusals = await new Thread(async () => {
      let count = 0;
      for (const each of [${create}, object, untouched, untouched]) {
        try {
          await operation(each);
        } catch (error) {
          if (error instanceof ConcurrentAccessError) count++;
        }
      }
      return count;
    }).asyncJoin();
    if (refusals !== 3) console.log(name, "was not refused");
    if (JSON.stringify(await operation(untouched)) !== expected) console.log(name, "differs for the owner");
  })();`;

const source = `
  class Point {
    #hidden = 1;
    key = 1;
    get hidden() { return this.#hidden; }
    set hidden(value) { this.#hidden = value; }
    increment() { return ++this.#hidden; }
    constant() { return 1; }
  }
  const lengthKey = JSON.parse('"length"');
  ${Object.entries(kinds)
    .flatMap(([create, operations]) => [...ofAnyObject, ...operations].map(operation => check(create, operation)))
    .join("")}

  // These inherit, and have elements, before the restriction.
  {
    const prototype = [{}, new Point(), [], new Map()][process.argv[2]];
    const heirs = [Object.assign(Object.create(prototype), [1]), Object.setPrototypeOf([1, , 3], prototype)];
    Thread.restrict(prototype);
    for (const heir of heirs) {
      const error = await new Thread(() => { heir[0] = 2; heir[1] = 2; }).asyncJoin().catch(error => error);
      if (!(error instanceof ConcurrentAccessError) || heir[0] !== 2 || 1 in heir) console.log("an older heir was not refused");
    }
  }
  console.log("done");
`;

async function spawn(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

async function expectDone(cwd: string, ...cmd: string[]) {
  const results = await Promise.all(["0", "1", "2", "3"].map(prototype => spawn(cwd, ...cmd, prototype)));
  expect(results).toEqual(Array(4).fill({ stdout: "done", stderr: "", exitCode: 0 }));
}

test.concurrent("Thread.restrict refuses other threads, interpreted", async () => {
  using dir = tempDir("threads-restrict", { "main.mjs": source });
  await expectDone(String(dir), bunExe(), "--useJSThreads", "main.mjs");
});

test.concurrent(
  "Thread.restrict refuses other threads, compiled",
  async () => {
    using dir = tempDir("threads-restrict", { "main.mjs": source });
    const executable = join(String(dir), isWindows ? "program.exe" : "program");
    expect(await spawn(String(dir), bunExe(), "compile", "main.mjs", "--outfile", executable)).toMatchObject({
      exitCode: 0,
    });
    await expectDone(String(dir), executable);
  },
  120_000,
);

test.concurrent.each(["from source", "compiled"])(
  "the callbacks of a Thread that has ended use what it has restricted, %s",
  async how => {
    using dir = tempDir("threads-restrict-ended", {
      "main.js": `
      const attempt = read => { try { return read(); } catch (error) { return error.name; } };
      const ofMain = Thread.restrict({ text: "main" });
      const made = {};
      const responses = await new Thread(() => {
        made.early = Thread.restrict({ text: "early" });
        const list = Thread.restrict(["list"]);
        async function pull(controller) {
          made.late = Thread.restrict(made.late ?? { text: "late" });
          const ofChild = await new Thread(attempt, () => made.early.text).asyncJoin();
          controller.enqueue([made.early.text, list[0], made.late.text, attempt(() => ofMain.text), ofChild].join());
          controller.close();
        }
        return [0, 1].map(() => new Response(new ReadableStream({ pull }, { highWaterMark: 0 })));
      }).asyncJoin();
      for (const response of responses) {
        console.log(await response.text());
        console.log(attempt(() => made.early.text), new Thread(attempt, () => made.late.text).join());
      }`,
    });
    async function run(...cmd: string[]) {
      await using proc = Bun.spawn({
        cmd,
        cwd: String(dir),
        env: { ...bunEnv, BUN_JSC_jsThreadCarriers: "1" },
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout, stderr, exitCode };
    }
    let cmd = [bunExe(), "--useJSThreads", "main.js"];
    if (how === "compiled") {
      cmd = [join(String(dir), isWindows ? "main.exe" : "main")];
      expect(await run(bunExe(), "compile", "main.js", "--outfile", cmd[0])).toMatchObject({ exitCode: 0 });
    }
    const refused = "ConcurrentAccessError";
    const lines = `early,list,late,${refused},${refused}\n${refused} ${refused}\n`;
    expect(await run(...cmd)).toEqual({ stdout: lines + lines, stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent.each(["interpreted", "compiled"])(
  "Error.captureStackTrace refuses an object of another thread, %s",
  async way => {
    using dir = tempDir("threads-restrict", {
      "main.mjs": `
        import { runInNewContext } from "node:vm";
        class Point { key = 1; }
        function errorWithoutFrames() {
          const limit = Error.stackTraceLimit;
          Error.stackTraceLimit = 0;
          const error = new Error();
          Error.stackTraceLimit = limit;
          return error;
        }
        const kinds = [() => new Error(), errorWithoutFrames, () => ({ stack: "" }), () => new Point(), () => [], () => new Map()];
        for (const capture of [object => void Error.captureStackTrace(object), runInNewContext("Error.captureStackTrace")]) {
          function attempt(object) {
            try {
              capture(object);
            } catch (error) {
              return error.name;
            }
          }
          const elsewhere = object => new Thread(attempt, object).join();
          function outcome(run, object) {
            const before = object.stack;
            return (run(object) ?? "allowed") + (object.stack === before ? " unchanged" : " changed");
          }
          for (const create of kinds) {
            const object = Thread.restrict(create());
            console.log([outcome(elsewhere, object), outcome(attempt, object), outcome(elsewhere, create())].join(", "));
          }
        }`,
    });
    let command = [bunExe(), "--useJSThreads", "main.mjs"];
    if (way === "compiled") {
      command = [join(String(dir), isWindows ? "program.exe" : "program")];
      expect(await spawn(String(dir), bunExe(), "compile", "main.mjs", "--outfile", command[0])).toMatchObject({
        exitCode: 0,
      });
    }
    expect(await spawn(String(dir), ...command)).toEqual({
      stdout: Array(12).fill("ConcurrentAccessError unchanged, allowed changed, allowed changed").join("\n"),
      stderr: "",
      exitCode: 0,
    });
  },
  120_000,
);

// Each is a program of its own: what the compiler proves of a class depends on all the rest.
function testProgram(name: string, body: string, ...expected: string[]) {
  test.concurrent.each(["interpreted", "compiled"])(
    `${name}, %s`,
    async way => {
      using dir = tempDir("threads-restrict", {
        "main.mjs": `
          function attempt(operation) {
            try {
              return operation();
            } catch (error) {
              return error instanceof ConcurrentAccessError ? "refused" : error.name;
            }
          }
          const hereAndElsewhere = (...operations) =>
            console.log(operations.map(each => attempt(each) + " " + new Thread(attempt, each).join()).join(", "));
          ${body}`,
      });
      let command = [bunExe(), "--useJSThreads", "main.mjs"];
      if (way === "compiled") {
        command = [join(String(dir), isWindows ? "program.exe" : "program")];
        expect(await spawn(String(dir), bunExe(), "compile", "main.mjs", "--outfile", command[0])).toMatchObject({
          exitCode: 0,
        });
      }
      expect(await spawn(String(dir), ...command)).toEqual({ stdout: expected.join("\n"), stderr: "", exitCode: 0 });
    },
    120_000,
  );
}

testProgram(
  "a subclass adds private names to a restricted object",
  `
    class Base { constructor() { Thread.restrict(this); } }
    class Counter extends Base {
      key = 1;
      #count = 0;
      next() { return ++this.#count; }
      static count(counter) { return counter.#count; }
    }
    const createClass = () => class extends Base {
      #method() { return 2; }
      static call(object) { return object.#method(); }
    };
    for (const Branded of [createClass(), createClass()]) {
      const counter = new Counter();
      const branded = new Branded();
      hereAndElsewhere(() => counter.next(), () => counter.key, () => Object.keys(counter), () => Counter.count(counter));
      hereAndElsewhere(() => (branded.added = 3), () => Branded.call(branded), () => Branded.call(counter));
    }`,
  ...Array(2).fill("1 refused, 1 refused, key refused, 1 1\n3 refused, 2 2, TypeError TypeError"),
);

testProgram(
  "the methods of a restricted object use super",
  `
    const object = Thread.restrict({
      __proto__: { key: 1, method() { return 2; } },
      method() { return super.method(); },
      read(key) { return super[key]; },
      get accessor() { return super.key; },
      set accessor(value) { super.stored = value; },
    });
    hereAndElsewhere(() => object.method(), () => object.read("key"), () => ((object.accessor = 3), object.stored));
    Object.setPrototypeOf(object, { key: 4 });
    hereAndElsewhere(() => object.accessor);`,
  "2 refused, 1 refused, 3 refused",
  "4 refused",
);

testProgram(
  "the prototype of a class or of a function is restricted",
  `
    class BeforeThreads { method() { return 1; } }
    Thread.restrict(BeforeThreads.prototype);
    hereAndElsewhere(() => new BeforeThreads().method());

    class Top { inherited() { return 1; } }
    class Middle extends Top { method() { return super.inherited() + 1; } }
    class Bottom extends Middle { own() { return 3; } }
    const bottom = new Bottom();
    Thread.restrict(Middle.prototype);
    hereAndElsewhere(() => bottom.inherited(), () => bottom.method(), () => bottom.own());

    class Frozen { method() { return 1; } }
    Thread.restrict(Object.freeze(Frozen.prototype));
    hereAndElsewhere(() => new Frozen().method());

    function Used() {}
    Used.prototype.method = function () { return 1; };
    function Unused() {}
    Unused.prototype.method = function () { return 2; };
    const used = new Used();
    Thread.restrict(Used.prototype);
    Thread.restrict(Unused.prototype);
    hereAndElsewhere(() => used.method(), () => new Unused().method());`,
  "1 refused",
  "1 refused, 2 refused, 3 3",
  "1 refused",
  "1 refused, 2 refused",
);
