import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const main = `import * as x from "./file.cjs";\nconsole.log("main", Object.keys(x).join());\nsetTimeout(() => console.log("timer"), 1);\n`;
const file = `console.log("file", require("./outside.cjs").v);\n`;
const outside = (tick: string) =>
  `console.log("outside");\nexports.v = 1;\nprocess.nextTick(() => {\n  ${tick}\n});\n`;

const programs: Record<string, Record<string, string>> = {
  "the tick only logs": { "main.mjs": main, "file.cjs": file, "outside.cjs": outside(`console.log("tick");`) },
  "the tick requires a module": {
    "main.mjs": main,
    "file.cjs": file,
    "outside.cjs": outside(`console.log("tick", Object.keys(require("./module.mjs")).join());`),
    "module.mjs": `console.log("module");\nexport const w = 1;\n`,
  },
  "the main module awaits": {
    "main.mjs": main + `await null;\nconsole.log("main again");\n`,
    "file.cjs": file,
    "outside.cjs": outside(`console.log("tick");`),
  },
  "another file stands in front": {
    "main.mjs": `import "./first.cjs";\n` + main,
    "first.cjs": `console.log("first");\n`,
    "file.cjs": file,
    "outside.cjs": outside(`console.log("tick");`),
  },
  "a module stands between": {
    "main.mjs": `import "./between.mjs";\nconsole.log("main");\n`,
    "between.mjs": main.replace(`"main"`, `"between"`),
    "file.cjs": file,
    "outside.cjs": outside(`console.log("tick");`),
  },
};

for (const [name, files] of Object.entries(programs)) {
  test.concurrent(
    name,
    async () => {
      using dir = tempDir("external-file-that-asks-for-next-tick", files);
      const folder = String(dir);
      const executable = join(folder, isWindows ? "compiled.exe" : "compiled");
      const built = await run(
        [bunExe(), "build", "--compile", "--aot", "--external", "./outside.cjs", "main.mjs", "--outfile", executable],
        folder,
      );
      expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({
        stderr: "",
        exitCode: 0,
      });
      const expected = await run([bunExe(), "main.mjs"], folder);
      await using compiled = Bun.spawn({
        cmd: [executable],
        cwd: folder,
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
        timeout: 30_000,
        killSignal: "SIGKILL",
      });
      const [stdout, stderr, exitCode] = await Promise.all([
        compiled.stdout.text(),
        compiled.stderr.text(),
        compiled.exited,
      ]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: expected.stdout, stderr: "", exitCode: 0 });
      expect(stdout).toContain("timer\n");
    },
    600_000,
  );
}
