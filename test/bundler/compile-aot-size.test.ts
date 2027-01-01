import { readTrimTable } from "bun:internal-for-testing";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isGlibc, isLinux, isWindows } from "harness";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawned, unsupported } from "../aot/harness/commands";
import { canTrim, featureNamed, getMappedSegments, model, tempDirForAotBuilds } from "./compile-trim-features";

// An AOT-compiled program never runs the CLI or the JIT, so --aot removes the code that only those two need.
const removedByAot = new Set(
  model.features.filter(each => each.enteredFrom === "command-line" || each.name === "JIT").map(each => each.index),
);

function measureFeature(name: string) {
  const { index } = model.features.find(each => each.name === featureNamed(name))!;
  const table = readTrimTable(bunExe());
  let totalBytes = 0;
  let removedBytes = 0;
  for (const { start, end, set } of table.ranges) {
    const users = table.sets[set]!;
    if (!users.includes(index)) continue;
    totalBytes += end - start;
    if (users.every(user => removedByAot.has(user))) removedBytes += end - start;
  }
  return { totalBytes, removedBytes };
}

const toolStrings: Record<string, string[]> = {
  "type checker": [
    "lib.es2015.promise.d.ts",
    "lib.webworker.importscripts.d.ts",
    "a conditional type saved its check type",
  ],
  "type checker's parser": [
    "A rest parameter must be last in a parameter list",
    "Type parameters cannot appear on a constructor declaration",
    "Line terminator not permitted before arrow",
  ],
  "linter": ["Unexpected any. Specify a different type."],
  "package manager": ["lockfile had changes, but lockfile is frozen"],
  "options of bun test": ["--shard count must be greater than 0", "--retry cannot be used with --rerun-each"],
  "compiler": ["RequiredPassLeftOperation", "1234567890123"],
};
const allToolStrings = Object.entries(toolStrings).flatMap(([tool, strings]) =>
  strings.map(each => `${tool}: ${each}`),
);
const findToolStrings = (file: Buffer) =>
  allToolStrings.filter(each => file.includes(each.slice(each.indexOf(": ") + 2)));

// Keys that ICU's date, number and currency formatters look up in its data.
const formatterStrings = ["dayPeriod/format/abbreviated", "CurrencyPlurals", "currencySpacing", "CurrencyUnitPatterns"];

// What the engine calls the doors through which the host lays, runs and ends a mock, where it counts what they do: MockDoor in AOTModules.cpp.
// Only `bun:test` lays a mock. A door that a program without it keeps is reached by a way that the feature Test does not own, and all that stands behind the door with it:
// `bun scripts/build/trim/why.ts <retained.txt> '[Mm]ock'` names the way.
const mockStrings = ["the mock call", "deferMock, asks again", "setMock, none", "the loader fetches it"];

const madeByIntl: Record<string, string> = {
  "Intl.Collator": `new Intl.Collator("en-US").compare("a", "b")`,
  "Intl.DateTimeFormat": `new Intl.DateTimeFormat("en-US", { timeZone: "UTC" }).formatRange(0, 86400000 * 40)`,
  "Intl.DisplayNames": `new Intl.DisplayNames("en-US", { type: "region" }).of("US")`,
  "Intl.DurationFormat": `new Intl.DurationFormat("en-US").format({ hours: 1 })`,
  "Intl.ListFormat": `new Intl.ListFormat("en-US").format(["a", "b"])`,
  "Intl.Locale": `new Intl.Locale("en-US").language`,
  "Intl.NumberFormat": `new Intl.NumberFormat("en-US").format(1234.5)`,
  "Intl.PluralRules": `new Intl.PluralRules("en-US").select(1)`,
  "Intl.RelativeTimeFormat": `new Intl.RelativeTimeFormat("en-US").format(-1, "day")`,
  "Intl.Segmenter": `[...new Intl.Segmenter("en-US").segment("a b")].length`,
};
const makeAndCollect = (expression: string) => `
  let last: unknown;
  for (let round = 0; round < 4; round++) {
    for (let i = 0; i < 300; i++) last = ${expression};
    Bun.gc(true);
  }
  console.log(String(last));
`;

const countMappedBytes = (file: Buffer) => getMappedSegments(file).reduce((sum, segment) => sum + segment.length, 0);

// What an executable maps whatever its program is, on Linux x64 with glibc. These bounds only go down.
// One exception: the engine of WebKit e8f704815e94 has 167,808 bytes more that a trimmed executable keeps, and the second bound went up with it.
// Restated once with oven-sh/bun#47605, to 68,980,000 and 26,400,000, and back where they stood before it: an executable no longer keeps the run-time operations that its image
// does not list, and measures 67,894,605 and 25,427,277.
// Restated once with oven-sh/bun#48120: the second measured 25,880,776.
// And once with oven-sh/bun#48436: it measured 25,966,728. A trimmed executable still keeps 307 KB for mocks, to be removed next.
// Both restated with oven-sh/bun#48478: they measured 68,536,578 and 26,028,290.
// A second exception: the engine of WebKit 8156ba68efab has 417,496 bytes more that an executable keeps, 376,536 of them in a trimmed one, and both bounds
// went up by that. Before oven-sh/bun#48478 they measured 68,847,648 and 26,351,648 with it, against 68,430,152 and 25,975,112 with the engine before it.
// Both restated with oven-sh/WebKit#1036: they measured 69,803,456 and 27,164,096.
// The first went up by 260,000 with oven-sh/bun#49771: it measured 70,170,933 with zip, against 69,908,867 without.
// A third exception: the engine of WebKit 21abe0163801 (oven-sh/WebKit#1234). At its commit 0dc4110ba2 CI measured 71,453,020 and 19,433,820, against 70,371,648 and
// 19,339,584 with the engine before it. The first bound is that and 346,980 of room for the commits behind 0dc4110ba2, which CI had not measured when this was set: with
// them, and with what main got in the meantime, all of Bun is 234,112 bytes larger in a local link.
const mostMappedBytes: Record<string, number> = { "": 71_800_000, "--trim": 27_340_000 };
// The bytes of the feature ImageCompiler in the trim table: about 22.50 MB when this was set, with about the 250 KB of room it had before.
// Restated once, where the compiler was merged: it measured 23,647,988.
// And once with oven-sh/bun#47605, from what CI measured there and 1%: 23,755,040.
// And with oven-sh/bun#48478, from 24,324,717 and 1%.
// And with oven-sh/WebKit#1036, from 26,919,547 and 1%.
// And with oven-sh/WebKit#1040, from 29,515,694, with the room it had.
// And behind oven-sh/bun#48714, from 30,813,843.
// And with oven-sh/WebKit#1083, from 30,906,666, against 30,888,250 with the engine before it.
// And with the engine of WebKit 0c44a1d1abad (oven-sh/WebKit#1099), from 30,942,992, against 30,912,374 with the engine before it.
// And with oven-sh/bun#50217, from 30,979,223 against 30,974,665 for main, both in local links, which are larger than those of CI.
// And with oven-sh/WebKit#1146, from 31,026,490 in front of #50217.
// And with oven-sh/WebKit#1147, from 31,064,593.
// And with oven-sh/WebKit#1160, to 31,101,760 before its last commits.
// And with oven-sh/WebKit#1161, from 31,160,744.
// And with the engine of WebKit fc50d56f0c92 (oven-sh/WebKit#1164), from 31,215,596, against 31,187,091 with the engine before it.
// And with oven-sh/WebKit#1174, from 31,718,404 in a local link, against 31,015,248 with main: the last commits of #1174 are not in it.
// And with oven-sh/WebKit#1189, from 31,820,947 in a local link, rounded up to the next 10,000.
// And with the engine of WebKit 21abe0163801 (oven-sh/WebKit#1234), from 32,506,438 that CI measured at its commit 0dc4110ba2 and 1%, against 31,763,242 with the engine
// before it. The commits behind 0dc4110ba2 are not in that number.
const mostBytesOfCompiler = 32_840_000;

const importsItsArguments = `
  import { join } from "node:path";
  for (const name of process.argv.slice(2)) {
    console.log(name + ":", ...(await import(join(process.cwd(), name))).output);
  }
`;

const filesOnDisk = {
  "plain.ts": `export const output: string[] = ["loaded"];`,
};

describe.skipIf(!canTrim)("bun build --compile --aot", () => {
  test.each([
    ["Check", 0.85],
    ["Lint", 0.85],
    ["Fmt", 0.85],
    ["ImageCompiler", 0.85],
    ["Tools", 0.65],
    ["AotCompiler", 0.65],
  ])("removes most of %s", (feature, minimumShare) => {
    const { totalBytes, removedBytes } = measureFeature(feature);
    expect(totalBytes).toBeGreaterThan(0);
    expect(removedBytes / totalBytes).toBeGreaterThanOrEqual(minimumShare);
  });

  test.skipIf(!isGlibc || process.arch !== "x64")("the compiler takes no more bytes of Bun than it did", () => {
    const { totalBytes } = measureFeature("ImageCompiler");
    console.log("the compiler takes", totalBytes, "bytes");
    expect(totalBytes).toBeLessThanOrEqual(mostBytesOfCompiler);
  });

  test("the compiler keeps nothing of Intl", () => {
    const compiler = model.features.find(each => each.name === featureNamed("ImageCompiler"))!.index;
    const intl = new Set(model.features.filter(each => each.name.startsWith("Intl")).map(each => each.index));
    expect(intl.size).toBeGreaterThan(0);
    const table = readTrimTable(bunExe());
    let sharedBytes = 0;
    for (const { start, end, set } of table.ranges) {
      const users = table.sets[set]!;
      const usersAtRunTime = users.filter(user => !removedByAot.has(user));
      if (users.includes(compiler) && usersAtRunTime.length > 0 && usersAtRunTime.every(user => intl.has(user)))
        sharedBytes += end - start;
    }
    console.log("the compiler and Intl share", sharedBytes, "bytes");
    expect(sharedBytes).toBeLessThan(16_384);
  });

  // A program that names `bun:test` keeps it. One call from there into a reader of the compiler's tables keeps the tables in its executable.
  test("the test runner keeps nothing of the compiler", () => {
    const compiler = model.features.find(each => each.name === featureNamed("ImageCompiler"))!.index;
    const runner = model.features.find(each => each.name === featureNamed("Test"))!.index;
    const table = readTrimTable(bunExe());
    let sharedBytes = 0;
    for (const { start, end, set } of table.ranges) {
      const users = table.sets[set]!;
      const usersAtRunTime = users.filter(user => !removedByAot.has(user));
      if (users.includes(compiler) && usersAtRunTime.length > 0 && usersAtRunTime.every(user => user === runner))
        sharedBytes += end - start;
    }
    console.log("the compiler and the test runner share", sharedBytes, "bytes");
    expect(sharedBytes).toBeLessThan(16_384);
  });

  test.skipIf(!isGlibc || process.arch !== "x64")("every range of code of a page or more can be cut", () => {
    const onlyFilled = readTrimTable(bunExe()).ranges.filter(each => each.isCode && !each.canBeCut);
    expect(onlyFilled.filter(each => each.end - each.start >= 4096)).toEqual([]);
  });

  describe.skipIf(!!unsupported).each([[[] as string[]], [["--trim"]]])("with %j", flags => {
    async function build(cwd: string, name: string, moreFlags: string[] = []) {
      const cmd = [bunExe(), "build", "--compile", "--aot", ...flags, ...moreFlags, `${name}.ts`, "--outfile", name];
      const { stderr, exitCode } = await spawned(cmd, cwd, bunEnv);
      expect(stderr).not.toMatch(/^error\b/m);
      expect(exitCode).toBe(0);
      return join(cwd, name + (isWindows ? ".exe" : ""));
    }

    test("hello world contains no strings from the CLI tools", async () => {
      using dir = tempDirForAotBuilds("compile-aot-size", { "hello.ts": `console.log("hello world");` });
      const hello = await build(String(dir), "hello");
      expect(await spawned([hello], String(dir), bunEnv)).toMatchObject({ stdout: "hello world\n", exitCode: 0 });
      const bun = readFileSync(bunExe());
      const executable = readFileSync(hello);
      expect(findToolStrings(bun)).toEqual(allToolStrings);
      expect(findToolStrings(executable)).toEqual([]);
      if (isLinux) expect(countMappedBytes(executable) / countMappedBytes(bun)).toBeLessThan(0.53);
    }, 600_000);

    test.skipIf(!isGlibc || process.arch !== "x64" || flags.length === 0)(
      "hello world contains no strings from ICU's formatters",
      async () => {
        using dir = tempDirForAotBuilds("compile-aot-size", { "hello.ts": `console.log("hello world");` });
        const executable = readFileSync(await build(String(dir), "hello"));
        const bun = readFileSync(bunExe());
        expect(formatterStrings.filter(each => bun.includes(each))).toEqual(formatterStrings);
        expect(formatterStrings.filter(each => executable.includes(each))).toEqual([]);
      },
      600_000,
    );

    test.skipIf(!isGlibc || process.arch !== "x64" || flags.length === 0)(
      "structured clone stays for the output of a Worker's threads, and not for hello world",
      async () => {
        using dir = tempDirForAotBuilds("compile-aot-size", {
          "hello.ts": `console.log("hello world");`,
          "main.ts": `import { Worker } from "node:worker_threads"; new Worker(new URL("./worker.ts", import.meta.url));`,
          "worker.ts": `const { stdout } = process; stdout.write("a"); new Thread(() => stdout.write("b")).join();`,
        });
        const [hello, main] = [await build(String(dir), "hello"), await build(String(dir), "main")];
        expect(await spawned([main], String(dir), bunEnv)).toMatchObject({ stdout: "ab", exitCode: 0 });
        const text = "Cannot transfer object marked as untransferable";
        expect([hello, main].map(each => readFileSync(each).includes(text))).toEqual([false, true]);
      },
      600_000,
    );

    test("a Thread loads the modules of a program that resolves no files", async () => {
      using dir = tempDirForAotBuilds("compile-aot-size", {
        "main.ts": `
          const load = async () => (await import("./waits.mjs")).value + require("./common.cjs").value;
          console.log(await new Thread(load).asyncJoin());`,
        "waits.mjs": `export const value = await 3;`,
        "common.cjs": `exports.value = 4;`,
      });
      const main = await build(String(dir), "main");
      expect(await spawned([main], String(dir), bunEnv)).toMatchObject({ stdout: "7\n", exitCode: 0 });
    }, 600_000);

    test.skipIf(!isGlibc || process.arch !== "x64")(
      "hello world contains no strings from the mocks",
      async () => {
        using dir = tempDirForAotBuilds("compile-aot-size", { "hello.ts": `console.log("hello world");` });
        const executable = readFileSync(await build(String(dir), "hello"));
        const bun = readFileSync(bunExe());
        expect(mockStrings.filter(each => bun.includes(each))).toEqual(mockStrings);
        expect(mockStrings.filter(each => executable.includes(each))).toEqual([]);
      },
      600_000,
    );

    test("a program that formats from patterns contains no strings from the CLI tools", async () => {
      using dir = tempDirForAotBuilds("compile-aot-size", {
        "program.ts": `
          const dates = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
          console.log(dates.format(0), (1234.5).toLocaleString("en-US"), new Date(0).toLocaleTimeString("de-DE", { timeZone: "UTC" }));
        `,
      });
      const program = await build(String(dir), "program");
      expect(await spawned([program], String(dir), bunEnv)).toMatchObject({
        stdout: "Jan 1, 1970 1,234.5 00:00:00\n",
        exitCode: 0,
      });
      expect(findToolStrings(readFileSync(program))).toEqual([]);
    }, 600_000);

    test.each(Object.entries(madeByIntl))(
      "objects of %s are collected",
      async (_, expression) => {
        using dir = tempDirForAotBuilds("compile-aot-size", { "program.ts": makeAndCollect(expression) });
        const program = await build(String(dir), "program");
        const plain = await spawned([bunExe(), "run", "program.ts"], String(dir), bunEnv);
        expect(plain).toMatchObject({ exitCode: 0 });
        expect(await spawned([program], String(dir), bunEnv)).toMatchObject({ stdout: plain.stdout, exitCode: 0 });
      },
      600_000,
    );

    test.skipIf(!isGlibc || process.arch !== "x64")(
      "hello world maps no more bytes than it did",
      async () => {
        using dir = tempDirForAotBuilds("compile-aot-size", { "hello.ts": `console.log("hello world");` });
        const mappedBytes = countMappedBytes(readFileSync(await build(String(dir), "hello")));
        console.log(["hello world", ...flags, "maps", mappedBytes, "bytes"].join(" "));
        expect(mappedBytes).toBeLessThanOrEqual(mostMappedBytes[flags.join(" ")]!);
      },
      600_000,
    );

    test("loads a TypeScript file imported at run time", async () => {
      using dir = tempDirForAotBuilds("compile-aot-size", { "program.ts": importsItsArguments, "cwd/empty": "" });
      const cwd = join(String(dir), "cwd");
      const program = await build(String(dir), "program", ["--aot-allow-code-from-disk"]);
      for (const [name, text] of Object.entries(filesOnDisk)) writeFileSync(join(cwd, name), text);
      const { stdout, exitCode } = await spawned([program, ...Object.keys(filesOnDisk)], cwd, bunEnv);
      expect(stdout).toBe("plain.ts: loaded\n");
      expect(exitCode).toBe(0);
    }, 600_000);
  });
});
