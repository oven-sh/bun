import { afterAll, beforeAll, expect, test } from "bun:test";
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
