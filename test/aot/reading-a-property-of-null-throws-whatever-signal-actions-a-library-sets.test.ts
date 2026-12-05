import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, isMusl, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { locksEnvironment } from "./hardened";
import { afterAll } from "./harness/default-timeout";
import { callsItself, compiler, readers, sender } from "./harness/reads-of-null";
import { hasSmallHeap, saysWhereItIs } from "./harness/where-a-child-is";
import { withoutCoreDump } from "./harness/without-core-dump";
import { describe, test } from "./supported";

// Compiled code turns a fault at one of its own null checks into a TypeError, and one at the poll of a loop into a look at what
// the thread is asked to do. A library that the program loads may set an action for the same signals, or block them: it hears of
// everything but those, as it does without --aot.

// A sanitizer's run time defines sigaction() and signal() itself.
const skipped = isWindows || isASAN || !compiler;
if (!isWindows && !compiler)
  console.error("SKIPPED: " + import.meta.path + ": it needs a C compiler ($CC, cc, gcc or clang)");

const library = `#define _GNU_SOURCE
#include <dlfcn.h>
#include <pthread.h>
#include <signal.h>
#include <string.h>
#include <unistd.h>

typedef void (*handler_t)(int);
static struct sigaction before;
static volatile int calls;

static void end_process(int n) { static const char text[] = "the library's handler exits\\n"; write(1, text, sizeof text - 1); _exit(70); }
static void count(int n) { calls++; }
static void count_and_call_the_one_before(int n, siginfo_t* info, void* context)
{
    calls++;
    if (before.sa_flags & SA_SIGINFO) before.sa_sigaction(n, info, context);
    else if (before.sa_handler != SIG_DFL && before.sa_handler != SIG_IGN) before.sa_handler(n);
    else signal(n, SIG_DFL);
}
static void* set_default(void* n) { signal((int)(long)n, SIG_DFL); return 0; }

int handler_calls(void) { return calls; }
void signal_default(int n) { signal(n, SIG_DFL); }
void signal_ignore(int n) { signal(n, SIG_IGN); }
void signal_ends(int n) { signal(n, end_process); }
void signal_counts(int n) { signal(n, count); }
void sigaction_default(int n) { struct sigaction a; memset(&a, 0, sizeof a); a.sa_handler = SIG_DFL; sigaction(n, &a, 0); }
void sigaction_chains(int n) { struct sigaction a; memset(&a, 0, sizeof a); a.sa_sigaction = count_and_call_the_one_before; a.sa_flags = SA_SIGINFO | SA_ONSTACK | SA_NODEFER; sigaction(n, &a, &before); }
void sigaction_puts_back(int n) { sigaction(n, &before, 0); }
void sigset_default(int n) { sigset(n, SIG_DFL); }
void sigignore_it(int n) { sigignore(n); }
void found_by_name_default(int n) { handler_t (*set)(int, handler_t) = (handler_t (*)(int, handler_t))dlsym(RTLD_DEFAULT, "signal"); set(n, SIG_DFL); }
void another_thread_default(int n) { pthread_t thread; pthread_create(&thread, 0, set_default, (void*)(long)n); pthread_join(thread, 0); }
#ifdef __GLIBC__
void sysv_signal_default(int n) { sysv_signal(n, SIG_DFL); }
#else
void sysv_signal_default(int n) { signal(n, SIG_DFL); }
#endif
// 0: the default action, 1: ignored, 2: a handler of the library's, 3: another handler
int action_in_place(int n)
{
    struct sigaction a;
    sigaction(n, 0, &a);
    if (a.sa_handler == SIG_DFL) return 0;
    if (a.sa_handler == SIG_IGN) return 1;
    return a.sa_handler == end_process || a.sa_handler == count || a.sa_sigaction == count_and_call_the_one_before ? 2 : 3;
}
void pthread_sigmask_blocks(int n) { sigset_t set; sigemptyset(&set); sigaddset(&set, n); pthread_sigmask(SIG_BLOCK, &set, 0); }
void sigprocmask_blocks_all(int n) { sigset_t set; sigfillset(&set); sigprocmask(SIG_SETMASK, &set, 0); }
void sighold_blocks(int n) { sighold(n); }
#ifdef __GLIBC__
void sigblock_blocks(int n) { sigblock(1 << (n - 1)); }
void sigsetmask_blocks(int n) { sigsetmask(1 << (n - 1)); }
#else
void sigblock_blocks(int n) { sighold(n); }
void sigsetmask_blocks(int n) { sighold(n); }
#endif
// One bit for each of the first 32 signals that this thread blocks.
int blocked_signals(void)
{
    sigset_t set;
    unsigned bits = 0;
    pthread_sigmask(SIG_BLOCK, 0, &set);
    for (int n = 1; n <= 32; n++) if (sigismember(&set, n) == 1) bits |= 1u << (n - 1);
    return (int)bits;
}
static volatile int blocked;
static void note_blocked_signals(int n) { blocked = blocked_signals(); }
void sigaction_notes_blocked_signals(int n) { struct sigaction a; memset(&a, 0, sizeof a); a.sa_handler = note_blocked_signals; sigaddset(&a.sa_mask, SIGBUS); sigaddset(&a.sa_mask, SIGUSR2); sigaction(n, &a, 0); }
int blocked_in_handler(void) { return blocked; }
void raise_it(int n) { raise(n); }
#ifdef __x86_64__
void trap_it(int n) { __asm__("int3"); }
#else
void trap_it(int n) { __asm__("brk #0x3e8"); }
#endif
void read_address_8(int n) { *(volatile int*)8; }
`;

const names = [
  "signal_default",
  "signal_ignore",
  "signal_ends",
  "signal_counts",
  "sigaction_default",
  "sigaction_chains",
  "sigaction_puts_back",
  "sigset_default",
  "sigignore_it",
  "found_by_name_default",
  "another_thread_default",
  "sysv_signal_default",
  "pthread_sigmask_blocks",
  "sigprocmask_blocks_all",
  "sighold_blocks",
  "sigblock_blocks",
  "sigsetmask_blocks",
  "sigaction_notes_blocked_signals",
  "raise_it",
  "trap_it",
  "read_address_8",
];

const open = `import { dlopen, FFIType } from "bun:ffi";
const library = dlopen(process.argv[2], {
  handler_calls: { args: [], returns: FFIType.i32 },
  action_in_place: { args: [FFIType.i32], returns: FFIType.i32 },
  blocked_signals: { args: [], returns: FFIType.i32 },
  blocked_in_handler: { args: [], returns: FFIType.i32 },
${names.map(name => `  ${name}: { args: [FFIType.i32], returns: FFIType.void },\n`).join("")}}).symbols as unknown as Record<string, (signal?: number) => number>;
`;

// Every loop stands at the top level of the module. The signal is named by a constant where the program listens: under a name that the build
// does not know it could listen for any event of `process`, and the build would hold what stands behind each of them.
const program = `${open}${readers}const name = process.argv[3] as NodeJS.Signals;
const signal = name === "SIGBUS" ? ${process.platform === "darwin" ? 10 : 7} : 11;
const listener = () => console.log("the listener hears", name);
let caught = 0;
for (let i = 0; i < 10; i++) try { readers[i & 3](); } catch (error) { if (error instanceof TypeError) caught++; }
console.log("at first", caught);
for (const step of process.argv[4].split(",")) {
  if (step === "on") name === "SIGBUS" ? process.on("SIGBUS", listener) : process.on("SIGSEGV", listener);
  else if (step === "off") name === "SIGBUS" ? process.off("SIGBUS", listener) : process.off("SIGSEGV", listener);
  else if (step === "turn") await Bun.sleep(20);
  else library[step](signal);
  console.log(step, "leaves", library.action_in_place(signal));
}
caught = 0;
for (let i = 0; i < 10; i++) try { readers[i & 3](); } catch (error) { if (error instanceof TypeError) caught++; }
console.log("in the end", caught, "the library's handler ran", library.handler_calls(), "times");
`;

// SIGBUS, SIGSEGV and SIGUSR2 on Linux.
const aLibraryBlocksSignals = `${open}for (const step of ["sighold_blocks", "sigblock_blocks", "sigsetmask_blocks"])
  for (const signal of [7, 11, 12]) {
    library[step](signal);
    console.log(step, signal, (library.blocked_signals() >> (signal - 1)) & 1);
  }
`;

const aLibraryHearsSigsegv = `${open}library.sigaction_notes_blocked_signals(11);
library.raise_it(11);
for (const signal of [7, 11, 12]) console.log(signal, (library.blocked_in_handler() >> (signal - 1)) & 1);
`;

const libcByName = `import { dlopen, FFIType } from "bun:ffi";
${readers}const libc = dlopen(process.argv[2], { signal: { args: [FFIType.i32, FFIType.ptr], returns: FFIType.ptr } });
let caught = 0;
for (let i = 0; i < 10; i++) try { readers[i & 3](); } catch (error) { if (error instanceof TypeError) caught++; }
console.log("at first", caught);
libc.symbols.signal(11, null);
caught = 0;
for (let i = 0; i < 10; i++) try { readers[i & 3](); } catch (error) { if (error instanceof TypeError) caught++; }
console.log("in the end", caught);
`;

const aWorkerReadsAllTheWhile = `import { dlopen, FFIType } from "bun:ffi";
const one = { args: [FFIType.i32], returns: FFIType.void } as const;
const library = dlopen(process.argv[2], {
  handler_calls: { args: [], returns: FFIType.i32 },
  sigaction_chains: one,
  sigaction_puts_back: one,
  signal_default: one,
  signal_counts: one,
}).symbols as unknown as Record<string, (signal?: number) => number>;
${readers}if (Bun.isMainThread) {
  const worker = new Worker(new URL(import.meta.url), { argv: process.argv.slice(2) });
  await new Promise(resolve => worker.addEventListener("message", resolve, { once: true }));
  const end = performance.now() + 1000;
  while (performance.now() < end) {
    for (let i = 0; i < 1000; i++) {
      library.sigaction_chains(11);
      library.sigaction_puts_back(11);
      library.signal_default(11);
      library.signal_counts(11);
    }
  }
  console.log("done, the library's handler ran", library.handler_calls(), "times");
  process.exit(0);
} else {
  postMessage("started");
  for (let i = 0; ; i++) try { readers[i & 3](); } catch {}
}
`;

// What the worker above does, ten times, on the first thread.
const readsAsTheWorkerDoes = `${readers}for (let i = 0; i < 10; i++) try { readers[i & 3](); } catch {}
`;

const aWorkerStandsInALoop = `${open}const worker = new Worker("./worker.ts");
await new Promise<void>(resolve => (worker.onmessage = () => resolve()));
library[process.argv[3]](11);
await worker.terminate();
console.log("terminated, the library's handler ran", library.handler_calls(), "times");
`;
const loopThatCallsNothing = `postMessage("started");
let turns = 0;
for (;;) turns = (turns + 1) | 0;
`;

// The loop has no handler around it and calls nothing of the program.
const theHeapFillsThreeTimes = `${open}${callsItself}type Link = { id: number; name: string; next: Link | null };
function fill(keep: Link[]): number {
  if (callsItself) return fill(keep);
  for (;;) keep.push({ id: keep.length, name: "n" + keep.length, next: keep.length ? keep[keep.length - 1] : null });
}
library[process.argv[3]](11);
let keep: Link[] = [];
for (let attempt = 0; attempt < 3; attempt++) {
  try {
    fill(keep);
  } catch (error) {
    console.log(attempt, error instanceof RangeError, keep.length > 1000);
    keep = [];
  }
}
console.log("afterward, the library's handler ran", library.handler_calls(), "times");
`;

const readsNullThenAnObject = `${readers}let caught = 0;
for (let i = 0; i < 10; i++) try { readers[i & 3](); } catch { caught++; }
console.log("reads of null:", caught, "TypeErrors");
fill();
caught = 0;
for (let i = 0; i < 10; i++) try { readers[i & 3](); } catch { caught++; }
console.log("reads of an object:", caught, "TypeErrors");
`;

// The kernel drops a signal whose action is the default one when it is sent to the first process of a PID namespace.
const noListenerIsLeft = `const listener = () => {};
process.on("SIGSEGV", listener);
process.off("SIGSEGV", listener);
Bun.spawnSync(["kill", "-SEGV", String(process.pid)]);
await Bun.sleep(50);
console.log("process", process.pid, "goes on");
`;
const aLibraryTrapsBehindTheLastListener = `${open}const listener = () => {};
process.on("SIGTRAP", listener);
process.off("SIGTRAP", listener);
library.trap_it();
console.log("process", process.pid, "goes on");
`;
const asFirstProcess = ["unshare", "--user", "--map-root-user", "--pid", "--fork", "--mount-proc"];
const canBeFirstProcess =
  isLinux && !!Bun.which("unshare") && Bun.spawnSync([...asFirstProcess, "true"]).exitCode === 0;
// A first process that never ends is to go with the one that started it. Not every unshare has the option.
const endsWithItsParent =
  canBeFirstProcess && Bun.spawnSync([...asFirstProcess, "--kill-child", "true"]).exitCode === 0
    ? ["--kill-child"]
    : [];

async function run(cmd: string[], cwd: string, env: Record<string, string> = {}, timeout?: number) {
  await using proc = Bun.spawn({
    cmd: withoutCoreDump(cmd),
    cwd,
    env: { ...bunEnv, ...(!locksEnvironment && { BUN_CRASH_REPORT_URL: "" }), BUN_ENABLE_CRASH_REPORTING: "0", ...env },
    ...(timeout && { timeout, killSignal: "SIGKILL" as const }),
    stdout: "pipe",
    stderr: "pipe",
  });
  using _where = hasSmallHeap({ ...bunEnv, ...env }) ? saysWhereItIs(proc.pid, cmd) : undefined;
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode, signalCode: proc.signalCode };
}

async function build(directory: string, file: string, ...furtherEntryPoints: string[]) {
  const executable = join(directory, file.replace(/\.ts$/, ""));
  const built = await run(
    [bunExe(), "build", "--compile", "--aot", file, ...furtherEntryPoints, "--outfile", executable],
    directory,
  );
  expect({ stderr: built.stderr, exitCode: built.exitCode }).toMatchObject({ exitCode: 0 });
  return executable;
}

async function buildLibrary(directory: string) {
  const path = join(directory, "libtakes.so");
  const built = await run(
    [compiler!, "-shared", "-fPIC", "-w", "-o", path, "library.c", "-lpthread", "-ldl"],
    directory,
  );
  expect(built).toMatchObject({ exitCode: 0 });
  return path;
}

// What the library does, and how the program ends: as it does without --aot, which each row is also compared with.
type Row = [steps: string, end: string | { exitCode?: number; signalCode?: string }];
const rows: Row[] = [
  ["signal_default", "in the end 10 the library's handler ran 0 times"],
  ["signal_ignore", "in the end 10 the library's handler ran 0 times"],
  ["signal_ends", "in the end 10 the library's handler ran 0 times"],
  ["signal_counts", "in the end 10 the library's handler ran 0 times"],
  ["sigaction_default", "in the end 10 the library's handler ran 0 times"],
  ["sigaction_chains", "in the end 10 the library's handler ran 0 times"],
  ["sigaction_chains,sigaction_puts_back", "in the end 10 the library's handler ran 0 times"],
  ["sigset_default", "in the end 10 the library's handler ran 0 times"],
  ["sigignore_it", "in the end 10 the library's handler ran 0 times"],
  ["sysv_signal_default", "in the end 10 the library's handler ran 0 times"],
  ["found_by_name_default", "in the end 10 the library's handler ran 0 times"],
  ["another_thread_default", "in the end 10 the library's handler ran 0 times"],
  ["pthread_sigmask_blocks", "in the end 10 the library's handler ran 0 times"],
  ["sigprocmask_blocks_all", "in the end 10 the library's handler ran 0 times"],
  ["sighold_blocks", "in the end 10 the library's handler ran 0 times"],
  ["sigblock_blocks", "in the end 10 the library's handler ran 0 times"],
  ["sigsetmask_blocks", "in the end 10 the library's handler ran 0 times"],
  // The library's action is in force for all that is not a null check of compiled code.
  ["signal_counts,raise_it", "in the end 10 the library's handler ran 1 times"],
  ["signal_ignore,raise_it", "in the end 10 the library's handler ran 0 times"],
  ["signal_ends,raise_it", { exitCode: 70 }],
  ["signal_ends,read_address_8", { exitCode: 70 }],
  ["signal_default,raise_it", { signalCode: "SIGSEGV" }],
  ["signal_default,read_address_8", { signalCode: "SIGSEGV" }],
  // POSIX leaves open what follows where the signal of a fault is ignored.
  ...(isLinux ? [["signal_ignore,read_address_8", { signalCode: "SIGSEGV" }] satisfies Row] : []),
  // Whoever sets the action last has it, the program's listeners among them.
  ["on,signal_counts,raise_it,turn", "in the end 10 the library's handler ran 1 times"],
  ["signal_counts,on,raise_it,turn", "in the end 10 the library's handler ran 0 times"],
  ["on,off,signal_counts,raise_it", "in the end 10 the library's handler ran 1 times"],
  ["signal_counts,on,off,raise_it", { signalCode: "SIGSEGV" }],
];

describe.skipIf(skipped).concurrent("reading a property of null throws a TypeError", () => {
  // What two cases run is built once: the case that counts the signals counts them in the very executables that the others judge.
  const shared = tempDir("aot-a-library-sets-actions", {
    "table.ts": program,
    "by-name.ts": libcByName,
    "library.c": library,
  });
  afterAll(() => shared[Symbol.dispose]());
  const once = <Made>(make: () => Promise<Made>) => {
    let made: Promise<Made> | undefined;
    return () => (made ??= make());
  };
  const table = once(() => build(String(shared), "table.ts"));
  const byName = once(() => build(String(shared), "by-name.ts"));
  const sharedLibrary = once(() => buildLibrary(String(shared)));

  test("whatever action a library sets for the signal", async () => {
    const directory = shared;
    const [executable, path] = await Promise.all([table(), sharedLibrary()]);
    for (const [steps, end] of rows) {
      const compiled = await run([executable, path, "SIGSEGV", steps], String(directory));
      expect({ steps, ...compiled }).toEqual({
        steps,
        ...(await run([bunExe(), "table.ts", path, "SIGSEGV", steps], String(directory))),
      });
      if (typeof end === "string")
        expect({ steps, end: compiled.stdout.trimEnd().split("\n").at(-1), exitCode: compiled.exitCode }).toEqual({
          steps,
          end,
          exitCode: 0,
        });
      else expect({ steps, ...compiled }).toMatchObject(end);
    }
  }, 240_000);

  test.skipIf(!isLinux)(
    "when the program calls signal() of the C library by its name",
    async () => {
      const directory = shared;
      const executable = await byName();
      const libc = isMusl ? `libc.musl-${process.arch === "arm64" ? "aarch64" : "x86_64"}.so.1` : "libc.so.6";
      expect(await run([executable, libc], String(directory))).toEqual({
        stdout: "at first 10\nin the end 10\n",
        stderr: "",
        exitCode: 0,
        signalCode: null,
      });
    },
    120_000,
  );

  // A build that tests for null in front of the load raises no signal, and the cases above would hold whatever a library did.
  // Where the sender may not trace, it exits with 126: nothing is known then, and the case fails.
  test.skipIf(!isLinux)(
    "and in each of these programs a read of null raises the signal",
    async () => {
      using directory = tempDir("aot-reads-of-null-raise-the-signal", {
        "as-the-worker.ts": readsAsTheWorkerDoes,
        "sender.c": sender,
      });
      const [asTheWorker, path, built] = await Promise.all([
        build(String(directory), "as-the-worker.ts"),
        sharedLibrary(),
        run([compiler!, "-w", "-o", "sender", "sender.c"], String(directory)),
      ]);
      expect(built).toMatchObject({ exitCode: 0 });
      const libc = isMusl ? `libc.musl-${process.arch === "arm64" ? "aarch64" : "x86_64"}.so.1` : "libc.so.6";
      for (const [reads, ...command] of [
        [20, await table(), path, "SIGSEGV", "turn"],
        [20, await byName(), libc],
        [10, asTheWorker],
      ] as const) {
        const counted = await run([join(String(directory), "sender"), ...command], String(directory));
        const raised = Number(counted.stdout.trimEnd().split("\n").at(-1));
        expect({
          command,
          raised,
          isEnough: raised >= reads / 2 && raised <= reads,
          exitCode: counted.exitCode,
        }).toEqual({
          command,
          raised,
          isEnough: true,
          exitCode: 0,
        });
      }
    },
    120_000,
  );

  test.skipIf(!isLinux)("and a library's handler runs with the signals blocked that it was set to block", async () => {
    using directory = tempDir("aot-a-library-s-handler-blocks-signals", {
      "main.ts": aLibraryHearsSigsegv,
      "library.c": library,
    });
    const [executable, path] = await Promise.all([
      build(String(directory), "main.ts"),
      buildLibrary(String(directory)),
    ]);
    const expected = { stdout: "7 1\n11 1\n12 1\n", stderr: "", exitCode: 0, signalCode: null };
    expect(await run([executable, path], String(directory))).toEqual(expected);
    expect(await run([bunExe(), "main.ts", path], String(directory))).toEqual(expected);
  });

  test.skipIf(!isLinux)("and a library blocks every other signal, and without --aot these two as well", async () => {
    using directory = tempDir("aot-a-library-blocks-signals", {
      "main.ts": aLibraryBlocksSignals,
      "library.c": library,
    });
    const [executable, path] = await Promise.all([
      build(String(directory), "main.ts"),
      buildLibrary(String(directory)),
    ]);
    const steps = ["sighold_blocks", "sigblock_blocks", "sigsetmask_blocks"];
    const lines = (blocked: number) =>
      steps.map(step => `${step} 7 ${blocked}\n${step} 11 ${blocked}\n${step} 12 1\n`).join("");
    expect(await run([executable, path], String(directory))).toMatchObject({ stdout: lines(0), exitCode: 0 });
    expect(await run([bunExe(), "main.ts", path], String(directory))).toMatchObject({ stdout: lines(1), exitCode: 0 });
  });

  test.skipIf(!isLinux)(
    "and only then: a signal that a process sends while the program reads a property of an object is no TypeError",
    async () => {
      using directory = tempDir("aot-sent-at-a-read", { "main.ts": readsNullThenAnObject, "sender.c": sender });
      const [executable, built] = await Promise.all([
        build(String(directory), "main.ts"),
        run([compiler!, "-w", "-o", "sender", "sender.c"], String(directory)),
      ]);
      expect(built).toMatchObject({ exitCode: 0 });
      const counted = await run([join(String(directory), "sender"), executable], String(directory));
      expect(counted.exitCode).toBe(0);
      const checks = counted.stdout.trimEnd().split("\n").at(-1)!;
      expect(Number(checks)).toBeWithin(1, 11);
      const { stdout, exitCode } = await run([join(String(directory), "sender"), executable], String(directory), {
        CHECKS: checks,
      });
      expect({ stdout, exitCode }).toEqual({
        stdout: "reads of null: 10 TypeErrors\nended by signal 11\n",
        exitCode: 0,
      });
    },
    120_000,
  );

  test.skipIf(!canBeFirstProcess)(
    "and a signal sent to the first process of a PID namespace does what it does without --aot",
    async () => {
      using directory = tempDir("aot-first-process", { "main.ts": noListenerIsLeft });
      const executable = await build(String(directory), "main.ts");
      const compiled = await run([...asFirstProcess, executable], String(directory));
      expect(compiled).toEqual(await run([...asFirstProcess, bunExe(), "main.ts"], String(directory)));
      expect(compiled).toEqual({ stdout: "process 1 goes on\n", stderr: "", exitCode: 0, signalCode: null });
    },
    120_000,
  );

  test.skipIf(!canBeFirstProcess)(
    "and a trap of a library ends the first process of a PID namespace as it does without --aot",
    async () => {
      using directory = tempDir("aot-first-process-traps", {
        "main.ts": aLibraryTrapsBehindTheLastListener,
        "library.c": library,
      });
      const [executable, path] = await Promise.all([
        build(String(directory), "main.ts"),
        buildLibrary(String(directory)),
      ]);
      const ended = (...program: string[]) =>
        run([...asFirstProcess, ...endsWithItsParent, ...program, path], String(directory), {}, 60_000);
      const compiled = await ended(executable);
      expect(compiled).toEqual(await ended(bunExe(), "main.ts"));
      expect(compiled).toMatchObject({ stdout: "", exitCode: 133 });
    },
    240_000,
  );

  test("and a worker in a loop is terminated, whatever action a library has set", async () => {
    using directory = tempDir("aot-a-loop-behind-a-library-s-action", {
      "main.ts": aWorkerStandsInALoop,
      "worker.ts": loopThatCallsNothing,
      "library.c": library,
    });
    const [executable, path] = await Promise.all([
      build(String(directory), "main.ts", "worker.ts"),
      buildLibrary(String(directory)),
    ]);
    for (const step of ["signal_default", "signal_ignore", "signal_ends", "signal_counts", "sigaction_chains"])
      expect({ step, ...(await run([executable, path, step], String(directory))) }).toEqual({
        step,
        stdout: "terminated, the library's handler ran 0 times\n",
        stderr: "",
        exitCode: 0,
        signalCode: null,
      });
  }, 120_000);

  test("and a full heap ends in a RangeError, whatever action a library has set", async () => {
    using directory = tempDir("aot-a-full-heap-behind-a-library-s-action", {
      "main.ts": theHeapFillsThreeTimes,
      "library.c": library,
    });
    const [executable, path] = await Promise.all([
      build(String(directory), "main.ts"),
      buildLibrary(String(directory)),
    ]);
    for (const step of ["signal_default", "signal_ends", "sigaction_chains"])
      expect({
        step,
        ...(await run([executable, path, step], String(directory), { BUN_JSC_markedBlockCageSizeInMB: "64" })),
      }).toEqual({
        step,
        stdout: "0 true true\n1 true true\n2 true true\nafterward, the library's handler ran 0 times\n",
        stderr: "",
        exitCode: 0,
        signalCode: null,
      });
  }, 120_000);

  test("in a worker while a library sets one action after another", async () => {
    using directory = tempDir("aot-a-worker-reads-while-a-library-sets", {
      "main.ts": aWorkerReadsAllTheWhile,
      "library.c": library,
    });
    const [executable, path] = await Promise.all([
      build(String(directory), "main.ts"),
      buildLibrary(String(directory)),
    ]);
    expect(await run([executable, path], String(directory))).toEqual({
      stdout: "done, the library's handler ran 0 times\n",
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  }, 120_000);
});

const occupiesTheLoader = `#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <signal.h>
#include <stdarg.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <time.h>
#include <unistd.h>

static void require(int holds, const char* text) { if (!holds) { write(2, text, strlen(text)); _exit(2); } }
static void* load(void* path) { dlopen(path, RTLD_NOW); _exit(1); }
static void occupy_loader(void)
{
    pthread_t thread;
    // open() returns when the loader has opened the other end, from which it reads for good.
    require(!mkfifo("./fifo", 0600) && !pthread_create(&thread, 0, load, "./fifo") && open("./fifo", O_WRONLY) >= 0, "no thread is in the loader");
}
`;
const sendsToBun = (signal: string) => `${occupiesTheLoader}
// A handler cannot rely on this one either.
long syscall(long number, ...)
{
    va_list list;
    long a[6];
    va_start(list, number);
    for (int i = 0; i < 6; i++) a[i] = va_arg(list, long);
    va_end(list);
    return ((long (*)(long, ...))dlsym(RTLD_NEXT, "syscall"))(number, a[0], a[1], a[2], a[3], a[4], a[5]);
}
static int threads_at_start;
static int threads(void) { struct stat folder; require(!stat("/proc/self/task", &folder), "no /proc"); return folder.st_nlink; }
static void* send_signal(void* unused)
{
    // System calls, so that the handler is the first to call the functions.
    unsigned long all = ~0ul, action[4] = { 0 };
    syscall(SYS_rt_sigprocmask, SIG_BLOCK, &all, 0, 8);
    for (time_t end = time(0) + 30; action[0] <= 1; syscall(SYS_rt_sigaction, ${signal}, 0, action, 8))
        require(time(0) < end, "Bun has set no handler");
    occupy_loader();
    require(threads() == threads_at_start + 2, "Bun has started a thread, for which it calls the functions");
    kill(getpid(), ${signal});
    return 0;
}
__attribute__((constructor)) static void start(void)
{
    pthread_t thread;
    threads_at_start = threads();
    require(!pthread_create(&thread, 0, send_signal, 0), "no thread");
}
`;
const crashesBunWhileItWatches = `${occupiesTheLoader}
int clock_nanosleep(clockid_t clock, int flags, const struct timespec* length, struct timespec* rest)
{
    if (length->tv_sec > 1000000) { occupy_loader(); raise(SIGSEGV); }
    return syscall(SYS_clock_nanosleep, clock, flags, length, rest) ? errno : 0;
}
__attribute__((constructor)) static void start(void) { if (!access("./fifo", F_OK)) _exit(70); }
`;
const signalsItself = `${occupiesTheLoader}
void (*__sysv_signal(int, void (*)(int)))(int);
static void handle(int n)
{
    sigset_t set;
    sigprocmask(SIG_BLOCK, 0, &set);
    __sysv_signal(n, SIG_DFL);
    sigset(n, SIG_DFL);
    sigignore(n);
    sighold(n);
    _exit(70);
}
void signal_itself(void) { signal(SIGUSR2, handle); occupy_loader(); raise(SIGUSR2); }
`;

const inFrontOfPreloaded = (path: string) => [path, bunEnv.LD_PRELOAD].filter(Boolean).join(":");

// The executable finds the definitions of libc with dlsym(), which waits for a dlopen() on another thread.
describe.skipIf(skipped || !isLinux).concurrent("while another thread is in the loader", () => {
  test.each([
    ["SIGINT", "a pipe"],
    ["SIGTERM", "a terminal"],
  ])("%s ends Bun, which writes to %s", async (signal, output) => {
    using directory = tempDir("aot-a-handler-of-bun-and-the-loader", { "library.c": sendsToBun(signal) });
    const path = await buildLibrary(String(directory));
    let text = "";
    await using proc = Bun.spawn({
      // `yes` is built into the shell, so there is neither a child nor a thread.
      cmd: [bunExe(), "exec", "yes > /dev/null"],
      cwd: String(directory),
      env: { ...bunEnv, LD_PRELOAD: inFrontOfPreloaded(path) },
      timeout: 60_000,
      killSignal: "SIGKILL",
      ...(output === "a terminal"
        ? { terminal: { data: (_, bytes) => void (text += Buffer.from(bytes).toString()) } }
        : { stdout: "ignore", stderr: "pipe" }),
    });
    await using _terminal = proc.terminal;
    text += (await proc.stderr?.text()) ?? "";
    await proc.exited;
    expect({ text, signalCode: proc.signalCode }).toEqual({ text: "", signalCode: signal });
  });

  // The report itself waits: with musl to find the library of a frame, in a debug build to start the symbolizer.
  test.skipIf(isMusl || isDebug)("bun build --watch restarts after a crash", async () => {
    using directory = tempDir("aot-a-restart-and-the-loader", { "library.c": crashesBunWhileItWatches, "main.ts": "" });
    const preloaded = `LD_PRELOAD=${inFrontOfPreloaded(await buildLibrary(String(directory)))}`;
    const command = ["env", preloaded, bunExe(), "build", "--watch", "main.ts"];
    expect(await run(command, String(directory), {}, 60_000)).toMatchObject({
      stderr: expect.stringContaining("Bun is auto-restarting due to crash"),
      exitCode: 70,
    });
  });

  test("the handler of a library sets actions and masks", async () => {
    using directory = tempDir("aot-a-handler-of-a-library-and-the-loader", {
      "library.c": signalsItself,
      "main.ts": `import { dlopen } from "bun:ffi";
dlopen(process.argv[2], { signal_itself: { args: [], returns: "void" } }).symbols.signal_itself();
`,
    });
    const path = await buildLibrary(String(directory));
    expect(await run([bunExe(), "main.ts", path], String(directory), {}, 60_000)).toEqual({
      stdout: "",
      stderr: "",
      exitCode: 70,
      signalCode: null,
    });
  });
});
