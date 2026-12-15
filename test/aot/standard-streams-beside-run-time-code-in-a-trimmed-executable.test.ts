// A program that only writes to process.stdout gets a light stream, which needs nothing of node:fs. Where code comes in at run time, the whole stream is made, and --trim has to keep
// what that needs: the program names process.stdout, and never hears of node:fs.
import { describe, expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { canTrim } from "../bundler/compile-trim-features";
import { slot, unsupported } from "./harness/commands";
import { test } from "./harness/default-timeout";
import { withoutDebugInformation } from "./harness/without-debug-information";

const streams: Record<string, string> = {
  "process.stdout.write": `process.stdout.write("out\\n");`,
  "process.stdout.write with a callback": `process.stdout.write("out\\n", () => console.log("written"));`,
  "process.stdout in a constant": `const out = process.stdout;\nout.write("out\\n");`,
  "process.stdout.fd": `console.log(process.stdout.fd, process.stdout.isTTY);`,
  "process.stderr.write": `process.stderr.write("err\\n");`,
  "process.stderr taken out of process": `const { stderr } = process;\nstderr.write("err\\n");`,
  "process.stdout.write and node:fs": `import { existsSync } from "node:fs";\nprocess.stdout.write(existsSync("/") + "\\n");`,
  "process.stdin.fd": `console.log(process.stdin.fd, process.stdin.isTTY);`,
};
const codeFromRunTime: Record<string, string> = {
  "new Function": `Function("return 1")();`,
  "eval": `eval("1");`,
  "an indirect eval": `(0, eval)("1");`,
  "import() of a name from run time": `if (process.argv[2]) await import(process.argv[2]);`,
};

async function run(cmd: string[], cwd: string) {
  await using child = Bun.spawn({
    cmd,
    cwd,
    env: { ...bunEnv, NO_COLOR: "1" },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: 90_000,
    killSignal: "SIGKILL",
  });
  const [stdout, stderr, exitCode] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
  return { stdout, stderr, exitCode };
}

// Every stream beside one kind of code, and one stream beside every other kind.
const [firstStream] = Object.keys(streams);
const [firstCode, ...otherCode] = Object.keys(codeFromRunTime);
const cases = [
  ...Object.keys(streams).map(stream => [stream, firstCode]),
  ...otherCode.map(code => [firstStream, code]),
];

(!canTrim || unsupported ? describe.skip : describe)("a trimmed executable", () => {
  test.concurrent.each(cases)("uses %s beside %s", (stream, code) =>
    slot(async () => {
      using dir = tempDir("standard-streams-beside-run-time-code", {
        "program.mjs": `${streams[stream]}\n${codeFromRunTime[code]}\n`,
      });
      const cwd = String(dir);
      const build = await run(
        [
          bunExe(),
          "build",
          "--compile",
          ...withoutDebugInformation,
          "--aot",
          "--trim",
          "program.mjs",
          "--outfile",
          "program",
        ],
        cwd,
      );
      expect(build).toMatchObject({ exitCode: 0 });
      const trimmed = await run([join(cwd, isWindows ? "program.exe" : "program")], cwd);
      expect(trimmed).toEqual(await run([bunExe(), "program.mjs"], cwd));
      expect(trimmed.exitCode).toBe(0);
    }),
  );
});
