import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { mkfifo } from "mkfifo";
import { closeSync, constants, linkSync, openSync, readdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";

const { O_NONBLOCK, O_WRONLY } = constants;

// A build makes its temporary file and then opens the executable that it copies: here a pipe, so it waits for a writer.
const build = `Bun.build({
  entrypoints: ["./entry.ts"],
  compile: { outfile: "./out/app", executablePath: "./template" },
})`;
const files = {
  "entry.ts": `console.log("new");`,
  "build.ts": `await ${build};`,
  "build-with-listeners.ts": `
    const running = setInterval(() => {}, 1000);
    for (const signal of ["SIGINT", "SIGTERM"]) {
      process.on(signal, () => {
        console.log("heard", signal);
        clearInterval(running);
      });
    }
    await ${build}.catch(() => {});
  `,
  "out/app": "old",
};
const command = ["build", "--compile", "--compile-executable-path=./template", "--outfile=./out/app", "./entry.ts"];

function makeFolder() {
  const dir = tempDir("compile-interrupted", files);
  mkfifo(join(String(dir), "template"));
  return dir;
}

async function waitForTemporaryFile(cwd: string, child: Bun.Subprocess) {
  while (child.exitCode === null && child.signalCode === null) {
    const names = readdirSync(cwd, { recursive: true }) as string[];
    const temporary = names.find(name => name.endsWith(".bun-build"));
    if (temporary) return temporary;
    await Bun.sleep(1);
  }
}

async function openForWriting(pipe: string, child: Bun.Subprocess) {
  while (child.exitCode === null && child.signalCode === null) {
    try {
      return openSync(pipe, O_WRONLY | O_NONBLOCK);
    } catch (error) {
      // Nobody reads it yet.
      if ((error as NodeJS.ErrnoException).code !== "ENXIO") throw error;
    }
    await Bun.sleep(1);
  }
}

// On Windows a process can't send these signals to another.
describe.skipIf(isWindows).each(["SIGINT", "SIGTERM"] as const)("%s while an executable is written", signal => {
  test.concurrent.each([
    ["bun build --compile", command],
    ["Bun.build", ["build.ts"]],
  ])("ends %s, which leaves no temporary file", async (_, args) => {
    using dir = makeFolder();
    const cwd = String(dir);
    await using child = Bun.spawn({ cmd: [bunExe(), ...args], cwd, env: bunEnv, stdout: "ignore", stderr: "pipe" });
    expect(await waitForTemporaryFile(cwd, child)).toStartWith("out/");
    child.kill(signal);
    const [stderr] = await Promise.all([child.stderr.text(), child.exited]);
    expect({ stderr, signal: child.signalCode, names: readdirSync(join(cwd, "out")) }).toEqual({
      stderr: "",
      signal,
      names: ["app"],
    });
    expect(readFileSync(join(cwd, "out/app"), "utf8")).toBe("old");
  });

  test.concurrent("leaves the program's own listener in place", async () => {
    using dir = makeFolder();
    const cwd = String(dir);
    const pipe = join(cwd, "pipe");
    linkSync(join(cwd, "template"), pipe);
    await using child = Bun.spawn({
      cmd: [bunExe(), "build-with-listeners.ts"],
      cwd,
      env: bunEnv,
      stdout: "pipe",
      stderr: "ignore",
      killSignal: "SIGKILL",
    });
    await waitForTemporaryFile(cwd, child);
    let writer = await openForWriting(pipe, child);
    child.kill(signal);
    // The build goes on with something that isn't an executable.
    renameSync(join(cwd, "entry.ts"), join(cwd, "template"));
    // A build for macOS opens the template again, and may have found the pipe just ahead of the rename.
    for (; writer !== undefined; writer = await openForWriting(pipe, child)) {
      closeSync(writer);
      await Bun.sleep(1);
    }
    const [stdout, exitCode] = await Promise.all([child.stdout.text(), child.exited]);
    expect({ stdout, exitCode, names: readdirSync(join(cwd, "out")) }).toEqual({
      stdout: `heard ${signal}\n`,
      exitCode: 0,
      names: ["app"],
    });
  });
});

test.skipIf(isWindows)("Ctrl+C in a terminal while an executable is written", async () => {
  using dir = makeFolder();
  const cwd = String(dir);
  await using child = Bun.spawn({ cmd: [bunExe(), ...command], cwd, env: bunEnv, terminal: { cols: 80, rows: 24 } });
  expect(await waitForTemporaryFile(cwd, child)).toStartWith("out/");
  child.terminal!.write("\x03");
  await child.exited;
  expect({ signal: child.signalCode, names: readdirSync(join(cwd, "out")) }).toEqual({
    signal: "SIGINT",
    names: ["app"],
  });
});

// Another process in the build's console raises the Ctrl+C. A build that ends before the Ctrl+C reaches it shows nothing, so
// there are a few attempts, and the large file makes each take longer.
test.skipIf(!isWindows)(
  "Ctrl+C in Windows' console while an executable is written",
  async () => {
    using dir = tempDir("compile-interrupted", {
      "entry.ts": `import large from "./large.bin" with { type: "file" };\nconsole.log(large);`,
      "large.bin": Buffer.alloc(64 * 1024 * 1024, "x"),
      "out/app.exe": "old",
      "interrupt.ts": `
        import { dlopen } from "bun:ffi";
        import { readdirSync, readFileSync, writeFileSync } from "node:fs";

        const kernel32 = dlopen("kernel32.dll", {
          GenerateConsoleCtrlEvent: { args: ["u32", "u32"], returns: "i32" },
          SetConsoleCtrlHandler: { args: ["ptr", "i32"], returns: "i32" },
        });
        // CI starts the tests with Ctrl+C ignored, which every process that they start inherits.
        kernel32.symbols.SetConsoleCtrlHandler(null, 0);
        const CTRL_C_EVENT = 0;
        const STATUS_CONTROL_C_EXIT = 0xc000013a;
        process.on("SIGINT", () => {});
        const hasTemporaryFile = () => readdirSync("out").some(name => name.endsWith(".bun-build"));
        const exitCodes = [];
        let namesAfterInterruption = "no build was interrupted before it ended";
        while (exitCodes.length < 8) {
          const child = Bun.spawn({
            cmd: [process.execPath, "build", "--compile", "--outfile=./out/app.exe", "./entry.ts"],
            stdio: ["inherit", "inherit", "inherit"],
          });
          while (child.exitCode === null && !hasTemporaryFile()) await Bun.sleep(1);
          if (child.exitCode === null) kernel32.symbols.GenerateConsoleCtrlEvent(CTRL_C_EVENT, 0);
          const exitCode = await child.exited;
          exitCodes.push(exitCode);
          const isOld = readFileSync("out/app.exe").equals(Buffer.from("old"));
          if (isOld && (exitCode & 0xff) === (STATUS_CONTROL_C_EXIT & 0xff)) {
            namesAfterInterruption = readdirSync("out");
            break;
          }
          writeFileSync("out/app.exe", "old");
        }
        writeFileSync("result.json", JSON.stringify({ exitCodes, namesAfterInterruption }));
        process.exit();
      `,
    });
    const cwd = String(dir);
    await using child = Bun.spawn({
      cmd: [bunExe(), "interrupt.ts"],
      cwd,
      env: bunEnv,
      terminal: { cols: 80, rows: 24 },
    });
    await child.exited;
    expect(await Bun.file(join(cwd, "result.json")).json()).toEqual({
      exitCodes: expect.any(Array),
      namesAfterInterruption: ["app.exe"],
    });
  },
  60_000,
);
