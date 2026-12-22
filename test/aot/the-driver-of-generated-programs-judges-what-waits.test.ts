// test/aot/fuzz/fuzzilli/run-batch.ts builds many programs into one executable. A program that prints something else there than under `bun run` waits for a build of its own, and is judged there.
// A run that ends by its time judges what still waits, however few they are.
//
// The flags of the driver go to the build with --aot alone. `--define MARK=1` makes one of eight programs print something else in that executable and nowhere else.
//
// `this` of a module is `undefined` in the executable and `null` under `bun run`. The driver passes over that difference, and over no other `null` that became `undefined`:
// a generator lays statements into the body of a method as they are, and the `this` of such a method is not the module's.
//
// The two runs spell the text of a function differently, and the driver passes over that. A program that prints the word "function", as `typeof` does, shows no such text.
//
// The driver passes over another name of a class where the program has a literal as a computed key. A row of a list begins like such a key and is none.
//
// A build can stop without naming a program, and then the driver looks for the program by halves. What the compiler says can depend on the company: of two programs that stop it,
// one is reported among many and the other among few. A script stands in for such a compiler. The driver finds both, and the six programs beside them are judged.
//
// Some sources say that each of their programs needs a build of its own, because one of them changes what a build proves of the others. The driver draws such a program for a batch of one and for no other.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { chmodSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { slot, spawned } from "./harness/commands";
import { describe, test } from "./supported";

const plain = (value: number) => `const printValue = console.log;\nprintValue("v", ${value});\nexport {};\n`;
const asksForTheMark = `const printValue = console.log;\n// @ts-ignore\nprintValue("mark", typeof MARK);\nexport {};\n`;
const aNullBecomesUndefinedBesideAMethod = `const printValue = console.log;
class Holder {
  value = 1;
  get() {
return this.value;
  }
}
printValue("held", new Holder().get());
// @ts-ignore
printValue("fault", typeof MARK === "number" ? undefined : null);
export {};
`;
const readsThisOfTheModule = `const printValue = console.log;
const kept: (() => unknown)[] = [];
class Made {
  get at() {
kept.push(() => this);
    return 1;
  }
}
// @ts-ignore
class Derived extends (kept.push(() => this), Made) {}
printValue("at", new Derived().at);
printValue("module", typeof this);
printValue("kept", kept.map(look => typeof look()).join());
export {};
`;
const aNumberChangesBesideAPrintedTypeof = `const printValue = console.log;
function helper() {
  return 1;
}
printValue("kind", typeof helper, helper());
// @ts-ignore
printValue("fault", typeof MARK === "number" ? 2 : 1);
export {};
`;
const printsFunctionSource = `const printValue = console.log;
const record = { method() { return 1; } };
printValue("text", String(record.method));
export {};
`;
const aNameChangesBeside = (line: string) => `const printValue = console.log;
const beside: any = ${line};
// @ts-ignore
printValue("fault", typeof MARK === "number" ? class Two {} : class One {}, typeof beside);
export {};
`;

const stopsTheBuild = (words: string) =>
  `const printValue = console.log;\n// stops the build with the ${words} words\nprintValue("never built");\nexport {};\n`;
/** Bun, but for a build with --aot of a folder that holds a program with such a comment. Among more than four programs the first words win, among fewer the second. */
const aCompilerThatStops = `#!/bin/sh
case " $* " in
*" build "*" --aot "*)
  if grep -q -s "with the first words" programs/* && { [ "$(ls programs | wc -l)" -gt 4 ] || ! grep -q -s "with the second words" programs/*; }; then
    echo "error: internal compiler error (Stage): the first words" >&2
    exit 1
  fi
  if grep -q -s "with the second words" programs/*; then
    echo "error: internal compiler error (Stage): the second words" >&2
    exit 1
  fi
  ;;
esac
exec "${bunExe()}" "$@"
`;

describe("compile/aot/the driver of generated programs", () => {
  test("judges a program that still waits when the time is over", async () => {
    using folder = tempDir("aot-the-driver-judges-what-waits", {
      ...Object.fromEntries(Array.from({ length: 7 }, (_, index) => [`programs/p${index}.ts`, plain(index)])),
      "programs/p7.ts": asksForTheMark,
      "work/.keep": "",
    });
    const within = (name: string) => join(String(folder), name);
    const run = await slot(() =>
      spawned(
        [
          bunExe(),
          join(import.meta.dir, "fuzz", "fuzzilli", "run-batch.ts"),
          ...[
            "--bun",
            bunExe(),
            "--programs",
            within("programs"),
            "--work",
            within("work"),
            "--finds",
            within("finds"),
          ],
          ...["--count", "8", "--group", "1", "--together", "4", "--batches", "0", "--seconds", "1"],
          ...["--milliseconds", "5000"],
          "--flags=--aot-threads=1 --define MARK=1",
        ],
        String(folder),
        bunEnv,
        240_000,
      ),
    );
    expect(run.stdout).toContain(`"taken":8,`);
    expect(run.stdout).toContain(`"same":7,"prints something else beside the others":1`);
    const kept = readdirSync(within("finds")).filter(name => name.startsWith("stdout-"));
    expect(kept).toHaveLength(1);
    const [size] = readdirSync(within(join("finds", kept[0])));
    const report = readFileSync(within(join("finds", kept[0], size, "report.txt")), "utf8");
    expect(report).toContain("compiled: mark number");
    expect(report).toContain("bun run:  mark undefined");
    expect(run.exitCode).toBe(0);
  }, 300_000);

  test("keeps a null that became undefined beside a program that reads `this` of the module, which is undefined on both sides", async () => {
    using folder = tempDir("aot-the-driver-knows-this-of-the-module", {
      "programs/p0.ts": aNullBecomesUndefinedBesideAMethod,
      "programs/p1.ts": readsThisOfTheModule,
      "work/.keep": "",
    });
    const within = (name: string) => join(String(folder), name);
    const run = await slot(() =>
      spawned(
        [
          bunExe(),
          join(import.meta.dir, "fuzz", "fuzzilli", "run-batch.ts"),
          ...[
            "--bun",
            bunExe(),
            "--programs",
            within("programs"),
            "--work",
            within("work"),
            "--finds",
            within("finds"),
          ],
          ...["--count", "2", "--group", "1", "--batches", "1"],
          ...["--milliseconds", "5000"],
          "--flags=--aot-threads=1 --define MARK=1",
        ],
        String(folder),
        bunEnv,
        240_000,
      ),
    );
    expect(run.stdout).toContain(`"taken":2,`);
    expect(run.stdout).toContain(`"same":1`);
    expect(run.stdout).not.toContain("documented difference");
    const kept = readdirSync(within("finds")).filter(name => !/^(?:counters-|index\.txt$)/.test(name));
    expect(kept).toEqual([expect.stringMatching(/^stdout-[0-9a-f]{8}$/)]);
    const [size] = readdirSync(within(join("finds", kept[0])));
    const read = (name: string) => readFileSync(within(join("finds", kept[0], size, name)), "utf8");
    expect(read("report.txt")).toContain("compiled: fault undefined");
    expect(read("report.txt")).toContain("bun run:  fault null");
    expect(read("program.ts")).toBe(aNullBecomesUndefinedBesideAMethod);
    expect(run.exitCode).toBe(0);
  }, 300_000);

  test("ignores function source and keeps other differences where `typeof` says function", async () => {
    using folder = tempDir("aot-the-driver-knows-the-text-of-a-function", {
      "programs/p0.ts": aNumberChangesBesideAPrintedTypeof,
      "programs/p1.ts": printsFunctionSource,
      "work/.keep": "",
    });
    const within = (name: string) => join(String(folder), name);
    const run = await slot(() =>
      spawned(
        [
          bunExe(),
          join(import.meta.dir, "fuzz", "fuzzilli", "run-batch.ts"),
          ...[
            "--bun",
            bunExe(),
            "--programs",
            within("programs"),
            "--work",
            within("work"),
            "--finds",
            within("finds"),
          ],
          ...["--count", "2", "--group", "1", "--batches", "1"],
          ...["--milliseconds", "5000"],
          "--flags=--aot-threads=1 --define MARK=1",
        ],
        String(folder),
        bunEnv,
        240_000,
      ),
    );
    expect(run.stdout).toContain(`"taken":2,`);
    expect(run.stdout).toContain(`"function source":1`);
    const kept = readdirSync(within("finds")).filter(name => !/^(?:counters-|index\.txt$)/.test(name));
    expect(kept).toEqual([expect.stringMatching(/^stdout-[0-9a-f]{8}$/)]);
    const [size] = readdirSync(within(join("finds", kept[0])));
    const read = (name: string) => readFileSync(within(join("finds", kept[0], size, name)), "utf8");
    expect(read("report.txt")).toContain("compiled: fault 2");
    expect(read("report.txt")).toContain("bun run:  fault 1");
    expect(read("program.ts")).toBe(aNumberChangesBesideAPrintedTypeof);
    expect(run.exitCode).toBe(0);
  }, 300_000);

  test("passes over the name of a class beside a literal as a computed key, and not beside a row of a list", async () => {
    const besideARow = aNameChangesBeside(`[\n  ["a", [1][0]!],\n  [1, 2],\n]`);
    using folder = tempDir("aot-the-driver-knows-a-computed-key", {
      "programs/p0.ts": besideARow,
      "programs/p1.ts": aNameChangesBeside(`{\n  ["a, ]"]() {},\n}`),
      "programs/p2.ts": aNameChangesBeside(`{\n  ["ab"[0]]: 1,\n}`),
      "work/.keep": "",
    });
    const within = (name: string) => join(String(folder), name);
    const run = await slot(() =>
      spawned(
        [
          bunExe(),
          join(import.meta.dir, "fuzz", "fuzzilli", "run-batch.ts"),
          ...["--bun", bunExe(), "--programs", within("programs")],
          ...["--work", within("work"), "--finds", within("finds")],
          ...["--count", "3", "--group", "1", "--batches", "1"],
          ...["--milliseconds", "5000"],
          "--flags=--aot-threads=1 --define MARK=1",
        ],
        String(folder),
        bunEnv,
        240_000,
      ),
    );
    expect(run.stdout).toContain(`"taken":3,`);
    expect(run.stdout).toContain(`"documented difference":2`);
    const kept = readdirSync(within("finds")).filter(name => !/^(?:counters-|index\.txt$)/.test(name));
    expect(kept).toEqual([expect.stringMatching(/^stdout-[0-9a-f]{8}$/)]);
    const [size] = readdirSync(within(join("finds", kept[0])));
    expect(readFileSync(within(join("finds", kept[0], size, "program.ts")), "utf8")).toBe(besideARow);
    expect(run.exitCode).toBe(0);
  }, 300_000);

  test.skipIf(process.platform === "win32")(
    "finds two programs that stop a build with words that depend on the company, and judges the rest",
    async () => {
      using folder = tempDir("aot-the-driver-finds-what-stops-a-build", {
        ...Object.fromEntries(Array.from({ length: 8 }, (_, index) => [`programs/p${index}.ts`, plain(index)])),
        "programs/p1.ts": stopsTheBuild("first"),
        "programs/p2.ts": stopsTheBuild("second"),
        "work/.keep": "",
        "stand-in": aCompilerThatStops,
      });
      const within = (name: string) => join(String(folder), name);
      chmodSync(within("stand-in"), 0o755);
      const run = await slot(() =>
        spawned(
          [
            bunExe(),
            join(import.meta.dir, "fuzz", "fuzzilli", "run-batch.ts"),
            ...[
              "--bun",
              within("stand-in"),
              "--programs",
              within("programs"),
              "--work",
              within("work"),
              "--finds",
              within("finds"),
            ],
            ...["--count", "8", "--group", "1", "--batches", "1"],
            ...["--milliseconds", "5000"],
            "--flags=--aot-threads=1",
          ],
          String(folder),
          bunEnv,
          280_000,
        ),
      );
      expect(run.stdout).toContain(`"taken":8,`);
      expect(run.stdout).toContain(`"stopped the build":2,`);
      expect(run.stdout).toContain(`"same":6`);
      const kept = readdirSync(within("finds")).filter(name => !/^(?:counters-|index\.txt$)/.test(name));
      expect(kept).toEqual([
        expect.stringMatching(/^build-stopped-[0-9a-f]{8}$/),
        expect.stringMatching(/^build-stopped-[0-9a-f]{8}$/),
      ]);
      const programs = kept.map(name => {
        const [size] = readdirSync(within(join("finds", name)));
        const read = (file: string) => readFileSync(within(join("finds", name, size, file)), "utf8");
        return `${/the (?:first|second) words/.exec(read("report.txt"))?.[0]}: ${read("program.ts")}`;
      });
      expect(programs.sort()).toEqual([
        `the first words: ${stopsTheBuild("first")}`,
        `the second words: ${stopsTheBuild("second")}`,
      ]);
      expect(run.exitCode).toBe(0);
    },
    300_000,
  );

  test("draws a program that needs a build of its own for no batch of two", async () => {
    using folder = tempDir("aot-the-driver-draws-what-is-built-alone", { "work/.keep": "" });
    const within = (name: string) => join(String(folder), name);
    const run = await slot(() =>
      spawned(
        [
          bunExe(),
          join(import.meta.dir, "fuzz", "fuzzilli", "run-batch.ts"),
          ...["--bun", bunExe(), "--work", within("work"), "--finds", within("finds")],
          ...["--draws", "js", "--families", "100", "--family", "two-roads"],
          ...["--count", "2", "--group", "1", "--batches", "1"],
          "--flags=--aot-threads=1",
        ],
        String(folder),
        bunEnv,
        240_000,
      ),
    );
    expect(run.stderr).toContain("two-roads draws no .js program that can share a build");
    expect(run.exitCode).not.toBe(0);
  }, 300_000);
});
