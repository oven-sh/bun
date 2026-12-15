import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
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
  expect(await run({}, program)).toEqual({ stdout: "1 1 1\n", stderr: "", exitCode: 0 });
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
        expect(await run({}, program)).toEqual({ stdout: `${results[form]}\n`, stderr: "", exitCode: 0 });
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
    expect(await run({}, program)).toEqual({ stdout: "500010000\n", stderr: "", exitCode: 0 });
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
        class Reads {
          cost(rows, i) { return rows[0][i]; }
          costOfQueue(i) { return queue[0][i]; }
          pick(rows) { return rows; }
        }
        class Skips {
          cost(rows, i) { return 1; }
          costOfQueue(i) { return 1; }
        }
        function total(by, rows) {
          let sum = 0;
          for (let i = 0; i < turns; i++) sum += ${turn};
          return sum;
        }
        const reads = ${reads}, skips = ${skips}, before = total(reads, own) + total(reads, own);
        export default function () { ${besideOwnerOfQueue(owner, "before + total(skips, queue)")} }`;
      await Bun.write(join(String(dir), name + ".js"), text);
    }
    program = await compile("never-called.js", main);
  }, 120_000);

  test.each(Object.keys(loops))("%s", async name => {
    expect(await run({}, program, name)).toEqual({ stdout: "16\n", stderr: "", exitCode: 0 });
  });
});
