import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isDebug, isLinux, isWindows, tempDir } from "harness";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// When a subprocess's stdout/stderr reader fails to start, the error goes
// through on_read_result (as a register_poll failure does on POSIX), so the pipe
// is torn down and detached from the Subprocess before the exit callback runs.
//
// JS cannot trigger that failure on a freshly spawned stdio pipe, so this uses a
// debug-only fault-injection env var.

test.skipIf(!isWindows || !isDebug)(
  "spawn: a failed stdio pipe start is torn down instead of leaving a dangling sibling reader (windows)",
  async () => {
    const fixture = `
try {
  const p = Bun.spawn({
    cmd: [process.execPath, "-e", "1"],
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, BUN_INTERNAL_FAIL_PIPE_READER_START: undefined },
  });
  await p.exited;
  process.stderr.write("OK\\n");
} catch (e) {
  // Before the fix the spawn threw here; printing lets the assertion below
  // name the exact error code when the post-throw crash is the real failure.
  process.stderr.write("THREW " + (e?.code ?? e?.message) + "\\n");
}
`;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: {
        ...bunEnv,
        // The injection point sits in start_with_current_source(), which is the
        // first call the non-lazy Windows start() path makes on the stdout pipe.
        BUN_INTERNAL_FAIL_PIPE_READER_START: "1",
      },
      stdout: "inherit",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);

    // Without the fix stderr is "THREW EINVAL" followed by the RefCount
    // MAGIC_VALID debug panic, and exitCode is the debug crash handler's.
    expect(stderr.trim()).toBe("OK");
    expect(exitCode).toBe(0);
  },
);

test.skipIf(!isWindows || !isDebug)("spawn: kills the child if its IPC channel fails to start (windows)", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `try {
         Bun.spawn({
           cmd: [process.execPath, "-e", "setInterval(() => {}, 1000)"],
           stdio: ["ignore", "pipe", "pipe"],
           env: { ...process.env, BUN_INTERNAL_FAIL_PIPE_READER_START: undefined },
           ipc() {},
           onExit: (_, code, signal) => console.log(signal),
         });
       } catch (error) {
         console.log(error.code);
       }`,
    ],
    env: { ...bunEnv, BUN_INTERNAL_FAIL_PIPE_READER_START: "1", BUN_DESTRUCT_VM_ON_EXIT: "1" },
    stdout: "pipe",
    stderr: "inherit",
  });
  expect(await proc.stdout.text()).toBe("EINVAL\nSIGKILL\n");
  expect(await proc.exited).toBe(0);
});

// POSIX counterpart for the writers. When a pipe writer's start() fails to
// register its fd with the event loop, the writer no longer holds the fd and
// the caller that opened it closes it: the subprocess stdin FileSink
// (Writable::init), the buffered stdin StaticPipeWriter, and Bun.Terminal's
// pty writer each do so on their own error path. Each fixture provokes that
// failure and checks that the fd is closed exactly once (an fd left open shows
// up in /proc/self/fd, a second close of the same number trips the debug
// build's EBADF assertion on stderr) and that the object whose writer failed
// is still released: with nothing left to close, the writer never reports
// on_close, so the owner has to retire it on the error path itself, or a
// buffer stdin keeps its Subprocess wrapper alive as pending activity forever.
//
// Bun registers FilePolls through syscall(SYS_epoll_ctl, ...) rather than the
// epoll_ctl() wrapper, so the shim interposes syscall() and fails every
// EPOLL_CTL_ADD asking for writability with ENOSPC (what an exhausted
// fs.epoll.max_user_watches returns). Readable registrations, and uSockets,
// which uses the wrapper, are unaffected.
//
// FAIL_EPOLL_CTL=pty-reader-add or pty-reader-mod fails one readable
// registration of a pty master instead, and nothing else: the EPOLL_CTL_ADD
// that Bun.Terminal's reader makes when it starts, or the EPOLL_CTL_MOD that
// re-arms it after the first read. The kernel fails the ADD when watches or
// memory run out. It does not fail the MOD that way: that mode only stands in
// for any error that ends the reader during the constructor's first read.
//
// FAIL_EPOLL_CTL=pty-writer-mod fails a writable EPOLL_CTL_MOD of a pty master
// and nothing else: the re-arm that Bun.Terminal's writer makes from write()
// once it has bytes queued. FAIL_EPOLL_CTL_SKIP=n lets the first n of them
// through. The kernel does not fail that MOD either. The mode stands in for
// any error that ends the writer inside write(), such as EBADF after other
// code closed the writer's fd by number.
//
// FAIL_EPOLL_CTL=pidfd-add fails the EPOLL_CTL_ADD of a pidfd and nothing else:
// the registration that reports a child's exit. FAIL_EPOLL_CTL_SKIP=n lets the
// first n of them through. FAIL_EPOLL_CTL=pidfd-and-writer-add fails those and
// what no mode fails, which is nearer to what running out of watches does.
// FAIL_EPOLL_CTL=first-pidfd-add fails only the first.
//
// FAIL_EPOLL_CTL=output-reader-add fails the readable EPOLL_CTL_ADD of every
// socket and pipe: what a child's stdout and stderr are read from.
//
// FAIL_SIGKILL=1 refuses every kill(pid, SIGKILL) with EPERM, which is what the
// kernel answers for a child that runs as another user by now (sudo, su).
//
// LOSE_PIDFD_OPEN=1 acts on the main thread's wait4() calls. The first installs a
// seccomp filter that fails pidfd_open with ENOSYS from then on. The second finds
// nothing to reap, as when a tracer has yet to let go of the zombie.
//
// PIDFD_OPEN_ESRCH=1 fails every pidfd_open with ESRCH, as when something else has reaped the child.
//
// FAIL_WAITID=ENOSYS fails every waitid(), as a sandbox can. FAIL_WAITID=EINTR interrupts it unless it is a retry.
//
// STOP_TRACED=1 makes the parent the tracer of the process, and stops it.
const cc = Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");

const SHIM_C = /* c */ `
#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <signal.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/epoll.h>
#include <sys/ioctl.h>
#include <sys/prctl.h>
#include <sys/ptrace.h>
#include <sys/resource.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/wait.h>
#include <unistd.h>

static long (*real_syscall)(long, ...);
static int writer_mods;
static int pidfd_adds;

static int is_pidfd(int fd) {
  char path[32], target[32];
  snprintf(path, sizeof(path), "/proc/self/fd/%d", fd);
  ssize_t length = readlink(path, target, sizeof(target) - 1);
  if (length < 0) return 0;
  target[length] = 0;
  return strstr(target, "pidfd") != NULL;
}

static int should_fail(long op, int fd, struct epoll_event *event) {
  if (!event) return 0;
  const char *mode = getenv("FAIL_EPOLL_CTL");
  if (!mode) return op == EPOLL_CTL_ADD && (event->events & EPOLLOUT);
  int writers_too = strcmp(mode, "pidfd-and-writer-add") == 0;
  if (writers_too && op == EPOLL_CTL_ADD && (event->events & EPOLLOUT)) return 1;
  if (writers_too || strcmp(mode, "pidfd-add") == 0) {
    if (op != EPOLL_CTL_ADD || !is_pidfd(fd)) return 0;
    const char *skip = getenv("FAIL_EPOLL_CTL_SKIP");
    return pidfd_adds++ >= (skip ? atoi(skip) : 0);
  }
  if (strcmp(mode, "first-pidfd-add") == 0) return op == EPOLL_CTL_ADD && is_pidfd(fd) && pidfd_adds++ == 0;
  if (strcmp(mode, "output-reader-add") == 0) {
    struct stat info;
    if (op != EPOLL_CTL_ADD || !(event->events & EPOLLIN) || fstat(fd, &info) != 0) return 0;
    return S_ISSOCK(info.st_mode) || S_ISFIFO(info.st_mode);
  }
  // TIOCGPTN succeeds on a pty master only.
  unsigned int pty_number;
  if (strcmp(mode, "pty-writer-mod") == 0) {
    if (op != EPOLL_CTL_MOD || !(event->events & EPOLLOUT) || ioctl(fd, TIOCGPTN, &pty_number) != 0) return 0;
    const char *skip = getenv("FAIL_EPOLL_CTL_SKIP");
    return writer_mods++ >= (skip ? atoi(skip) : 0);
  }
  long failing_op = strcmp(mode, "pty-reader-add") == 0 ? EPOLL_CTL_ADD : EPOLL_CTL_MOD;
  return op == failing_op && (event->events & EPOLLIN) && ioctl(fd, TIOCGPTN, &pty_number) == 0;
}

long syscall(long number, ...) {
  va_list ap;
  va_start(ap, number);
  long a1 = va_arg(ap, long), a2 = va_arg(ap, long), a3 = va_arg(ap, long);
  long a4 = va_arg(ap, long), a5 = va_arg(ap, long), a6 = va_arg(ap, long);
  va_end(ap);
  if (number == SYS_epoll_ctl && should_fail(a2, (int)a3, (struct epoll_event *)a4)) {
    errno = ENOSPC;
    return -1;
  }
  if (!real_syscall) real_syscall = (long (*)(long, ...))dlsym(RTLD_NEXT, "syscall");
  return real_syscall(number, a1, a2, a3, a4, a5, a6);
}

int kill(pid_t pid, int signal) {
  static int (*real_kill)(pid_t, int);
  if (signal == SIGKILL && getenv("FAIL_SIGKILL")) {
    errno = EPERM;
    return -1;
  }
  if (!real_kill) real_kill = (int (*)(pid_t, int))dlsym(RTLD_NEXT, "kill");
  return real_kill(pid, signal);
}

static void fail_pidfd_open(unsigned error) {
  // Spelled out: the kernel's headers are not installed everywhere.
  struct { unsigned short code; unsigned char jt, jf; unsigned k; } filter[] = {
    {0x20, 0, 0, 0},                  // load the syscall number
    {0x15, 0, 1, 434},                // pidfd_open?
    {0x06, 0, 0, 0x00050000 | error}, // fail
    {0x06, 0, 0, 0x7fff0000},         // allow
  };
  struct { unsigned short len; void *filter; } program = {4, filter};
  if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) || prctl(PR_SET_SECCOMP, 2, &program)) abort();
}

__attribute__((constructor)) static void on_load(void) {
  if (getenv("PIDFD_OPEN_ESRCH")) fail_pidfd_open(ESRCH);
  if (getenv("STOP_TRACED") && ptrace(PTRACE_TRACEME, 0, 0, 0) == 0) raise(SIGUSR1);
}

static __thread int is_retry;

int waitid(idtype_t type, id_t id, siginfo_t *info, int options) {
  static int (*real_waitid)(idtype_t, id_t, siginfo_t *, int);
  const char *error = getenv("FAIL_WAITID");
  if (error && (strcmp(error, "ENOSYS") == 0 || (is_retry = !is_retry))) {
    errno = strcmp(error, "ENOSYS") == 0 ? ENOSYS : EINTR;
    return -1;
  }
  if (!real_waitid) real_waitid = (int (*)(idtype_t, id_t, siginfo_t *, int))dlsym(RTLD_NEXT, "waitid");
  return real_waitid(type, id, info, options);
}

pid_t wait4(pid_t pid, int *status, int options, struct rusage *usage) {
  static pid_t (*real_wait4)(pid_t, int *, int, struct rusage *);
  static int waits;
  is_retry = 0;
  if (getenv("LOSE_PIDFD_OPEN") && syscall(SYS_gettid) == getpid()) {
    int nth = waits++;
    if (nth == 0) {
      fail_pidfd_open(ENOSYS);
    } else if (nth == 1) {
      *status = 0;
      return 0;
    }
  }
  if (!real_wait4) real_wait4 = (pid_t (*)(pid_t, int *, int, struct rusage *))dlsym(RTLD_NEXT, "wait4");
  return real_wait4(pid, status, options, usage);
}
`;

// The argument selects what to construct; the report is the error it threw
// plus how many fds and Subprocess/Terminal wrappers outlive it, relative to a
// baseline taken just before. Both classes create their prototype (which
// heapStats counts under the class name) lazily, so the baseline is taken
// after materializing it. Releases that happen asynchronously (the child's
// pidfd once its exit is reaped, a wrapper that becomes collectable only then)
// get a bounded window; whatever is still there when it lapses is reported.
const FIXTURE = /* js */ `
import { readdirSync, readFileSync, readlinkSync } from "node:fs";
import { heapStats } from "bun:jsc";
const kind = process.argv[2];
// Not what another thread has open for a moment: libc asks /sys how many processors there are.
const lasts = fd => { try { return !readlinkSync("/proc/self/fd/" + fd).startsWith("/sys/"); } catch { return false; } };
const openFds = () => readdirSync("/proc/self/fd").filter(lasts).length;
// Running or zombie. The kernel lists them per spawning thread, which is this one, unless it was built without
// CONFIG_PROC_CHILDREN. Then every process is asked for its parent, the field after its parenthesized name and state.
const children = () => {
  try {
    return readFileSync("/proc/self/task/" + process.pid + "/children", "utf8").split(" ").filter(Boolean);
  } catch {}
  return readdirSync("/proc").filter(pid => {
    if (!/^\\d+$/.test(pid)) return false;
    try {
      const stat = readFileSync("/proc/" + pid + "/stat", "utf8");
      return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1] === String(process.pid);
    } catch {
      return false;
    }
  });
};
const wrappers = () => {
  const counts = heapStats().objectTypeCounts;
  return (counts.Subprocess ?? 0) + (counts.Terminal ?? 0);
};

// Parked on globalThis so the baseline keeps counting it: a local that is never
// read again is not kept alive across the awaits below.
globalThis.anchor = [];
if (kind.includes("terminal")) {
  globalThis.anchor.push(Bun.Terminal.prototype);
}
if (kind !== "terminal") {
  const child = Bun.spawn({ cmd: ["true"], stdin: "ignore", stdout: "ignore", stderr: "ignore" });
  globalThis.anchor.push(child);
  await child.exited;
}
// The first spawnSync of a process creates the loop it waits on, which stays. Without pipes: theirs are closed on
// the work pool, some time after the call.
const quiet = { cmd: ["true"], stdin: "ignore", stdout: "ignore", stderr: "ignore" };
if (kind.includes("unwatchable") || kind.startsWith("sync-") || kind.endsWith("-running")) Bun.spawnSync(quiet);
const fdBaseline = openFds();
const wrapperBaseline = wrappers();

// The terminal is reachable only from this call, so once it returns nothing
// but the terminal's own root on its wrapper can keep it.
function writeToTerminal(writes) {
  const seen = { closed: null, drains: 0 };
  const terminal = new Bun.Terminal({ data() {}, exit() {}, drain() { seen.drains++; } });
  for (let i = 0; i < writes; i++) terminal.write("x");
  seen.closed = terminal.closed;
  return seen;
}

let error = null;
let write;
let sync;
let onExit;
let shell;
try {
  switch (kind) {
    case "stdin-pipe":
      Bun.spawn({ cmd: ["true"], stdin: "pipe", stdout: "ignore", stderr: "ignore" });
      break;
    case "stdin-pipe-running":
      Bun.spawn({ cmd: ["sleep", "1000"], stdin: "pipe", stdout: "ignore", stderr: "ignore" });
      break;
    case "stdin-buffer":
      Bun.spawn({ cmd: ["true"], stdin: Buffer.from("data"), stdout: "ignore", stderr: "ignore" });
      break;
    case "stdin-buffer-running":
      // Nobody dies of SIGURG.
      Bun.spawn({
        cmd: ["sleep", "1000"],
        stdin: Buffer.from("data"),
        stdout: "ignore",
        stderr: "ignore",
        killSignal: "SIGURG",
      });
      break;
    case "sync-stdin-buffer":
      // The child outlives the call unless the call ends it.
      Bun.spawnSync({ cmd: ["sleep", "1000"], stdin: Buffer.from("data"), stdout: "pipe", stderr: "pipe" });
      break;
    // Each of these children outlives the call unless the call ends it, however late the call gets to watching it.
    case "unwatchable":
      await Bun.spawn({ cmd: ["sleep", "1000"], stdin: "ignore", stdout: "ignore", stderr: "ignore" }).exited;
      break;
    case "unwatchable-stdin-buffer":
      onExit = 0;
      Bun.spawn({
        cmd: ["sleep", "1000"],
        stdin: Buffer.from("data"),
        stdout: "pipe",
        stderr: "pipe",
        onExit() {
          onExit++;
        },
      });
      break;
    case "shell-unwatchable":
      shell = (await Bun.$\`sleep 1000\`.nothrow().quiet()).exitCode;
      break;
    case "shell-stdin-buffer-running":
      shell = (await Bun.$\`sleep 1000 < \${Buffer.from("data")}\`.nothrow().quiet()).exitCode;
      break;
    case "sync-unwatchable-stdin":
      // More than its pipes hold, so that it is still being written.
      Bun.spawnSync({ cmd: ["cat"], stdin: Buffer.alloc(4_000_000), stdout: "pipe", stderr: "pipe" });
      break;
    case "sync-unwatchable-output":
      // More than a pipe holds.
      Bun.spawnSync({ cmd: ["sh", "-c", "head -c 1000000 /dev/zero; exec sleep 1000"], stdout: "pipe", stderr: "pipe" });
      break;
    case "sync-unwatchable-timeout":
      Bun.spawnSync({ cmd: ["sleep", "1000"], stdin: "ignore", stdout: "ignore", stderr: "ignore", timeout: 1 });
      break;
    case "terminal":
      new Bun.Terminal({});
      break;
    case "spawn-terminal":
      Bun.spawn({ cmd: ["true"], terminal: {} });
      break;
    case "terminal-write":
      write = writeToTerminal(1);
      break;
    case "terminal-write-twice":
      write = writeToTerminal(2);
      break;
  }
} catch (e) {
  error = { code: e.code, message: e.message };
}
if (kind === "sync-stdin-buffer") {
  // Read before anything else runs: spawnSync has no later moment to clean up in.
  sync = {
    children: children().length,
    next: Bun.spawnSync({ cmd: ["echo", "next"], stderr: "pipe" }).stdout.toString(),
  };
} else if (kind === "stdin-buffer-running") {
  // This one is watched, so the event loop is what reaps it.
  const deadline = performance.now() + 2000;
  while (children().length > 0 && performance.now() < deadline) await Bun.sleep(5);
  sync = { children: children().length, next: Bun.spawnSync(quiet).exitCode };
} else if (kind.includes("unwatchable") || kind.endsWith("-running")) {
  // A call without pipes or a timeout waits for its child without registering it.
  sync = { children: children().length, next: Bun.spawnSync(quiet).exitCode };
}
// What the call left behind. FAIL_SIGKILL=1 goes for this too.
for (const pid of children()) process.kill(Number(pid), process.env.FAIL_SIGKILL ? "SIGTERM" : "SIGKILL");
const deadline = performance.now() + 2000;
while ((openFds() > fdBaseline || wrappers() > wrapperBaseline) && performance.now() < deadline) {
  Bun.gc(true);
  await Bun.sleep(5);
}
console.log(JSON.stringify({ error, write, sync, onExit, shell, leakedFds: openFds() - fdBaseline, leakedWrappers: wrappers() - wrapperBaseline }));
`;

let dir: ReturnType<typeof tempDir> | undefined;

beforeAll(async () => {
  if (!isLinux || !cc) return;
  dir = tempDir("poll-start-error", { "shim.c": SHIM_C, "fixture.js": FIXTURE });
  await using ccProc = Bun.spawn({
    cmd: [cc, "-shared", "-fPIC", "-o", join(String(dir), "shim.so"), join(String(dir), "shim.c"), "-ldl"],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [ccOut, ccErr, ccExit] = await Promise.all([ccProc.stdout.text(), ccProc.stderr.text(), ccProc.exited]);
  if (ccExit !== 0) throw new Error(`shim compile failed: ${ccErr || ccOut}`);
});

afterAll(() => {
  dir?.[Symbol.dispose]();
});

async function runFixture(kind: string, env: Record<string, string> = {}) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "fixture.js", kind],
    cwd: String(dir),
    env: { ...bunEnv, ...env, LD_PRELOAD: join(String(dir), "shim.so") },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  let report: unknown = stdout;
  try {
    report = JSON.parse(stdout);
  } catch {}
  return { report, stderr, exitCode };
}

describe.skipIf(!isLinux || !cc)(
  "a pipe writer whose event loop registration fails leaves its fd to the caller",
  () => {
    test.concurrent("Bun.spawn with stdin: 'pipe' closes the stdin pipe exactly once", async () => {
      expect(await runFixture("stdin-pipe")).toEqual({
        report: {
          error: { code: "ENOSPC", message: "ENOSPC: no space left on device, epoll_ctl" },
          leakedFds: 0,
          leakedWrappers: 0,
        },
        stderr: "",
        exitCode: 0,
      });
    });

    test.concurrent("Bun.spawn with stdin: 'pipe' ends its child", async () => {
      expect(await runFixture("stdin-pipe-running")).toEqual({
        report: {
          error: { code: "ENOSPC", message: "ENOSPC: no space left on device, epoll_ctl" },
          sync: { children: 0, next: 0 },
          leakedFds: 0,
          leakedWrappers: 0,
        },
        stderr: "",
        exitCode: 0,
      });
    });

    test.concurrent(
      "Bun.spawn with a buffer stdin closes the stdin pipe exactly once and releases the Subprocess",
      async () => {
        // On Linux a buffer stdin normally travels through a memfd and never gets
        // a writer; disabling that takes the pipe writer path every other
        // platform uses.
        expect(await runFixture("stdin-buffer", { BUN_FEATURE_FLAG_DISABLE_MEMFD: "1" })).toEqual({
          report: {
            error: { code: "ENOSPC", message: "ENOSPC: no space left on device, epoll_ctl" },
            leakedFds: 0,
            leakedWrappers: 0,
          },
          stderr: "",
          exitCode: 0,
        });
      },
    );

    // The call throws, so nobody is handed the child to end it another way than with its killSignal.
    test.concurrent("Bun.spawn with a buffer stdin ends a child that its killSignal does not", async () => {
      expect(await runFixture("stdin-buffer-running", { BUN_FEATURE_FLAG_DISABLE_MEMFD: "1" })).toEqual({
        report: {
          error: { code: "ENOSPC", message: "ENOSPC: no space left on device, epoll_ctl" },
          sync: { children: 0, next: 0 },
          leakedFds: 0,
          leakedWrappers: 0,
        },
        stderr: "",
        exitCode: 0,
      });
    });

    // A sync Subprocess has no wrapper for the GC to finalize, and the call that made it is the only one that can reap
    // its child. What it left registered on spawnSync's loop was still there for the next call.
    test.concurrent("Bun.spawnSync with a buffer stdin ends its child and releases its pipes", async () => {
      expect(await runFixture("sync-stdin-buffer", { BUN_FEATURE_FLAG_DISABLE_MEMFD: "1" })).toEqual({
        report: {
          error: { code: "ENOSPC", message: "ENOSPC: no space left on device, epoll_ctl" },
          sync: { children: 0, next: "next\n" },
          leakedFds: 0,
          leakedWrappers: 0,
        },
        stderr: "",
        exitCode: 0,
      });
    });

    test.concurrent("new Bun.Terminal() closes the pty fds exactly once", async () => {
      expect(await runFixture("terminal")).toEqual({
        report: { error: { message: "Failed to start terminal writer" }, leakedFds: 0, leakedWrappers: 0 },
        stderr: "",
        exitCode: 0,
      });
    });
  },
);

// A child whose exit cannot be registered for was reported as exited with that error while it was still running, and
// nothing reaped it afterwards. Bun.spawnSync blocked in wait4() instead, where nothing serves the child's stdio and
// no timeout applies: a child that reads its stdin or fills a pipe never exits. Either way the child is ended now.
describe.skipIf(!isLinux || !cc)(
  "a child whose pidfd fails to register with the event loop is ended and reaped",
  () => {
    test.concurrent.each([
      ["Bun.spawn", "unwatchable"],
      ["Bun.spawnSync of a child that reads its stdin", "sync-unwatchable-stdin"],
      ["Bun.spawnSync of a child that fills its stdout", "sync-unwatchable-output"],
      ["Bun.spawnSync with a timeout", "sync-unwatchable-timeout"],
    ])("%s", async (_, kind) => {
      // The one let through is the fixture's own child, which it takes its baseline after.
      const env = { FAIL_EPOLL_CTL: "pidfd-add", FAIL_EPOLL_CTL_SKIP: "1", BUN_FEATURE_FLAG_DISABLE_MEMFD: "1" };
      expect(await runFixture(kind, env)).toEqual({
        report: {
          error: { code: "ENOSPC", message: "ENOSPC: no space left on device, epoll_ctl" },
          sync: { children: 0, next: 0 },
          leakedFds: 0,
          leakedWrappers: 0,
        },
        stderr: "",
        exitCode: 0,
      });
    });
  },
);

// Its pidfd stayed registered, so this thread raced the waiter thread for the exit, and the loop stayed alive.
test.skipIf(!isLinux || !cc)("a child that moves from its pidfd to the waiter thread exits once", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const env = { PATH: process.env.PATH };
       const child = Bun.spawn({ cmd: ["cat"], env, stdin: "pipe", stdout: "ignore" });
       await Bun.spawn({ cmd: ["true"], env }).exited;
       await Bun.spawn({ cmd: ["true"], env }).exited;
       child.stdin.end();
       console.log(await child.exited);`,
    ],
    env: {
      ...bunEnv,
      FAIL_EPOLL_CTL: "pty-writer-mod",
      LOSE_PIDFD_OPEN: "1",
      LD_PRELOAD: join(String(dir), "shim.so"),
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
});

// The waiter thread posted the exit to the loop of the call that had ended, and the program kept waiting for it.
test.skipIf(!isLinux || !cc)("a child that Bun.spawnSync gave up doesn't keep the program waiting", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const env = { PATH: process.env.PATH };
       try {
         Bun.spawnSync({ cmd: ["sleep", "0.2"], env, stdin: Buffer.from("text"), stdout: "ignore" });
       } catch (error) {
         console.log(error.code);
       }
       await new Promise(() => {});`,
    ],
    env: {
      ...bunEnv,
      BUN_FEATURE_FLAG_DISABLE_MEMFD: "1",
      BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1",
      FAIL_SIGKILL: "1",
      LD_PRELOAD: join(String(dir), "shim.so"),
    },
    stdout: "pipe",
    stderr: "ignore",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect({ stdout, exitCode }).toEqual({ stdout: "ENOSPC\n", exitCode: 13 });
});

// After ENOSYS the thread reaps the child itself, and the exit is reported before the loop has polled the channel.
test.skipIf(!isLinux || !cc).concurrent.each([
  ["ENOSYS", "advanced", "reaped"],
  ["ENOSYS", "json", "reaped"],
  ["EINTR", "json", "zombie"],
])("the last messages arrive if the waiter thread's waitid fails with %s (%s)", async (error, serialization, state) => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const env = { ...process.env, LD_PRELOAD: undefined };
       const messages = [];
       const { promise: disconnected, resolve: onDisconnect } = Promise.withResolvers();
       const child = Bun.spawn({
         cmd: [process.execPath, "-e", "process.send('first'); process.send({ second: 2 }); process.send('last');"],
         env,
         serialization: ${JSON.stringify(serialization)},
         ipc: (message, subprocess) => messages.push([message, subprocess === child]),
         onDisconnect,
       });
       function state() {
         try {
           const stat = require("node:fs").readFileSync("/proc/" + child.pid + "/stat", "latin1");
           // With one thread left.
           return /^\\d+ \\(.*\\) Z (?:-?\\d+ ){16}1 /s.test(stat) ? "zombie" : "running";
         } catch {
           return "reaped";
         }
       }
       for (const deadline = Date.now() + 30_000; state() === "running"; Bun.sleepSync(1)) {
         if (Date.now() > deadline) throw new Error("the child is still running");
       }
       // The thread looks at its processes in the order they came, and this call waits for it to get to the last one.
       Bun.spawnSync({ cmd: ["true"], env, timeout: 30_000 });
       const before = state();
       await disconnected;
       console.log(JSON.stringify({ before, messages, exitCode: await child.exited, connected: child.connected }));`,
    ],
    env: {
      ...bunEnv,
      BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1",
      FAIL_EPOLL_CTL: "pty-writer-mod",
      FAIL_WAITID: error,
      LD_PRELOAD: join(String(dir), "shim.so"),
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const messages = ["first", { second: 2 }, "last"].map(message => [message, true]);
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: JSON.stringify({ before: state, messages, exitCode: 0, connected: false }) + "\n",
    stderr: "",
    exitCode: 0,
  });
});

// waitid() tells a tracer of the stop, whatever it asks for.
test.skipIf(!isLinux || !cc)("the waiter thread does not take a traced child that has stopped for dead", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const env = { PATH: process.env.PATH };
       const traced = { ...env, LD_PRELOAD: ${JSON.stringify(join(String(dir), "shim.so"))}, STOP_TRACED: "1" };
       const child = Bun.spawn({ cmd: ["true"], env: traced, ipc() {} });
       const state = () => /\\) (\\w) /.exec(require("node:fs").readFileSync("/proc/" + child.pid + "/stat", "latin1"))[1];
       for (const deadline = Date.now() + 30_000; state() !== "t"; Bun.sleepSync(1)) {
         if (Date.now() > deadline) throw new Error("the state of the child is " + state());
       }
       await Bun.spawn({ cmd: ["true"], env, ipc() {} }).exited;
       child.kill("SIGKILL");
       await child.exited;
       console.log(child.signalCode);`,
    ],
    env: { ...bunEnv, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "SIGKILL\n", stderr: "", exitCode: 0 });
});

// The event loop watched fd 0 for its exit.
test.skipIf(!isLinux || !cc).concurrent.each([
  ["Bun.spawn", `Bun.spawn({ cmd: ["sh", "-c", "exit 3"], env, onExit: (_, code) => console.log(code) });`],
  ["Bun.$", `console.log((await Bun.$\`sh -c "exit 3"\`.env(env).nothrow()).exitCode);`],
])("%s reports the exit of a child that has no pidfd", async (_, code) => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", `const env = { PATH: process.env.PATH }; ${code}`],
    env: {
      ...bunEnv,
      FAIL_EPOLL_CTL: "pty-writer-mod",
      PIDFD_OPEN_ESRCH: "1",
      LD_PRELOAD: join(String(dir), "shim.so"),
    },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "3\n", stderr: "", exitCode: 0 });
});

// Both at once. The exit was reported, which runs onExit, with the writer's error already thrown: onExit's call took the
// exception with it, and Bun.spawn returned nothing at all to a caller that went on to crash on it.
test.skipIf(!isLinux || !cc)(
  "Bun.spawn throws when neither its child's pidfd nor its stdin writer registers",
  async () => {
    const env = {
      FAIL_EPOLL_CTL: "pidfd-and-writer-add",
      FAIL_EPOLL_CTL_SKIP: "1",
      BUN_FEATURE_FLAG_DISABLE_MEMFD: "1",
    };
    expect(await runFixture("unwatchable-stdin-buffer", env)).toEqual({
      report: {
        error: { code: "ENOSPC", message: "ENOSPC: no space left on device, epoll_ctl" },
        sync: { children: 0, next: 0 },
        onExit: 1,
        leakedFds: 0,
        leakedWrappers: 0,
      },
      stderr: "",
      exitCode: 0,
    });
  },
);

test.skipIf(!isLinux || !cc)("child_process emits error, exit and close when the pidfd fails to register", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const child = require("child_process").spawn("sleep", ["30"]);
       for (const event of ["error", "exit", "close"]) child.on(event, () => console.log(event));`,
    ],
    env: { ...bunEnv, FAIL_EPOLL_CTL: "pidfd-add", LD_PRELOAD: join(String(dir), "shim.so") },
    stderr: "inherit",
  });
  expect(await proc.stdout.text()).toBe("error\nexit\nclose\n");
  expect(await proc.exited).toBe(0);
});

// The shell did not finish a command whose exit came with an error, and left one it gave up on starting to its SIGTERM
// and unreaped.
describe.skipIf(!isLinux || !cc)("a shell command is ended, reaped and finished", () => {
  test.concurrent.each([
    ["whose pidfd fails to register", "shell-unwatchable", { FAIL_EPOLL_CTL: "pidfd-add", FAIL_EPOLL_CTL_SKIP: "1" }],
    ["whose stdin writer fails to register", "shell-stdin-buffer-running", { BUN_FEATURE_FLAG_DISABLE_MEMFD: "1" }],
  ])("%s", async (_, kind, env) => {
    expect(await runFixture(kind, env)).toEqual({
      report: { error: null, sync: { children: 0, next: 0 }, shell: 1, leakedFds: 0, leakedWrappers: 0 },
      stderr: "",
      exitCode: 0,
    });
  });
});

// The same goes for what the CLI runs: it reported the script as failed and exited, and the script ran on.
describe.skipIf(!isLinux || !cc)("a script whose pidfd fails to register with the event loop is ended", () => {
  test.concurrent.each([
    ["run --parallel forever", "pidfd-add"],
    ["run --filter=* forever", "pidfd-add"],
    ["install", "pidfd-add"],
    // The first one aborts the run before the second one is started.
    ["run --parallel forever again", "first-pidfd-add"],
  ])("bun %s", async (args, mode) => {
    using project = tempDir("unwatchable-script", { "watched": "" });
    // By then its parent is somebody else, so it is told by its command line.
    const watched = join(String(project), "watched");
    const forever = `exec tail -f ${watched}`;
    await Bun.write(
      join(String(project), "package.json"),
      JSON.stringify({ name: "unwatchable-script", scripts: { forever, again: forever, postinstall: forever } }),
    );
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...args.split(" ")],
      cwd: String(project),
      env: { ...bunEnv, FAIL_EPOLL_CTL: mode, LD_PRELOAD: join(String(dir), "shim.so") },
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
      timeout: 30_000,
      killSignal: "SIGKILL",
    });
    let exitCode: number | undefined;
    let left: string[] = [];
    try {
      exitCode = await proc.exited;
    } finally {
      left = readdirSync("/proc").filter(pid => {
        try {
          return /^\d+$/.test(pid) && readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(watched);
        } catch {
          return false;
        }
      });
      for (const pid of left) process.kill(Number(pid), "SIGKILL");
    }
    expect({ left: left.length, failed: exitCode !== 0, signal: proc.signalCode }).toEqual({
      left: 0,
      failed: true,
      signal: null,
    });
  });
});

describe.skipIf(!isLinux || !cc)("what bun run prints when a registration with the event loop fails", () => {
  async function run(args: string, env: Record<string, string>) {
    const scripts = { say: "echo out; echo err >&2", wait: "exec sleep 30" };
    using project = tempDir("unwatchable-output", {
      "package.json": JSON.stringify({ name: "root", workspaces: ["a", "b"], scripts }),
      "a/package.json": JSON.stringify({ name: "a", scripts }),
      "b/package.json": JSON.stringify({ name: "b", scripts }),
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "run", ...args.split(" ")],
      cwd: String(project),
      env: { ...bunEnv, ...env, LD_PRELOAD: join(String(dir), "shim.so") },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  test.concurrent.each([
    ["--parallel say", "say | out\n", "say | err\nsay | Done\n"],
    ["--sequential say", "say | out\n", "say | err\nsay | Done\n"],
    ["--filter=a say", "a say: out\na say: err\na say: Exited with code 0\n", ""],
  ])("the output of a script whose pipes are not watched: %s", async (args, stdout, stderr) => {
    const result = await run(args, { FAIL_EPOLL_CTL: "output-reader-add" });
    expect({ ...result, stderr: result.stderr.replace(/ in [\d.]+m?s$/m, "") }).toEqual({
      stdout,
      stderr,
      exitCode: 0,
    });
  });

  test.concurrent("--filter draws no frame before it has started what it can", async () => {
    const { stdout, exitCode } = await run("--filter=* wait", { FAIL_EPOLL_CTL: "pidfd-add", FORCE_COLOR: "1" });
    expect(stdout).toContain("Error");
    expect(stdout).not.toContain("Waiting for");
    expect(exitCode).toBe(1);
  });
});

// Ending such a child takes a SIGKILL, and reaping it a wait for that to take effect. One that cannot be signalled
// would be waited for until it exits by itself, with the thread blocked or no deadline to end the wait: it is left.
describe.skipIf(!isLinux || !cc)("a child that has to be ended and cannot be signalled is not waited for", () => {
  const unwatchable = { FAIL_EPOLL_CTL: "pidfd-add", FAIL_EPOLL_CTL_SKIP: "1" };
  test.concurrent.each([
    ["Bun.spawnSync of a child whose pidfd fails to register", "sync-unwatchable-timeout", unwatchable, 0],
    ["Bun.spawnSync whose stdin writer fails to register", "sync-stdin-buffer", {}, "next\n"],
  ])("%s", async (_, kind, env, next) => {
    expect(await runFixture(kind, { ...env, FAIL_SIGKILL: "1", BUN_FEATURE_FLAG_DISABLE_MEMFD: "1" })).toEqual({
      report: {
        error: { code: "ENOSPC", message: "ENOSPC: no space left on device, epoll_ctl" },
        sync: { children: 1, next },
        leakedFds: 0,
        leakedWrappers: 0,
      },
      stderr: "",
      exitCode: 0,
    });
  });
});

// The POSIX reader used to report a failed registration by calling on_reader_error
// from inside start(), and start() still returned Ok. Terminal's reader
// callbacks end by releasing the reader's ref, which the constructor used to
// take only after start() returned: the release freed the Terminal while the
// constructor was still using it. A reader that ends during the constructor's
// first read (the injected EPOLL_CTL_MOD failure) did not free early. It left
// a constructed Terminal that was already dead and could never be collected.
describe.skipIf(!isLinux || !cc)("a Bun.Terminal whose reader fails to register with the event loop", () => {
  describe.each(["pty-reader-add", "pty-reader-mod"])("FAIL_EPOLL_CTL=%s", mode => {
    test.concurrent.each([
      ["new Bun.Terminal()", "terminal"],
      ["Bun.spawn() with terminal options", "spawn-terminal"],
    ])("%s throws and releases the pty", async (_, kind) => {
      expect(await runFixture(kind, { FAIL_EPOLL_CTL: mode })).toEqual({
        report: { error: { message: "Failed to start terminal reader" }, leakedFds: 0, leakedWrappers: 0 },
        stderr: "",
        exitCode: 0,
      });
    });
  });
});

// Here the writer starts fine. The registration that fails is the re-arm that
// write() makes after it queued the byte. The writer reports the error and the
// terminal closes itself inside write(), with the byte still queued. Those
// bytes can never drain: they must not root the closed terminal's wrapper
// again, and no drain may follow the exit callback.
describe.skipIf(!isLinux || !cc)("a Bun.Terminal whose writer fails to re-arm its poll inside write()", () => {
  test.concurrent.each([
    ["the first write", "terminal-write", "0"],
    // The first write re-arms fine, so its byte is queued and its drain is
    // owed when the second one fails.
    ["a write behind queued bytes", "terminal-write-twice", "1"],
  ])("%s releases the terminal", async (_, kind, skip) => {
    expect(await runFixture(kind, { FAIL_EPOLL_CTL: "pty-writer-mod", FAIL_EPOLL_CTL_SKIP: skip })).toEqual({
      report: { error: null, write: { closed: true, drains: 0 }, leakedFds: 0, leakedWrappers: 0 },
      stderr: "",
      exitCode: 0,
    });
  });
});
