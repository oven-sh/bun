import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { unsupported } from "../aot/harness/compiler";

const TIMEOUT = 120_000;

const program = {
  "main.ts": `
    import { fork } from "node:child_process";

    if (process.env.IS_CHILD) {
      console.log("the program again:", process.argv.slice(2).join(" "));
      process.exit(3);
    }
    function start(path: string) {
      return new Promise<void>(resolve => {
        const child = fork(path, ["one", "two"], { env: { ...process.env, IS_CHILD: "1" } });
        child.on("message", message => console.log(path, "says", JSON.stringify(message)));
        child.on("close", code => {
          console.log(path, "ends with", code);
          resolve();
        });
      });
    }
    for (const path of process.argv.slice(2)) await start(path === "own" ? process.argv[1] : path);
  `,
  "held.ts": `
    process.send!({ held: process.argv.slice(2) }, () => process.disconnect());
  `,
};

// `fork()` of a file started the program itself again.
describe.concurrent.each(unsupported ? [[]] : [[], ["--aot"]])("fork() in an executable %p", (...flags: string[]) => {
  async function run(files: Record<string, string>, args: string[]) {
    using source = tempDir("compile-fork", program);
    using elsewhere = tempDir("compile-fork-elsewhere", files);
    const executable = join(String(elsewhere), isWindows ? "app.exe" : "app");
    await using build = Bun.spawn({
      cmd: [bunExe(), "build", "--compile", ...flags, "./main.ts", "./held.ts", "--outfile", executable],
      cwd: String(source),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [built, warned, code] = await Promise.all([build.stdout.text(), build.stderr.text(), build.exited]);
    if (code !== 0) throw new Error(built + warned);
    await using proc = Bun.spawn({
      cmd: [executable, ...args],
      cwd: String(elsewhere),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { lines: stdout.trim().split(/\r?\n/), stderr, exitCode };
  }

  test(
    "starts a module that the executable holds, a file on disk, or nothing",
    async () => {
      const files = {
        "disk.js": `process.send({ disk: process.argv.slice(2) }, () => process.disconnect());`,
        "above.js": `
          const { fork } = require("node:child_process");
          fork("./disk.js", ["three"]).on("message", message => process.send(message, () => process.disconnect()));
        `,
      };
      // An executable that is compiled with --aot runs no source text, so no file on disk.
      const onDisk = flags.includes("--aot") ? [] : ["./disk.js", "above", "./missing.js"];
      const { lines, stderr, exitCode } = await run(files, ["./held.ts", ...onDisk, "own"]);
      expect(lines).toEqual([
        `./held.ts says {"held":["one","two"]}`,
        `./held.ts ends with 0`,
        ...(onDisk.length
          ? [
              `./disk.js says {"disk":["one","two"]}`,
              `./disk.js ends with 0`,
              `above says {"disk":["three"]}`,
              `above ends with 0`,
              `./missing.js ends with 1`,
            ]
          : []),
        `the program again: one two`,
        expect.stringMatching(/ ends with 3$/),
      ]);
      if (onDisk.length) expect(stderr).toContain("missing.js");
      expect(exitCode).toBe(0);
    },
    TIMEOUT,
  );
});
