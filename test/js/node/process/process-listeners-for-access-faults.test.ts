// The engine stops optimized code of `bun run` by an access fault: that is how worker.terminate() and the timeout of node:vm end a loop. A listener for
// SIGSEGV hears the signals that are sent, and leaves the faults to the engine, or to the report of a crash if the engine doesn't know them.
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isLinux, tempDir } from "harness";
import { join } from "node:path";
import { withoutCoreDump, withoutCrashReport } from "../../../aot/harness/commands";
import { unsupported } from "../../../aot/harness/compiler";
import { compileCommand } from "../../../aot/harness/flags";

// In a build with AddressSanitizer it reports the faults and aborts. It leaves SIGILL and SIGTRAP alone, and nothing reports those there.
const crashReport = isASAN ? "AddressSanitizer" : "oh no: Bun has crashed";
const isReported = (signal: string) => !isASAN || signal === "SIGSEGV" || signal === "SIGFPE";
const endOfCrash = (signal: string) => (isASAN && isReported(signal) ? "SIGABRT" : signal);

const files = {
  "main.mjs": `
    import { once } from "node:events";
    import { Worker } from "node:worker_threads";
    import { act } from "./act.mjs";

    const [action, listeners, place] = process.argv.slice(2);
    const first = () => console.log("first");
    const second = () => console.log("second");
    if (listeners === "once") process.once("SIGSEGV", first);
    if (listeners === "two" || listeners === "removed") process.on("SIGSEGV", first).on("SIGSEGV", second);
    if (listeners === "removed") process.off("SIGSEGV", first).off("SIGSEGV", second);

    async function run() {
      if (place === "main") return act(action);
      const worker = new Worker(new URL("./worker.mjs", import.meta.url), { workerData: action });
      if (action === "terminate") {
        await once(worker, "message");
        await worker.terminate();
        console.log("terminated");
      } else await once(worker, "exit");
    }
    await run();
    if (action === "send") {
      while (listeners === "once" && process.listenerCount("SIGSEGV")) await Bun.sleep(1);
      await run();
      await Bun.sleep(50);
    }
    process.exit(0);
  `,
  "worker.mjs": `
    import { workerData } from "node:worker_threads";
    import { act } from "./act.mjs";
    act(workerData);
  `,
  "act.mjs": `
    import { read } from "bun:ffi";
    import { runInNewContext } from "node:vm";
    import { parentPort } from "node:worker_threads";

    let sum = 0;
    function add(count) {
      for (let i = 0; i < count; i++) sum = (sum + i * 3) | 0;
    }
    export function act(action) {
      if (action === "send") process.kill(process.pid, "SIGSEGV");
      if (action === "send from a child") Bun.spawnSync(["kill", "-SEGV", String(process.pid)]);
      if (action === "fault") read.u8(8);
      if (action === "terminate") {
        for (let i = 0; i < 200; i++) add(20_000);
        parentPort.postMessage("optimized");
        while (true) add(1e9);
      }
      if (action === "timeout") {
        try {
          runInNewContext(\`let sum = 0; \${add} while (true) add(1e6);\`, {}, { timeout: 300 });
        } catch (error) {
          console.log(error.code);
        }
      }
    }
  `,
};

type Ending = { stdout: string; signalCode: string | null; reportsCrash: boolean };

describe.skipIf(!isLinux).each(["bun run", "an executable"])("listeners for SIGSEGV, %s", how => {
  const isExecutable = how === "an executable";
  const ends = (action: string, listeners: string, place: string, expected: Partial<Ending>) =>
    test.skipIf(isExecutable && !!unsupported).concurrent(
      `${action}, listeners: ${listeners}, on the ${place} thread`,
      async () => {
        using dir = tempDir("listeners-for-access-faults", files);
        const cwd = String(dir);
        const env = { ...bunEnv, ...withoutCrashReport };
        let program = [bunExe(), "main.mjs"];
        if (isExecutable) {
          program = [join(cwd, "program")];
          const entryPoints = ["./main.mjs", "./worker.mjs"];
          const cmd = [bunExe(), ...compileCommand, "--target=bun", ...entryPoints, "--outfile", program[0]];
          await using build = Bun.spawn({ cmd, cwd, env, stdout: "ignore", stderr: "pipe" });
          const [stderr, exitCode] = await Promise.all([build.stderr.text(), build.exited]);
          expect({ stderr: exitCode ? stderr : "", exitCode }).toEqual({ stderr: "", exitCode: 0 });
        }
        const cmd = withoutCoreDump([...program, action, listeners, place]);
        // A program that hangs is ended by SIGKILL.
        const limit = { timeout: 30_000, killSignal: "SIGKILL" } as const;
        await using proc = Bun.spawn({ cmd, cwd, env, stdout: "pipe", stderr: "pipe", ...limit });
        const [stdout, stderr] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect({ stdout, signalCode: proc.signalCode, reportsCrash: stderr.includes(crashReport) }).toEqual({
          stdout: "",
          signalCode: null,
          reportsCrash: false,
          ...expected,
        });
      },
      120_000,
    );

  for (const place of ["main", "worker"]) {
    ends("send", "two", place, { stdout: "first\nsecond\n".repeat(2) });
    ends("send", "once", place, { stdout: "first\n", signalCode: "SIGSEGV" });
    for (const listeners of ["none", "removed"]) ends("send", listeners, place, { signalCode: "SIGSEGV" });
    ends("send from a child", "removed", place, { signalCode: "SIGSEGV" });
    for (const listeners of ["none", "two", "removed"]) {
      ends("fault", listeners, place, { signalCode: endOfCrash("SIGSEGV"), reportsCrash: true });
      ends("timeout", listeners, place, { stdout: "ERR_SCRIPT_EXECUTION_TIMEOUT\n" });
    }
  }
  for (const listeners of ["none", "two", "removed"])
    ends("terminate", listeners, "worker", { stdout: "terminated\n" });
});

// NestJS listens for all of these when a program calls enableShutdownHooks(), and signal-exit for SIGTRAP.
describe.skipIf(!isLinux).concurrent("a listener doesn't hear", () => {
  // The instructions ud2 and int3, udf and brk. TinyCC has no assembler for arm64.
  const [illegal, breakpoint] = process.arch === "x64" ? ["0x0b0f", "0xcc"] : ["0", "0xd4200000"];
  const run = (instruction: string) =>
    `__attribute__((section(".text"))) static const unsigned code[] = { ${instruction} };
     void fault(void) { ((void (*)(void))code)(); }`;
  const faults: Record<string, string> = {
    SIGSEGV: "void fault(void) { *(volatile int *)16L = 1; }",
    SIGILL: run(illegal),
    SIGTRAP: run(breakpoint),
  };
  // A division by zero is 0 on arm64.
  if (process.arch === "x64") faults.SIGFPE = "void fault(void) { volatile int zero = 0; zero = 1 / zero; }";
  test.each(Object.entries(faults))("a %s that an instruction raised", async (signal, source) => {
    using dir = tempDir("listeners-for-faults", {
      "fault.c": source,
      "main.mjs": `
        import { cc } from "bun:ffi";
        const source = new URL("./fault.c", import.meta.url);
        const { symbols } = cc({ source, symbols: { fault: { returns: "void" } } });
        const { promise, resolve } = Promise.withResolvers();
        process.on("${signal}", resolve);
        process.kill(process.pid, "${signal}");
        console.log("heard", await promise);
        symbols.fault();
        console.log("went on");
      `,
    });
    await using proc = Bun.spawn({
      cmd: withoutCoreDump([bunExe(), "main.mjs"]),
      cwd: String(dir),
      env: { ...bunEnv, ...withoutCrashReport },
      stdout: "pipe",
      stderr: "pipe",
      timeout: 30_000,
      killSignal: "SIGKILL",
    });
    const [stdout, stderr] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const expected = { stdout: `heard ${signal}\n`, signalCode: endOfCrash(signal) };
    expect({ stdout, signalCode: proc.signalCode }).toEqual(expected);
    if (isReported(signal)) expect(stderr).toContain(crashReport);
  });

  test("a fault that a library hands on to the handler it found", async () => {
    using dir = tempDir("listeners-below-a-library", {
      "library.c": `
        typedef void (*handler_t)(int, void *, void *);
        struct action { handler_t handler; unsigned long mask[16]; int flags; void (*restorer)(void); };
        int sigaction(int, const struct action *, struct action *);
        static struct action before;
        static void hand_on(int signal, void *info, void *context) { before.handler(signal, info, context); }
        void set_handler(void) { struct action a = { hand_on, { 0 }, 4 | 0x08000000, 0 }; sigaction(11, &a, &before); }
        void fault(void) { *(volatile int *)16L = 1; }`,
      "main.mjs": `
        import { cc } from "bun:ffi";
        const source = new URL("./library.c", import.meta.url);
        const { symbols } = cc({ source, symbols: { set_handler: { returns: "void" }, fault: { returns: "void" } } });
        const listener = () => console.log("heard");
        process.on("SIGSEGV", listener);
        symbols.set_handler();
        process.off("SIGSEGV", listener);
        process.on("SIGSEGV", listener);
        console.log("faults");
        symbols.fault();
      `,
    });
    await using proc = Bun.spawn({
      cmd: withoutCoreDump([bunExe(), "main.mjs"]),
      cwd: String(dir),
      env: { ...bunEnv, ...withoutCrashReport },
      stdout: "pipe",
      stderr: "pipe",
      timeout: 30_000,
      killSignal: "SIGKILL",
    });
    const [stdout, stderr] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, signalCode: proc.signalCode }).toEqual({ stdout: "faults\n", signalCode: endOfCrash("SIGSEGV") });
    expect(stderr).toContain(crashReport);
  });
});
