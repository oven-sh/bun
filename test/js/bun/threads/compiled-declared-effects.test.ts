import { expect, test } from "bun:test";
import { bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./schedules";

// Nothing here races. What an operation does only in a program with threads has to stay within the effects that it declares.
function compileAndRun(text: string, ...flags: string[]) {
  return compileAndRunFiles({ "main.mjs": "new Thread(() => {}).join();" + text }, ...flags);
}

async function compileAndRunFiles(files: Record<string, string>, ...flags: string[]) {
  using dir = tempDir("threads-compiled-declared-effects", files);
  const executable = join(String(dir), isWindows ? "main.exe" : "main");
  const compiled = await run([bunExe(), "compile", join(String(dir), "main.mjs"), ...flags, "--outfile", executable]);
  expect(compiled).toMatchObject({ exitCode: 0 });
  return await run([executable]);
}

test.concurrent.each([
  ["as usual", []],
  ["with its effects checked", ["--aot-testing=CheckEffectsAtRunTime"]],
])(
  "a frozen array keeps its storage when it becomes a prototype, compiled %s",
  async (_, flags) => {
    const text = `
      function frozen() { const list = []; for (let i = 1; i < 7 + process.argv.length; i++) list.push(i); return Object.freeze(list); }
      let heir;
      function byLiteral(list) { let sum = 0; for (let i = 0; i < list.length; i++) { sum += list[i]; heir = { __proto__: list }; } return sum; }
      function byCall(list) { let sum = 0; for (let i = 0; i < list.length; i++) { sum += list[i]; heir = Object.create(list); } return sum; }
      for (let i = 0; i < 2; i++) console.log(byLiteral(frozen()), byCall(frozen()), heir[7]);`;
    expect(await compileAndRun(text, ...flags)).toEqual({ stdout: "36 36 8\n".repeat(2), stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent(
  "at() of a shared array runs no other code",
  async () => {
    const text = `
      const two = process.argv.length, list = [], sparse = [1, 2];
      for (let i = 0; i < 4; i++) list.push(i + 0.5);
      sparse[1e8] = 3;
      new Thread(() => { list[0] = sparse[0] = 7; }).join();
      console.log(list.at(-1), list.at(two / 3), list.at(99), list.at(-99), list.at(two / 0), list.at(), list.at(String(two)), sparse.at(-1), sparse.at(5));
      let sum = 0;
      for (let i = 0; i < 100; i++) sum += list.at(i / 25) + sparse.at(i & 1);
      console.log(sum);`;
    expect(await compileAndRun(text, "--aot-testing=CheckEffectsAtRunTime")).toEqual({
      stdout: "3.5 7 undefined undefined undefined 7 2.5 3 undefined\n812.5\n",
      stderr: "",
      exitCode: 0,
    });
  },
  120_000,
);

// It takes a build with assertions to notice the loader's allocations.
test.concurrent(
  "a store to the lastIndex of a shared RegExp does not go on with the load of a module",
  async () => {
    const files = {
      // The first AsyncLocalStorage has the host watch the microtasks that the ticks drain, and the load is one of those.
      "main.mjs": `
        import { AsyncLocalStorage } from "node:async_hooks";
        setTimeout(() => process.nextTick(() => { new AsyncLocalStorage().run(1, () => import("./graph.mjs")); }));`,
      "graph.mjs": `import { name } from "./first.mjs"; import { sum } from "./eager.cjs"; console.log(name, sum);`,
      "first.mjs": `export const name = "first" + process.argv.length;`,
      "eager.cjs": `
        const shared = /a/g;
        new Thread(() => { shared.lastIndex = 0; }).join();
        function step(count) { let sum = 0; for (let i = 0; i < count; i++) { shared.lastIndex = i & 3; sum += shared.test("aaaa") + shared.lastIndex; } return sum; }
        exports.sum = step(process.argv.length + 2) + step(40);`,
    };
    expect(await compileAndRunFiles(files)).toEqual({ stdout: "first2 154\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

const snapshots = {
  "for V8": `JSON.parse(Bun.generateHeapSnapshot("v8"))`,
  "for V8, as bytes": `JSON.parse(Buffer.from(Bun.generateHeapSnapshot("v8", "arraybuffer")).toString())`,
  "for the inspector": `Bun.generateHeapSnapshot()`,
  "for debugging": `require("bun:jsc").generateHeapSnapshotForDebugging()`,
};
test.concurrent.each(Object.entries(snapshots))(
  "no other collection runs during a heap snapshot %s",
  async (_, snapshot) => {
    const text = `
      class Holder { value = 1; read = () => this.value; }
      function allocate(kept, count) { let sum = 0; for (let i = 0; i < count; i++) { kept[i & 63] = new Holder(); sum += kept[i & 63].read(); } return sum; }
      // The sizes vary, so that some snapshot begins when a collection is almost due.
      function takeSnapshots(count) { const kept = []; let taken = 0; for (let i = 0; i < count; i++) taken += allocate(kept, 1e6 + i * 7777) > 0 && ${snapshot}.nodes.length > 0; return taken; }
      console.log(takeSnapshots(20));
      const stop = new Int32Array(new SharedArrayBuffer(4));
      const others = [false, true].map(asks => new Thread(() => { for (const kept = []; !Atomics.load(stop, 0); asks && Bun.gc(false)) allocate(kept, 1e5); }));
      console.log(takeSnapshots(5), new Thread(takeSnapshots, 5).join());
      Atomics.store(stop, 0, 1);
      for (const thread of others) thread.join();`;
    expect(await compileAndRun(text)).toEqual({ stdout: "20\n5 5\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent(
  "a frozen array keeps its storage when an heir gets a property",
  async () => {
    const text = `
      import { describe } from "bun:jsc";
      const stores = [heir => { heir.name = 1; }, heir => { heir[Symbol()] = 1; }, heir => Object.assign(heir, { name: 1 }), (heir, list) => Reflect.set(list, "name", 1, heir)];
      for (const store of stores) {
        const list = Object.freeze(Array.from({ length: 3 }, (_, i) => i + 1)), heir = Object.create(list);
        store(heir, list);
        console.log(Reflect.ownKeys(heir).length, /CopyOnWrite/.test(describe(list)));
      }`;
    expect(await compileAndRun(text)).toEqual({ stdout: "1 true\n".repeat(4), stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent(
  "the shared heirs of a frozen array cannot be given its elements",
  async () => {
    const text = `
      const list = Object.freeze(Array.from({ length: 3 }, (_, i) => i + 1));
      const heirs = [Object.create(list), { __proto__: list }, Object.setPrototypeOf([9], list), Object.setPrototypeOf([9, , 9], list), Object.create(Object.create(list))];
      class Stamp extends function (object) { return object; } { #mark = 1; }
      const check = () => heirs.map(heir => { let refused = 0; for (let i = 0; i < 100; i++) try { heir[5] = i; heir[1] = i; } catch { refused++; } return [refused, heir[1], heir[5]].join(); });
      const answers = [check(), new Thread(check).join()];
      // This moves the elements after all.
      new Stamp(list);
      console.log([...new Set([...answers, check()].flat())].join(" "), Object.isFrozen(list), list.join());`;
    expect(await compileAndRun(text, "--aot-testing=ShareEverything")).toEqual({
      stdout: "100,2,99 true 1,2,3\n",
      stderr: "",
      exitCode: 0,
    });
  },
  120_000,
);

// With threads the compiler expects a throw from any function of the host that has an operand. For the others it goes by the row.
test.concurrent(
  "a function of Bun without operands that is declared not to throw does not throw on a Thread",
  async () => {
    const text = `
    const neverThrows = ({ mode, throws, receiver, parameters }) => mode === "Call" && !throws && !receiver && !parameters.length;
    const paths = require("bun:internal-for-testing").aotBuiltinEntries().entries
      .filter(({ path, overloads }) => /^Bun\\.(?!unsafe)[\\w.]+$/.test(path) && overloads.some(neverThrows))
      .map(({ path }) => path);
    const throws = path => { try { eval(path + "()"); } catch { return true; } };
    console.log(paths.length > 0, new Thread(() => paths.filter(throws)).join());`;
    expect(await run([bunExe(), "--useJSThreads", "-e", text])).toEqual({
      stdout: "true []\n",
      stderr: "",
      exitCode: 0,
    });
  },
  120_000,
);
