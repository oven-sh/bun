import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

const ofAnyObject = [
  "o.key",
  "o.length",
  "o.constructor === Object",
  "o instanceof Point",
  "o instanceof Object",
  "Object.getPrototypeOf(o) === null",
  "Reflect.getPrototypeOf(o) === null",
  "Object.prototype.isPrototypeOf(o)",
  "Object.create(o) instanceof Point",
  "Object.create(o).key = 2",
  "({ __proto__: o }).added = 2",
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
  "new Point()": ["o.hidden", "o.hidden = 2", "o.increment()", "o.constant()"],
  "[1, 2]": ofArray,
  "[]": ofArray,
  "new Map([[1, 2]])": ["o.get(1)", "o.size"],
  "Promise.resolve(1)": ["await o", "await o.then(x => x)", "await Promise.all([o])"],
  "new Proxy({ key: 1 }, { has: () => true })": ["'other' in o"],
  "new Proxy(function () { return 1; }, {})": ["o()", "new o()"],
};

// Each operation has its own code, so that the compiler knows what it is given.
const check = (create: string, operation: string) => `
  await (async () => {
    const name = ${JSON.stringify(`${create}: ${operation}`)};
    const operation = ${operation.includes("await") ? "async" : ""} o => ${operation};
    const object = ${create};
    const expected = JSON.stringify([await operation(${create}), await operation(object)][0]);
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
  console.log("done");
`;

async function spawn(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

const done = { stdout: "done", stderr: "", exitCode: 0 };

test.concurrent("Thread.restrict refuses other threads, interpreted", async () => {
  using dir = tempDir("threads-restrict", { "main.mjs": source });
  expect(await spawn(String(dir), bunExe(), "--useJSThreads", "main.mjs")).toEqual(done);
});

test.concurrent(
  "Thread.restrict refuses other threads, compiled",
  async () => {
    using dir = tempDir("threads-restrict", { "main.mjs": source });
    const executable = join(String(dir), isWindows ? "program.exe" : "program");
    expect(await spawn(String(dir), bunExe(), "compile", "main.mjs", "--outfile", executable)).toMatchObject({
      exitCode: 0,
    });
    expect(await spawn(String(dir), executable)).toEqual(done);
  },
  120_000,
);
