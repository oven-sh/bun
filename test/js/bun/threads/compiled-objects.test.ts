import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.each([
  ["as analyzed", ["--aot-testing=AnalyzeSharing"]],
  ["with everything shared", ["--aot-testing=ShareEverything"]],
])("%s", (_, flags) => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-compiled-objects", {});
    executable = join(String(dir), isWindows ? "program.exe" : "program");
    const fixture = join(import.meta.dir, "compiled-objects-fixture.ts");
    expect(await run(bunExe(), "compile", ...flags, fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test("a slot that is tested for its declared type is loaded once", async () => {
    const program = join(String(dir), isWindows ? "slots.exe" : "slots");
    const fixture = join(import.meta.dir, "compiled-typed-slots-fixture.ts");
    expect(await run(bunExe(), "compile", ...flags, fixture, "--outfile", program)).toMatchObject({ exitCode: 0 });
    expect(await run(program)).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
  }, 120_000);

  test.each([
    "optionalFields",
    "oneFieldIsCreatedOnce",
    "lateFields",
    "computedKeys",
    "dictionary",
    "globalObject",
    "deleteOutOfSight",
    "deleteInSight",
    "runOfStoresEndsAtFreeze",
    "nullishInTypedField",
    "otherTypeInField",
    "placeIsReused",
    "firstCallOfGetter",
    "listsOfProperties",
    "freeze",
    "prototypeCycle",
    "privateNames",
    "propertiesOfClosures",
    "methodsOfLiteralsHaveOneIdentity",
    "atomics",
    "atomicsOnEachKindOfValue",
    "atomicsEndAtFreezeOrDelete",
    "atomicsKeepPlainStores",
    "restrict",
  ])("%s", async name => {
    expect(await run(executable, name)).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
  });
});

describe.concurrent("compiled with everything shared", () => {
  const repeat = (count: number, line: (i: number) => string) =>
    Array.from({ length: count }, (_, i) => line(i)).join("\n");

  const deletedFromLayouts = (count: number, isAddedLater: boolean) => `
    const inner = { id: 1 };
    ${repeat(count, i => `const o${i} = { own${i}: 0${isAddedLater ? "" : ", link: inner"} }; o${i}.link = inner;`)}
    const all = [${repeat(count, i => `o${i},`)}];
    let isDone = false, rounds = 0;
    const reader = new Thread(() => {
      let wrong = 0;
      do {
        for (const o of all) {
          const link = o.link;
          if (link !== undefined && link.id !== 1) wrong++;
          o.link = inner;
        }
        rounds++;
      } while (!isDone);
      return wrong;
    });
    for (let i = 0; i < 50_000 || rounds < 1000; i++) (delete o${count - 1}.link, (o${count - 1}.link = inner));
    isDone = true;
    console.log(reader.join(), Object.keys(o${count - 1}).join());`;

  test.each([
    ["a deleted field of 16 layouts", deletedFromLayouts(16, false), "0 own15,link"],
    ["a deleted field of 17 layouts", deletedFromLayouts(17, false), "0 own16,link"],
    ["a deleted field that 17 layouts get later", deletedFromLayouts(17, true), "0 own16,link"],
    [
      "many reads of one object in a row",
      `function total(view: Uint8Array) {
         let sum = 0;
         for (let i = 0; i < view.length; i++) { ${repeat(50, () => "sum += view.length;")} }
         return sum;
       }
       const marked = Object.defineProperty(new Uint8Array(3), "length", { value: 2 });
       console.log(total(new Uint8Array(3)), new Thread(total, Buffer.alloc(4)).join(), total(marked));`,
      "450 800 200",
    ],
    [
      "many reads among the arguments of a method",
      `function fill(view: Uint8Array, out: number[]) {
         for (let i = 0; i < 2; i++) { ${[20, 80].map(count => `out.push(${repeat(count, () => "view.length,")});`).join("")} }
         return out.reduce((a, b) => a + b);
       }
       console.log(fill(new Uint8Array(3), []), new Thread(fill, Buffer.alloc(4), []).join());`,
      "600 800",
    ],
    [
      "reads of many lists in a row",
      `function read(k: number) {
         ${repeat(600, i => `const l${i} = [${i}, { y: 2 }];`)}
         globalThis.lists = [${repeat(600, i => `l${i},`)}];
         let found = 0;
         ${repeat(600, i => `found += l${i}[k & 1] === ${i} ? 1 : 0;`)}
         return found;
       }
       console.log(read(JSON.parse("0")), new Thread(read, 1).join());`,
      "600 0",
    ],
    [
      "a sum of elements that some rows lack",
      `function join(rows) {
         let s = "", n = 0;
         for (let i = 0; i < rows.length; i++) {
           const row = rows[i], name = row[0], value = row[1];
           if (name === "b") n += 2;
           s = name + value;
         }
         return [s, n].join();
       }
       new Thread(() => {}).join();
       for (let turn = 0; turn < 2; turn++) console.log(join(JSON.parse('[["a", 1], ["b"], [1.5]]')));
       console.log(join(JSON.parse('[["a", 1], [1.5], ["b"]]')));`,
      "NaN,2\nNaN,2\nbundefined,2",
    ],
  ])("%s", async (_, source, expected) => {
    using dir = tempDir("threads-compiled-sizes", { "main.ts": "// @ts-nocheck\n" + source });
    const executable = join(String(dir), isWindows ? "program.exe" : "program");
    const flags = ["--aot-testing=ShareEverything", "--aot-harden=proof-checks", "--outfile", executable];
    expect(await run(bunExe(), "compile", ...flags, join(String(dir), "main.ts"))).toMatchObject({ exitCode: 0 });
    expect(await run(executable)).toEqual({ stdout: expected + "\n", stderr: "", exitCode: 0 });
  });
});

describe("short cuts of the runtime", () => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-compiled-runtime-paths", {});
    executable = join(String(dir), isWindows ? "program.exe" : "program");
    const fixture = join(import.meta.dir, "compiled-runtime-paths-fixture.js");
    expect(await run(bunExe(), "compile", fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  // One at a time, since the races need the cores.
  test.each([
    "readersMakeLazyProperties",
    "ownerLocksWhileArrayIsTaken",
    "structuresAreFiledAndFound",
    "structuresAreFoundInOutgrownTable",
  ])("%s", async name => {
    expect(await run(executable, name)).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
  });
});
