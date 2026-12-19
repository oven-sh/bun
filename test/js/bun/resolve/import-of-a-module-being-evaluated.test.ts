import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";

// While a module is being evaluated, it calls require() of "c.mjs", and that one calls import() of a module that isn't
// done. The output is the one of Node.js, where the modules get `require` from `createRequire()`. The lines of `settled`
// come behind the others, in any order.
const cases: Record<
  string,
  { files: Record<string, string>; evaluated: string[]; settled: string[]; differsInBundle?: string }
> = {
  "a module alone": {
    files: {
      "main.mjs": `import "./b.mjs"; console.log("main");`,
      "b.mjs": `require("./c.mjs"); export const b = "b"; console.log("run b");`,
      "c.mjs": `import("./b.mjs").then(m => console.log("got b", m.b)); console.log("run c");`,
    },
    evaluated: ["run c", "run b", "main"],
    settled: ["got b b"],
  },
  "a cycle": {
    files: {
      "main.mjs": `import "./a.mjs"; console.log("main");`,
      "a.mjs": `import "./b.mjs"; export const a = "a"; console.log("run a");`,
      "b.mjs": `import "./r.mjs"; export { a } from "./a.mjs"; console.log("run b");`,
      "r.mjs": `require("./c.mjs"); export {}; console.log("run r");`,
      "c.mjs": `import("./b.mjs").then(m => console.log("got b", m.a)); console.log("run c");`,
    },
    evaluated: ["run c", "run r", "run b", "run a", "main"],
    settled: ["got b a"],
  },
  "a cycle with top-level awaits": {
    files: {
      "main.mjs": `import "./a.mjs"; console.log("main");`,
      "a.mjs": `import "./b.mjs"; await new Promise(resolve => setTimeout(resolve, 5)); export const a = "a"; console.log("run a");`,
      "b.mjs": `import "./w.mjs"; export { a } from "./a.mjs"; console.log("run b");`,
      "w.mjs": `import "./r.mjs"; import "./a.mjs"; await 0; console.log("run w");`,
      "r.mjs": `require("./c.mjs"); export {}; console.log("run r");`,
      "c.mjs": `import("./b.mjs").then(m => console.log("got b", m.a)); console.log("run c");`,
    },
    evaluated: ["run c", "run r", "run w", "run b", "run a", "main"],
    settled: ["got b a"],
    differsInBundle: "a bundle runs the modules of a cycle as functions, and import() waits for the one function",
  },
  "a module that throws": {
    files: {
      "main.mjs": `import("./b.mjs").catch(e => console.log("b failed", e.message));`,
      "b.mjs": `require("./c.mjs"); export {}; console.log("run b"); throw new Error("from b");`,
      "c.mjs": `import("./b.mjs").then(() => console.log("got b"), e => console.log("failed b", e.message)); console.log("run c");`,
    },
    evaluated: ["run c", "run b"],
    settled: ["b failed from b", "failed b from b"],
  },
  "a cycle that throws": {
    files: {
      "main.mjs": `import("./a.mjs").catch(e => console.log("a failed", e.message));`,
      "a.mjs": `import "./b.mjs"; console.log("run a"); throw new Error("from a");`,
      "b.mjs": `import "./r.mjs"; import "./a.mjs"; console.log("run b");`,
      "r.mjs": `require("./c.mjs"); export {}; console.log("run r");`,
      "c.mjs": `import("./b.mjs").then(() => console.log("got b"), e => console.log("failed b", e.message)); console.log("run c");`,
    },
    evaluated: ["run c", "run r", "run b", "run a"],
    settled: ["a failed from a", "failed b from a"],
    differsInBundle: "as above",
  },
  "a cycle with a top-level await that throws": {
    files: {
      "main.mjs": `import("./a.mjs").catch(e => console.log("a failed", e.message));`,
      "a.mjs": `import "./b.mjs"; console.log("run a"); throw new Error("from a");`,
      "b.mjs": `import "./w.mjs"; import "./a.mjs"; console.log("run b");`,
      "w.mjs": `import "./r.mjs"; await 0; console.log("run w");`,
      "r.mjs": `require("./c.mjs"); export {}; console.log("run r");`,
      "c.mjs": `import("./b.mjs").then(() => console.log("got b"), e => console.log("failed b", e.message)); console.log("run c");`,
    },
    evaluated: ["run c", "run r", "run w", "run b", "run a"],
    settled: ["a failed from a", "failed b from a"],
    differsInBundle: "as above",
  },
  "several modules of a cycle below the entry point": {
    files: {
      "main.mjs": `import "./a.mjs"; import "./z.mjs"; console.log("main");`,
      "z.mjs": `console.log("run z");`,
      "a.mjs": `import "./b.mjs"; console.log("run a");`,
      "b.mjs": `import "./x.mjs"; import "./w.mjs"; console.log("run b");`,
      "x.mjs": `import "./r.mjs"; import "./b.mjs"; console.log("run x");`,
      "w.mjs": `await 0; console.log("run w");`,
      "r.mjs": `require("./c.mjs"); export {}; console.log("run r");`,
      "c.mjs": ["x", "b", "r", "a", "main"]
        .map(it => `import("./${it}.mjs").then(() => console.log("got", "${it}"));`)
        .concat(`console.log("run c");`)
        .join("\n"),
    },
    evaluated: ["run c", "run r", "run x", "run z", "run w", "run b", "run a", "main"],
    settled: ["got a", "got b", "got main", "got r", "got x"],
    differsInBundle: "as above",
  },
};

async function run(cmd: string[], cwd: string) {
  await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { lines: stdout.trim().split("\n"), stderr, exitCode };
}

async function runProgram(cmd: string[], cwd: string, countOfEvaluated: number) {
  const { lines, ...rest } = await run(cmd, cwd);
  return { evaluated: lines.slice(0, countOfEvaluated), settled: lines.slice(countOfEvaluated).sort(), ...rest };
}

describe.concurrent("import() of a module that is being evaluated settles once its cycle is done", () => {
  for (const [name, { files, evaluated, settled, differsInBundle }] of Object.entries(cases)) {
    const expected = { evaluated, settled, stderr: "", exitCode: 0 };
    test(name, async () => {
      using dir = tempDir("import-while-evaluating", files);
      expect(await runProgram([bunExe(), "main.mjs"], String(dir), evaluated.length)).toEqual(expected);
    });

    for (const flags of [["--compile"], ["--compile", "--aot"]]) {
      if (differsInBundle && flags.length === 1) continue;
      test(`${name}, ${flags.join(" ")}`, async () => {
        using dir = tempDir("import-while-evaluating", files);
        const outfile = join(String(dir), isWindows ? "program.exe" : "program");
        const built = await run([bunExe(), "build", ...flags, "./main.mjs", "--outfile", outfile], String(dir));
        expect(built.exitCode, built.stderr).toBe(0);
        expect(await runProgram([outfile], String(dir), evaluated.length)).toEqual(expected);
      }, 60_000);
    }
  }
});
