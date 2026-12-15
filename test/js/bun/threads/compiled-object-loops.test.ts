import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { rm } from "node:fs/promises";
import { join } from "node:path";

const fixture = join(import.meta.dir, "compiled-object-loops-fixture.ts");

const preemptedOnOneVM = {
  BUN_JSC_jsThreadCarriers: "1",
  BUN_JSC_jsThreadSpareCarriers: "0",
  BUN_JSC_jsThreadTimeSlice: "50",
  BUN_JSC_useJSThreadInlineJoin: "0",
};

async function run(env: Record<string, string>, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

let dir: ReturnType<typeof tempDir>;
let executable: string;

beforeAll(async () => {
  dir = tempDir("threads-compiled-object-loops", {});
  executable = join(String(dir), isWindows ? "program.exe" : "program");
  expect(await run({}, bunExe(), "compile", fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
}, 120_000);

afterAll(() => dir[Symbol.dispose]());

test.each([
  "temporariesAreNotAllocated",
  "methodIsReplaced",
  "methodIsShadowed",
  "prototypeIsReplaced",
  "classIsLeft",
  "nameIsAdded",
  "fieldIsStored",
  "fieldGetsOtherType",
  "fieldBecomesAccessor",
  "fieldIsDeleted",
  "readUnderOtherName",
])("%s", async name => {
  const [parallel, preempted] = await Promise.all([run({}, executable, name), run(preemptedOnOneVM, executable, name)]);
  const passed = { stdout: name + "\n", stderr: "", exitCode: 0 };
  expect({ parallel, preempted }).toEqual({ parallel: passed, preempted: passed });
});

async function compile(name: string, text: string) {
  const source = join(String(dir), name);
  await Bun.write(source, text);
  expect(await run({}, bunExe(), "compile", source, "--outfile", source + ".exe")).toMatchObject({ exitCode: 0 });
  return source + ".exe";
}

// With ASAN each takes a gigabyte. What Windows still has open is left to afterAll().
const discard = (program: string) => rm(program).catch(() => {});
const runOnce = (program: string) => run({}, program).finally(() => discard(program));

test("a loop over a shared list stores to a field that a class without instances has too", async () => {
  const program = await compile(
    "unused-class.ts",
    `interface Counter { n: number }
    class Reads implements Counter { n = 0; }
    class Unused implements Counter { n = 0; }
    class Writes implements Counter { n = 0; }
    const data = [1, 2, 3];
    function tally(counter: Counter) {
      for (let i = 0; i < data.length; i++) if (data[i] === 2) counter.n++;
      return counter.n;
    }
    new Thread(() => void data.push(4)).join();
    console.log(tally(new Reads()), tally(new Writes()), tally((globalThis as any).counter ?? new Reads()));`,
  );
  expect(await runOnce(program)).toEqual({ stdout: "1 1 1\n", stderr: "", exitCode: 0 });
}, 120_000);

// No two threads use the queue, so nothing locks it. If the main thread has it, nothing in the program counts as shared.
const owners = ["the main thread", "another thread"];

function besideOwnerOfQueue(owner: string, read: string) {
  const [elsewhere, here] = owner === owners[0] ? ["read", "write"] : ["write", "read"];
  return `
    const end = Date.now() + 500;
    const read = () => {
      let sum = 0;
      do for (let i = 0; i < 10; i++) sum = ${read}; while (Date.now() < end);
      return sum;
    };
    const write = () => {
      do {
        for (let i = 0; i < 500; i++) queue.push([i, 1, 2, 3]);
        while (queue.length) queue.shift();
      } while (Date.now() < end);
      return 0;
    };
    const thread = new Thread(${elsewhere});
    console.log(${here}() + thread.join());`;
}

describe("a loop over rows reads nothing ahead of its tests", () => {
  const eachColumn = "for (let k = 0; k < n; k++)";
  // By the statistic of the form that the loop takes without threads. None reads `theirs` if `by` has instances of Own.
  const turns: Record<string, string> = {
    RowMapLoops: `const m = by[j].pick(theirs, own); ${eachColumn} out[k] += m[0][k];`,
    RowSumLoops: `const m = by[j].pick(theirs, own); let s = 0; ${eachColumn} s += m[0][k] * own[j][k]; out[j] = s;`,
    GatherLoops: "if (!(first instanceof Theirs)) break; out[j] = first.at(theirs, j, i);",
  };
  const results: Record<string, number> = { RowMapLoops: 8.5, RowSumLoops: 21, GatherLoops: 0.5 };
  const prelude = (turn: string) => `// @ts-nocheck
    type Rows = number[][];
    const size = (process.argv.length + 2) & 255;
    const row = () => [0.5, 1.5, 2.5, size - 0.5], rows = () => [row(), row(), row(), row()], queue = rows();
    class Theirs {
      pick(theirs: Rows, own: Rows) { return theirs; }
      at(theirs: Rows, y, x) { return theirs[y][x]; }
    }
    class Own {
      pick(theirs: Rows, own: Rows) { return own; }
    }
    function four(element) {
      const list = [element, element, element, element];
      if (size > 9) Object.setPrototypeOf(list, [element]);
      return list;
    }
    function nest(by: (Theirs | Own)[], first, theirs: Rows, own: Rows, out: number[], n: number) {
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { ${turn} }
      return out[0];
    }
    const reads = four(new Theirs()), skips = four(new Own());
    for (let i = 0; i < size; i++) nest(reads, reads[0], rows(), rows(), row(), size);`;
  const call = "nest(skips, skips[0], queue, rows(), row(), size)";

  async function count(statistic: string, text: string) {
    const source = join(String(dir), "counted.ts");
    await Bun.write(source, text);
    const outfile = join(String(dir), "counted.exe");
    const { stdout, stderr } = await run({}, bunExe(), "compile", source, "--explain=statistics", "--outfile", outfile);
    return Number((stdout + stderr).match(new RegExp(`^${statistic} (\\d+)`, "m"))?.[1]);
  }

  describe.each(Object.keys(turns))("%s", form => {
    test("is its form without threads", async () => {
      expect(await count(form, `${prelude(turns[form])} console.log(${call});`)).toBeGreaterThan(0);
    }, 120_000);

    test.each(owners)(
      "beside a list that only %s uses",
      async owner => {
        const program = await compile("rows.ts", prelude(turns[form]) + besideOwnerOfQueue(owner, call));
        expect(await runOnce(program)).toEqual({ stdout: `${results[form]}\n`, stderr: "", exitCode: 0 });
      },
      120_000,
    );
  });

  test("sums of columns keep their form with threads", async () => {
    const turn = `let s = 0; ${eachColumn} s += own[i][k] * theirs[k][j]; out[j] = s;`;
    expect(await count("ColumnSumLoops", `${prelude(turn)} new Thread(() => ${call}).join();`)).toBeGreaterThan(0);
  }, 120_000);
});

test.each(owners)(
  "a loop does not prefetch from a list that only %s uses",
  async owner => {
    const program = await compile(
      "prefetch.js",
      `const vertex = x => ({ position: { x }, normal: { x }, uv: { x }, color: { x }, tangent: { x } });
      class Mesh {
        constructor(x) { this.items = [vertex(x), vertex(x)]; }
        cost() { const v = this.items[0]; return v.position.x + v.normal.x + v.uv.x + v.color.x + v.tangent.x; }
      }
      class Inbox {
        constructor() { this.items = []; }
        cost() { return 1; }
      }
      function total(list) {
        let sum = 0;
        for (let i = 0; i < list.length; i++) sum += list[i].cost();
        return sum;
      }
      const inbox = new Inbox(), queue = inbox.items, list = [];
      for (let i = 0; i < 20000; i++) list.push(i % 2 ? new Mesh(i) : inbox);
      ${besideOwnerOfQueue(owner, "total(list)")}`,
    );
    expect(await runOnce(program)).toEqual({ stdout: "500010000\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

describe.each(owners)("a list that only %s uses is not read for code that a loop never runs", owner => {
  const four = (element: string) => `[${Array(4).fill(element)}]`;
  // What each turn adds. Then a value of `by` with which it reads `rows` or the queue, and one with which it reads neither.
  const loops: Record<string, [string, string, string]> = {
    method: ["by[i].cost(rows, i)", four("new Reads()"), four("new Skips()")],
    variable: ["by[i].costOfQueue(i)", four("new Reads()"), four("new Skips()")],
    optional: ["by?.cost(rows, i) ?? 1", "new Reads()", "null"],
    callback: ["(0, by[i])(rows, i)", four("first"), four("one")],
    result: ["by?.pick(rows)[0][i] ?? 1", "new Reads()", "null"],
    builtin: ["by?.(rows)[0][i] ?? 1", "Object", "null"],
    picked: ["typeof by === 'function' ? by(rows)[0][i] : 1", "Object", "{ other: 1 }"],
    stored: ["by ? ((by.last = rows), by.last[by.last.length - 1][i]) : 1", "{ last: own }", "null"],
    key: ["by[0] ? ({ [by[0]]: rows }).k[0][i] : 1", '["k"]', "[0]"],
    inherited: ["by[i].costOfHeir(heir, i)", four("new Reads()"), four("new Skips()")],
    captured: ["by[i].costOfCapture(i)", four("new Reads()"), four("new Skips()")],
    written: ["by[i].store(rows, i)", four("new Reads()"), four("new Skips()")],
    receiver: [
      "by.cost(i)",
      "{ rows: own, cost(i) { return this.rows[0][i]; } }",
      "{ rows: queue, cost(i) { return 1; } }",
    ],
  };
  let program: string;

  beforeAll(async () => {
    let main = "";
    for (const [name, [turn, reads, skips]] of Object.entries(loops)) {
      main += `import ${name} from "./${name}.js"; if (process.argv[2] === "${name}") ${name}();\n`;
      const text = `
        const queue = [[0, 1, 2, 3]], own = [[0, 1, 2, 3]], turns = process.argv.length + 1;
        function first(rows, i) { return rows[0][i]; }
        function one() { return 1; }
        const captured = (list => i => list[0][i])(queue);
        class Reads {
          cost(rows, i) { return rows[0][i]; }
          costOfQueue(i) { return queue[0][i]; }
          costOfCapture(i) { return captured(i); }
          costOfHeir(heir, i) { return heir.rows[0][i]; }
          store(rows, i) { return (rows[0][i] = i + 0.5) - 0.5; }
          pick(rows) { return rows; }
        }
        class Skips {
          cost(rows, i) { return 1; }
          costOfQueue(i) { return 1; }
          costOfCapture(i) { return 1; }
          costOfHeir(heir, i) { return 1; }
          store(rows, i) { return 1; }
        }
        ${name === "inherited" ? "function Heir() {} Heir.prototype.rows = queue; const heir = new Heir();" : ""}
        function total(by, rows) {
          let sum = 0;
          for (let i = 0; i < turns; i++) sum += ${turn};
          return sum;
        }
        const reads = ${reads}, skips = ${skips}, before = total(reads, own) + total(reads, own);
        export default function () { ${besideOwnerOfQueue(owner, `before + total(skips, ${name === "inherited" ? "own" : "queue"})`)} }`;
      await Bun.write(join(String(dir), name + ".js"), text);
    }
    program = await compile("never-called.js", main);
  }, 120_000);

  test.each(Object.keys(loops))("%s", async name => {
    expect(await run({}, program, name)).toEqual({ stdout: "16\n", stderr: "", exitCode: 0 });
  });
});

const readsAndSkips = (cost: string) => `
  const own = [[0, 1, 2, 3]], turns = (process.argv.length + 2) | 0;
  class Reads { cost(rows, i) { return ${cost}; } }
  class Skips { cost(rows, i) { return 1; } }
  const reads = [new Reads(), new Reads(), new Reads(), new Reads()], skips = [new Skips(), new Skips(), new Skips(), new Skips()];`;

test.concurrent.each(["Error", "URL"])(
  "a loop survives a test for %s that it never makes, of an object that the main thread adds to",
  async name => {
    const program = await compile(
      `nuked-${name}.js`,
      `${readsAndSkips(`rows instanceof ${name} ? i : 2`)}
      function total(by, rows) {
        let sum = 0;
        for (let i = 0; i < turns; i++) sum += by[i].cost(rows, i);
        return sum;
      }
      let current = [1];
      const before = total(reads, new ${name}("a:b")) + total(reads, globalThis.missing), end = Date.now() + 500;
      const thread = new Thread(() => {
        let sum = 0;
        do for (let i = 0; i < 1000; i++) sum = total(skips, current); while (Date.now() < end);
        return sum;
      });
      do {
        for (let i = 0; i < 512; i++) {
          const list = (current = [i]);
          ${Array.from({ length: 20 }, (_, n) => `list.p${n} = i;`).join(" ")}
        }
      } while (Date.now() < end);
      console.log(before, thread.join());`,
    );
    expect(await runOnce(program)).toEqual({ stdout: "14 4\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent(
  "a loop does not read another thread's list through a closure that has been through the library",
  async () => {
    const program = await compile(
      "escaped.js",
      `import { EventEmitter } from "node:events";
    ${readsAndSkips("rows[0][i]")}
    const queue = [[0, 1, 2, 3]], make = (by, rows) => i => by[i | 0].cost(rows, i | 0);
    const withOwn = make(reads, own), withQueue = make(skips, queue);
    function total(turn) {
      let sum = 0;
      for (let i = 0; i < turns; i++) sum += turn(i);
      return sum;
    }
    class Job {
      #turn = withQueue;
      run() { return total(this.#turn); }
    }
    const before = total(withOwn) + total(withOwn), bus = new EventEmitter();
    let job;
    bus.on("job", emitted => { job = emitted; });
    bus.emit("job", new Job());
    ${besideOwnerOfQueue(owners[1], "before + job.run()")}`,
    );
    expect(await runOnce(program)).toEqual({ stdout: "16\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent(
  "a loop does not read a list that its own function has made and handed to a thread",
  async () => {
    const program = await compile(
      "handed.js",
      `${readsAndSkips("rows[0][i]")}
    function total(by, rows) {
      let sum = 0;
      for (let i = 0; i < turns; i++) sum += by[i].cost(rows, i);
      return sum;
    }
    function write(queue, end) {
      do {
        for (let i = 0; i < 500; i++) queue.push([i, 1, 2, 3]);
        while (queue.length) queue.shift();
      } while (Date.now() < end);
      return 0;
    }
    function main() {
      const queue = [[0, 1, 2, turns - 1]], end = Date.now() + 500, before = total(reads, queue) + total(reads, queue);
      const thread = new Thread(write, queue, end);
      let sum = 0;
      do for (let i = 0; i < 10; i++) sum = total(skips, queue); while (Date.now() < end);
      return before + sum + thread.join();
    }
    console.log(new Thread(main).join());`,
    );
    expect(await runOnce(program)).toEqual({ stdout: "16\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

describe.concurrent("a loop does not read another thread's list", () => {
  const sumOf = (rows: string) => `for (let i = 0; i < turns; i++) sum += by[i].cost(${rows}, i);`;
  test.each([
    ["from Object.entries()", "({ rows })", `for (const [key, rows] of Object.entries(held)) ${sumOf("rows")}`, "rows"],
    ["from the entries of a Map", "new Map([[rows, 1]])", `for (const [rows, one] of held) ${sumOf("rows")}`, "rows"],
    ["from the values of a Map", "new Map([[1, rows]])", `for (const rows of held.values()) ${sumOf("rows")}`, "rows"],
    ["in a subclass of Map", "new Heir(rows)", sumOf("held"), "rows.rows"],
    ["that a method has just stored", "new Box(rows)", `held.open(); ${sumOf("held")}`, "rows.opened"],
  ])(
    "%s",
    async (name, wrapped, loop, list) => {
      const program = await compile(
        `${Bun.hash(name)}.js`,
        `${readsAndSkips(`${list}[0][i]`)}
      class Heir extends Map { constructor(rows) { super(); this.rows = rows; } }
      class Box { opened = null; constructor(rows) { this.all = [rows]; } open() { this.opened = this.all.findLast(Boolean); } }
      function total(by, held) { let sum = 0; ${loop} return sum; }
      const queue = [[0, 1, 2, 3]], withOwn = (rows => ${wrapped})(own), withQueue = (rows => ${wrapped})(queue);
      const before = total(reads, withOwn) + total(reads, withOwn);
      ${besideOwnerOfQueue(owners[0], "before + total(skips, withQueue)")}`,
      );
      expect(await runOnce(program)).toEqual({ stdout: "16\n", stderr: "", exitCode: 0 });
    },
    120_000,
  );
});

describe.concurrent("a loop does not read another thread's list that each turn gets", () => {
  const callsHeld = "const rows = held(); sum += by[i].cost(rows, i);";
  test.each([
    [
      "from a WeakMap",
      "const held = {}, table = new WeakMap(); table.set(held, { one: 1, rows: queue });",
      // With a method in place of the setter, the lookup stays in the loop and nothing is read ahead.
      "const box = table.get(held); sum += box.one; if (first) first.box = box;",
      "null",
    ],
    ["as a bound this", "function self() { return this; } const held = self.bind(queue);", callsHeld, "new Skips()"],
    [
      "as a bound argument",
      "function same(rows) { return rows; } const held = same.bind(null, queue);",
      callsHeld,
      "new Skips()",
    ],
  ])(
    "%s",
    async (name, declarations, turn, skip) => {
      const program = await compile(
        `${Bun.hash(name)}.js`,
        `const turns = (process.argv.length + 2) & 255, queue = [[1, 1, 1, 1]];
        class Reads {
          last = 0;
          set box(box) { this.last = box.rows[0][turns - 3]; }
          cost(rows, i) { return rows[0][i]; }
        }
        class Skips { cost() { return 1; } }
        function repeat(element) { const list = []; for (let i = 0; i < turns; i++) list.push(element); return list; }
        ${declarations}
        function total(by, held, n) {
          const first = by[0];
          let sum = 0;
          for (let i = 0; i < n; i++) { ${turn} }
          return sum;
        }
        const reads = repeat(new Reads()), skips = repeat(${skip});
        let before = 0;
        for (let i = 0; i < turns; i++) before += total(reads, held, turns);
        ${besideOwnerOfQueue(owners[0], "before + total(skips, held, turns)")}`,
      );
      expect(await runOnce(program)).toEqual({ stdout: "20\n", stderr: "", exitCode: 0 });
    },
    120_000,
  );
});

async function count(statistic: string, text: string, ...flags: string[]) {
  const source = join(String(dir), `${Bun.hash(text)}.js`);
  await Bun.write(source, text);
  const options = [...flags, "--explain=statistics", "--outfile", source + ".exe"];
  const built = await run({}, bunExe(), "compile", source, ...options);
  await discard(source + ".exe");
  expect(built).toMatchObject({ exitCode: 0 });
  return Number((built.stdout + built.stderr).match(new RegExp(`^${statistic} (\\d+)`, "m"))![1]);
}

// A race hardly ever shows these reads, so the tests count them.
describe.concurrent("the way into a loop does not read what the main thread keeps to itself", () => {
  test("the storage of a list for a push", async () => {
    const program = (rows: string) => `
      const turns = process.argv.length + 2, queue = [turns, 1];
      class Pushes { cost(rows, i) { return rows.push(i); } }
      function total(by, rows, turns) {
        let sum = 0;
        for (let i = 0; i < turns; i++) sum += by.cost(rows, i);
        return sum;
      }
      new Thread(() => { for (let i = 0; i < turns; i++) total(new Pushes(), [turns, 1], turns); });
      new Thread(() => { for (let i = 0; i < turns; i++) total(null, ${rows}, turns - 4); });
      queue.length = 0;`;
    const [ofOwn, ofQueue] = await Promise.all(
      ["[turns, 1]", "queue"].map(rows => count("ListStoragesCarried", program(rows))),
    );
    expect(ofOwn).toBeGreaterThan(0);
    expect(ofQueue).toBe(0);
  }, 120_000);

  test("the size of a map", async () => {
    const program = (key: string) => `
      const turns = process.argv.length + 2, table = { k: new Map([[1, 1]]) };
      function total(by) {
        let sum = 0;
        for (let i = 0; i < turns; i++) sum += by ? Reflect.get(table, by).size : 1;
        return sum;
      }
      console.log(total("k") + total("k") + total(null));
      new Thread(() => total(${key}));
      table.k.has(1);`;
    const [readByBoth, readByMain] = await Promise.all(
      ['"k"', "null"].map(key => count("SiteCachedReadsHoisted", program(key))),
    );
    expect({ readByBoth, readByMain }).toEqual({ readByBoth: 2, readByMain: 0 });
  }, 120_000);

  test("a list that a full set hides", async () => {
    // same() delays the lists until the set is full. A store or a method call would publish the queue.
    const program = (by: string) => `
      ${readsAndSkips("rows(i)")}
      const few = turns & 255, preset = globalThis.preset, same = rows => rows, wrap = rows => i => rows[0][i];
      function total(by, get, n) {
        let sum = 0;
        for (let i = 0; i < n; i++) sum += by[i].cost(get, i);
        return sum;
      }
      const withOwn = wrap(preset ?? same(own)), queue = [[0, 1, 2, turns]], withQueue = wrap(preset ?? same(queue));
      const thread = new Thread(() => {
        globalThis.missing?.();
        let sum = 0;
        for (let i = 0; i < 1000; i++) sum = total(${by}, withQueue, few);
        return sum;
      });
      delete queue[1];
      console.log(thread.join(), total(reads, withOwn, few), total(reads, withOwn, few));`;
    // Storage that is loaded in front of a loop is kept across its polls. The main thread's loops are too short to poll.
    const [readByBoth, readByMain] = await Promise.all(
      ["reads", "skips"].map(by => count("InnerPointersAcrossSafepoints", program(by), "--aot-testing=FollowCoarsely")),
    );
    expect(readByBoth).toBeGreaterThan(0);
    expect(readByMain).toBe(0);
  }, 120_000);
});

describe.concurrent("a sum over a list that one thread uses is still vectorized", () => {
  const sumOf = (list: string) => `for (let i = 0; i < ${list}.length; i++) sum += ${list}[i];`;
  test.each([
    ["from an iterator", `const held = new Map([["a", make()]]);`, `for (const row of held.values()) ${sumOf("row")}`],
    ["from a pattern", `const held = JSON.parse(JSON.stringify([make()]));`, `const [row] = held; ${sumOf("row")}`],
    ["in a subclass of Map", `class Rows extends Map { row = make(); } const held = new Rows();`, sumOf("held.row")],
    ["in a WeakMap", `const held = {}, rows = new WeakMap(); rows.set(held, make());`, sumOf("rows.get(held)")],
    [
      "under a computed key",
      `const held = JSON.parse(JSON.stringify({ row: make() })), key = ["row"][JSON.parse("0")];`,
      sumOf("held[key]"),
    ],
    [
      "behind a bound method",
      `class Rows { row = make(); at(i) { return this.row[i]; } } const rows = new Rows(), held = rows.at.bind(rows);`,
      "for (let i = 0; i < 4000; i++) sum += held(i);",
    ],
    [
      "that a method has just stored",
      `class Rows { row = [1]; reset(n) { this.row = new Array(n).fill(1); } } const held = new Rows();`,
      `held.reset(process.argv.length); ${sumOf("held.row")}`,
    ],
  ])(
    "%s",
    async (_, declarations, loop) => {
      const program = `
      new Thread(() => 1).join();
      const make = () => Array.from({ length: 4000 }, (_, i) => i & 15);
      ${declarations}
      function total(held) { let sum = 0; ${loop} return sum; }
      let all = 0;
      for (let i = 0; i < 3000; i++) all += total(held);
      console.log(all);`;
      expect(await count("LoopsInVectors", program)).toBeGreaterThan(0);
    },
    120_000,
  );
});

describe.concurrent("a loop that calls a closure that has escaped", () => {
  // Loading the list in every turn takes seven times as long.
  test.each([
    ["a list", "const list = ones(n);"],
    ["a variable", "let list = null; const fill = () => { list = ones(n); }; fill();"],
  ])(
    "reads %s that it has captured once",
    async (name, declaration) => {
      const text = `
      const ones = n => new Array(n).fill(1);
      function make(n) {
        ${declaration}
        const grid = { at: i => list[i] };
        grid.sum = () => scan(grid, n);
        return grid;
      }
      globalThis.make = make;
      function scan(grid, n) { let sum = 0; for (let i = 0; i < n; i++) sum = (sum + grid.at(i)) | 0; return sum; }
      console.log(new Thread(() => {
        globalThis.missing?.();
        const grid = make(10001 + process.argv.length);
        let all = 0;
        for (let round = 0; round < 1000; round++) all += grid.sum();
        return all;
      }).join());`;
      const [hoisted, program] = await Promise.all([
        count("UnrolledLoopLengthChecksHoisted", text),
        compile(`${Bun.hash(name)}.js`, text),
      ]);
      expect(hoisted).toBeGreaterThan(0);
      expect(await runOnce(program)).toEqual({ stdout: "10003000\n", stderr: "", exitCode: 0 });
    },
    120_000,
  );

  test.each([
    ["the closure", "i => rows[0][i | 0]", "held(i)"],
    ["its holder", "{ cell: i => rows[0][i | 0] }", "held.cell(i)"],
  ])(
    "does not read an unpublished list if a full set hides %s",
    async (_, made, call) => {
      using files = tempDir("threads-hidden-closure", {
        "main.js": `const start = body => new Thread(() => { globalThis.missing?.(); return body(); });
        ${readsAndSkips("rows(i)")}
        function make(rows) { return ${made}; }
        const preset = globalThis.preset, end = Date.now() + 500, wrap = held => i => ${call}, withOwn = wrap(make(own));
        const queue = [[0, 1, 2, turns - 1]], withQueue = wrap(preset ?? make(queue));
        function total(by, get) {
          let sum = 0;
          for (let i = 0; i < turns; i++) sum += by[i].cost(get, i);
          return sum;
        }
        const thread = start(() => {
          let sum = 0;
          do for (let i = 0; i < 10; i++) sum = total(skips, withQueue); while (Date.now() < end);
          return sum;
        });
        do {
          for (let i = 0; i < 500; i++) queue.push([i, 1, 2, 3]);
          while (queue.length) queue.shift();
        } while (Date.now() < end);
        queue.push([0, 1, 2, 3]);
        console.log(total(reads, withQueue) + total(reads, withOwn) + thread.join());`,
      });
      const [source, program] = ["main.js", "main.exe"].map(name => join(String(files), name));
      expect(
        await run({}, bunExe(), "compile", "--aot-testing=FollowCoarsely", source, "--outfile", program),
      ).toMatchObject({ exitCode: 0 });
      expect(await runOnce(program)).toEqual({ stdout: "16\n", stderr: "", exitCode: 0 });
    },
    120_000,
  );

  test.each(owners)(
    "does not read a captured list that only %s uses",
    async owner => {
      const program = await compile(
        `captured-${owners.indexOf(owner)}.js`,
        `${readsAndSkips("rows[0][i]")}
      const queue = [[0, 1, 2, 3]], make = (by, rows) => i => by[i | 0].cost(rows, i | 0);
      const escape = closure => globalThis.missing?.(closure) ?? closure;
      const withOwn = make(reads, own), withQueue = escape(make(skips, queue));
      function total(turn) {
        let sum = 0;
        for (let i = 0; i < turns; i++) sum += turn(i);
        return sum;
      }
      const before = total(withOwn) + total(withOwn);
      new Thread(() => { globalThis.missing?.(); });
      ${besideOwnerOfQueue(owner, "before + total(withQueue)")}`,
      );
      expect(await runOnce(program)).toEqual({ stdout: "16\n", stderr: "", exitCode: 0 });
    },
    120_000,
  );

  test.each(owners)(
    "does not read a list that only %s uses if the closure is a property of a function",
    async owner => {
      const program = await compile(
        `property-${owners.indexOf(owner)}.js`,
        `${readsAndSkips("rows[0][i]")}
      const queue = [[0, 1, 2, 3]], make = (by, rows) => i => by[i | 0].cost(rows, i | 0);
      const keep = at => { function grid() {} grid.at = at; return grid; };
      const withOwn = make(reads, own), withQueue = keep(make(skips, queue));
      function total(turn) {
        let sum = 0;
        for (let i = 0; i < turns; i++) sum += turn(i);
        return sum;
      }
      const before = total(withOwn) + total(withOwn);
      new Thread(() => { globalThis.missing?.(); });
      ${besideOwnerOfQueue(owner, "before + total(withQueue.at)")}`,
      );
      expect(await runOnce(program)).toEqual({ stdout: "16\n", stderr: "", exitCode: 0 });
    },
    120_000,
  );
});

describe.concurrent("a loop over a list under a key that is not a constant", () => {
  test("reads the list once", async () => {
    const text = `
      const n = 998 + process.argv.length;
      const make = n => ({ key: "k" + n, lists: { ["k" + n]: new Array(n).fill(1) }, at(i) { return this.lists[this.key][i]; } });
      function scan(grid) { let sum = 0; for (let i = 0; i < n; i++) sum = (sum + grid.at(i)) | 0; return sum; }
      function repeat(grid) { let all = 0; for (let round = 0; round < 1000; round++) all += scan(grid); return all; }
      const thread = new Thread(() => 1);
      console.log(repeat(make(n)) + thread.join());`;
    const [hoisted, program] = await Promise.all([
      count("UnrolledLoopLengthChecksHoisted", text),
      compile("keyed.js", text),
    ]);
    expect(hoisted).toBeGreaterThan(0);
    expect(await runOnce(program)).toEqual({ stdout: "1000001\n", stderr: "", exitCode: 0 });
  }, 120_000);

  test.each(owners)(
    "does not read one that only %s uses",
    async owner => {
      const program = await compile(
        `keyed-${owners.indexOf(owner)}.js`,
        `${readsAndSkips("rows[0][i]")}
      const queue = [[0, 1, 2, 3]], key = "k" + turns;
      function make(by, rows) {
        const lists = { [key]: rows };
        return i => by[i | 0].cost(lists[key], i | 0);
      }
      const withOwn = make(reads, own), withQueue = make(skips, queue);
      function total(turn) {
        let sum = 0;
        for (let i = 0; i < turns; i++) sum += turn(i);
        return sum;
      }
      const before = total(withOwn) + total(withOwn);
      ${besideOwnerOfQueue(owner, "before + total(withQueue)")}`,
      );
      expect(await runOnce(program)).toEqual({ stdout: "16\n", stderr: "", exitCode: 0 });
    },
    120_000,
  );

  test.each(owners)(
    "does not read one in this[symbol] that only %s uses",
    async owner => {
      const program = await compile(
        `symbol-${owners.indexOf(owner)}.js`,
        `${readsAndSkips("rows[0][i]")}
      // It runs twice, so the symbol is not a constant.
      const library = () => {
        const key = Symbol();
        class Grid {
          constructor(rows) { this[key] = rows; }
          turn(by) { return i => by[i | 0].cost(this[key], i | 0); }
        }
        return (by, rows) => new Grid(rows).turn(by);
      };
      library();
      const queue = [[0, 1, 2, 3]], make = library(), withOwn = make(reads, own), withQueue = make(skips, queue);
      function total(turn) {
        let sum = 0;
        for (let i = 0; i < turns; i++) sum += turn(i);
        return sum;
      }
      const before = total(withOwn) + total(withOwn);
      ${besideOwnerOfQueue(owner, "before + total(withQueue)")}`,
      );
      expect(await runOnce(program)).toEqual({ stdout: "16\n", stderr: "", exitCode: 0 });
    },
    120_000,
  );
});
