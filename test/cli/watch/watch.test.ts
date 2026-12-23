import type { Subprocess } from "bun";
import { spawn } from "bun";
import { afterEach, expect, it } from "bun:test";
import { bunEnv, bunExe, isLinux, isMacOS, isWindows, libcPathForDlopen, tempDir, tmpdirSync } from "harness";
import {
  closeSync,
  copyFileSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";

let watchee: Subprocess;

function stdoutWaiter(proc: Subprocess<"ignore", "pipe", any>) {
  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  let output = "";
  return {
    waitFor: async (needle: string) => {
      while (!output.includes(needle)) {
        const { value, done } = await reader.read();
        if (done) throw new Error(`stream closed, output so far: ${JSON.stringify(output)}`);
        output += decoder.decode(value, { stream: true });
      }
    },
    release: () => reader.releaseLock(),
    output: () => output,
  };
}

/** One write. `Bun.write()` writes and then truncates, which can be a second restart, or one that reads half of each. */
function save(path: string, contents: string) {
  writeFileSync(path, contents.padEnd(statSync(path).size), { flag: "r+" });
}

for (const dir of ["dir", "©️"]) {
  it(`should watch files${dir === "dir" ? "" : " (non-ascii path)"}`, async () => {
    const cwd = join(tmpdirSync(), dir);
    const path = join(cwd, "watchee.js");

    const source = (i: number) => `console.log(${i}, __dirname);`;

    let i = 0;
    await Bun.write(path, source(i));
    await Bun.sleep(1000);
    watchee = spawn({
      cwd,
      cmd: [bunExe(), "--watch", "watchee.js"],
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
      stdin: "ignore",
    });

    for await (const line of watchee.stdout as ReadableStream<Uint8Array>) {
      if (i == 10) break;
      var str = new TextDecoder().decode(line);
      expect(str).toContain(`${i} ${cwd}`);
      i++;
      save(path, source(i));
    }
    rmSync(path);
  }, 10000);
}

afterEach(async () => {
  // SIGKILL, not the default SIGTERM: the wedge fixtures below register a
  // SIGTERM handler and never yield, so SIGTERM can't kill them — a leaked
  // pair spins at full CPU until someone notices. Await the exit so a test
  // failure can't strand the child past the suite.
  if (watchee) {
    watchee.kill("SIGKILL");
    await watchee.exited;
    watchee = undefined!;
  }
});

it.skipIf(isWindows)(
  "process.exit() in a watch kill-signal handler never returns to JS",
  async () => {
    using dir = tempDir("watch-exit-in-sigterm", {
      "exiter.js": `process.on("SIGTERM", () => {
  process.exit(0);
  require("fs").writeFileSync("should-not-write.txt", "hello");
});
process.on("SIGTERM", () => {
  require("fs").writeFileSync("second-listener-ran.txt", "hello");
});
setImmediate(() => console.log("started"));
setInterval(() => {}, 1000);
`,
    });
    const cwd = String(dir);
    const path = join(cwd, "exiter.js");
    watchee = spawn({
      cwd,
      cmd: [bunExe(), "--watch", "exiter.js"],
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
      stdin: "ignore",
    });
    let starts = 0;
    let touched = false;
    const decoder = new TextDecoder();
    await (async () => {
      // Output written before this reader attaches waits in the kernel pipe
      // buffer, so no start can be missed. Lines are reassembled across chunk
      // boundaries before matching.
      let buffered = "";
      for await (const chunk of watchee.stdout as ReadableStream<Uint8Array>) {
        buffered += decoder.decode(chunk);
        let newline;
        while ((newline = buffered.indexOf("\n")) !== -1) {
          const line = buffered.slice(0, newline);
          buffered = buffered.slice(newline + 1);
          if (line.includes("started") && ++starts === 2) return;
          if (starts === 1 && !touched) {
            touched = true;
            // First boot seen: touch the file to trigger the kill-signal reload.
            save(path, (await Bun.file(path).text()) + "\n// touched");
          }
        }
      }
      // The child exiting before the reload start is a failure of the watch
      // path itself; without this the absent-file expects below pass vacuously.
      throw new Error(`watchee stdout ended after ${starts} start(s); expected 2`);
    })();
    expect(await Bun.file(join(cwd, "should-not-write.txt")).exists()).toBe(false);
    expect(await Bun.file(join(cwd, "second-listener-ran.txt")).exists()).toBe(false);
  },
  10000,
);

// While one thread is inside execve(2), Linux fails every clone(CLONE_FS) in
// the process with EAGAIN until the exec has killed the other threads
// (fs/exec.c check_unsafe_exec, kernel/fork.c copy_fs). The --watch reload
// runs execve on the watcher thread, so a GC marker or worker thread that the
// JS thread spawned at that moment failed, and WTF::Thread::create aborted the
// process. The fixture keeps the JS thread inside pthread_create for the whole
// run and records the first failure in a file that outlives each exec'd image.
it.skipIf(!isLinux)(
  "a --watch reload does not fail pthread_create on the other threads",
  async () => {
    using dir = tempDir("watch-reload-pthread-create", {
      "spinner.js": `import { spawnThreadsForTesting } from "bun:internal-for-testing";
import { openSync } from "node:fs";
const fd = openSync("failures.txt", "a");
console.log("started");
for (;;) spawnThreadsForTesting(1000, fd, 2);
`,
    });
    const cwd = String(dir);
    const path = join(cwd, "spinner.js");
    const proc = spawn({
      cwd,
      cmd: [bunExe(), "--watch", "--no-clear-screen", "spinner.js"],
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
      stdin: "ignore",
    });
    watchee = proc;
    const reader = proc.stdout.getReader();
    const decoder = new TextDecoder();
    let output = "";
    const waitForStarts = async (count: number) => {
      while (output.split("started\n").length - 1 < count) {
        const { value, done } = await reader.read();
        // stdout survives the exec, so a closed pipe means the process died
        // instead of reloading.
        if (done) throw new Error(`watchee exited after ${count - 1} reload(s): ${JSON.stringify(output)}`);
        output += decoder.decode(value, { stream: true });
      }
    };

    const reloads = 8;
    await waitForStarts(1);
    for (let i = 1; i <= reloads; i++) {
      save(path, (await Bun.file(path).text()) + `// touch ${i}\n`);
      await waitForStarts(i + 1);
    }
    reader.releaseLock();
    proc.kill("SIGKILL");
    await proc.exited;

    expect(await Bun.file(join(cwd, "failures.txt")).text()).toBe("");
  },
  30000,
);

// The two tests below build an LD_PRELOAD shim around the libc calls that Watcher::init() and
// start() make on Linux. NO_CORE_C disables core files, which CI's runner would flag as a crash.
const cc = Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");
const NO_CORE_C = /* c */ `
#include <sys/resource.h>
__attribute__((constructor)) static void no_core(void) {
  struct rlimit rl = {0, 0};
  setrlimit(RLIMIT_CORE, &rl);
}
`;

async function compileShim(dir: string): Promise<string> {
  const shimPath = join(dir, "shim.so");
  await using ccProc = Bun.spawn({
    cmd: [cc!, "-shared", "-fPIC", "-o", shimPath, join(dir, "shim.c"), "-ldl", "-lpthread"],
    env: bunEnv,
    stderr: "pipe",
    stdout: "pipe",
  });
  const [ccOut, ccErr, ccExit] = await Promise.all([ccProc.stdout.text(), ccProc.stderr.text(), ccProc.exited]);
  if (ccExit !== 0) throw new Error(`shim compile failed: ${ccErr || ccOut}`);
  return shimPath;
}

async function runWatcheeWithShim(dir: string, shimPath: string, args: string[]) {
  const existing = bunEnv.LD_PRELOAD;
  await using proc = Bun.spawn({
    // --debug-crash-handler-use-trace-string skips the debug build's slow
    // backtrace symbolication so an aborting child exits promptly.
    cmd: [bunExe(), "--debug-crash-handler-use-trace-string", ...args],
    cwd: dir,
    env: { ...bunEnv, LD_PRELOAD: existing ? `${shimPath}:${existing}` : shimPath },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode, signalCode: proc.signalCode };
}

// Watcher::start() must propagate a failed thread spawn as an Err through its
// Result return instead of aborting inside start() with `.expect()`. The shim
// arms on inotify_init1 (which Watcher::init() calls on Linux immediately
// before start()) and fails the very next pthread_create.
it.skipIf(!isLinux || !cc)("propagates FileWatcher thread spawn failure instead of panicking in start()", async () => {
  const SHIM_C = /* c */ `
#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <pthread.h>
${NO_CORE_C}
static int (*real_inotify_init1)(int);
static int (*real_pthread_create)(pthread_t *, const pthread_attr_t *, void *(*)(void *), void *);
static volatile int armed = 0;

int inotify_init1(int flags) {
  if (!real_inotify_init1) real_inotify_init1 = dlsym(RTLD_NEXT, "inotify_init1");
  /* Watcher::start() retries once on EAGAIN; fail both attempts. */
  armed = 2;
  return real_inotify_init1(flags);
}

int pthread_create(pthread_t *t, const pthread_attr_t *a, void *(*f)(void *), void *arg) {
  if (!real_pthread_create) real_pthread_create = dlsym(RTLD_NEXT, "pthread_create");
  if (armed) {
    armed--;
    return EAGAIN;
  }
  return real_pthread_create(t, a, f, arg);
}
`;
  using dir = tempDir("watch-spawn-fail", {
    "shim.c": SHIM_C,
    "watchee.js": "console.log('unreachable');\n",
  });
  const shimPath = await compileShim(String(dir));
  const { stdout, stderr, exitCode } = await runWatcheeWithShim(String(dir), shimPath, ["--watch", "watchee.js"]);

  // The .expect("spawn FileWatcher thread") panic inside start() must be gone;
  // the error now reaches the caller, which reports it by errno name.
  expect(stderr).not.toContain("spawn FileWatcher thread");
  expect(stderr).toContain("Failed to start File Watcher: EAGAIN");
  expect(stdout).not.toContain("unreachable");
  expect(exitCode).not.toBe(0);
});

// EMFILE means the user is out of inotify instances or the process is out of file descriptors.
it.skipIf(!isLinux || !cc)("prints an error and exits with code 1 when inotify_init1 fails", async () => {
  using dir = tempDir("watch-init-fail", {
    "shim.c": /* c */ `
#include <errno.h>
${NO_CORE_C}
int inotify_init1(int flags) {
  (void)flags;
  errno = EMFILE;
  return -1;
}
`,
    "watchee.js": "console.log('unreachable');\n",
  });
  const shimPath = await compileShim(String(dir));
  expect(await runWatcheeWithShim(String(dir), shimPath, ["--watch", "watchee.js"])).toEqual({
    stdout: "",
    stderr: "error: Failed to enable File Watcher: EMFILE\n",
    exitCode: 1,
    signalCode: null,
  });
});

it.skipIf(isWindows)("--watch reports an error when its executable was deleted", async () => {
  using dir = tempDir("watch-exe-removed", {
    "app/entry.js": `console.log("iter first"); setInterval(() => {}, 1000);`,
  });
  const exe = join(String(dir), basename(bunExe()));
  copyFileSync(bunExe(), exe);
  const proc = spawn({
    // The flag skips a debug build's slow crash symbolication.
    cmd: [exe, "--debug-crash-handler-use-trace-string", "--watch", "entry.js"],
    cwd: join(String(dir), "app"),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
  });
  watchee = proc;
  const stderr = proc.stderr.text();

  const { waitFor, release } = stdoutWaiter(proc);
  await waitFor("iter first");
  release();

  rmSync(exe);
  save(join(String(dir), "app", "entry.js"), `console.log("iter second");`);

  expect(await stderr).toContain(`error: Failed to reload "${exe}`);
  expect(await stderr).toContain(`ENOENT (execve)`);
  expect(await proc.exited).toBe(1);
});

// On Windows, the first --watch process acts as a manager that restarts the script in a child process on every change.
it.skipIf(!isWindows)("--watch reports an error when its executable was renamed", async () => {
  // Windows can keep the renamed executable mapped briefly after the manager exits, so ignore a failed delete.
  const dir = tempDir("watch-exe-renamed", {
    "app/entry.js": `console.log("iter first"); setInterval(() => {}, 1000);`,
  });
  try {
    const exe = join(String(dir), basename(bunExe()));
    copyFileSync(bunExe(), exe);
    await using proc = spawn({
      cmd: [exe, "--watch", "entry.js"],
      cwd: join(String(dir), "app"),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
      stdin: "ignore",
    });
    const stderr = proc.stderr.text();

    const { waitFor, release } = stdoutWaiter(proc);
    await waitFor("iter first");
    release();

    renameSync(exe, exe + ".renamed");
    save(join(String(dir), "app", "entry.js"), `console.log("iter second");`);

    expect((await stderr).replaceAll("\r\n", "\n")).toBe(`error: Failed to start "${exe}": ENOENT (CreateProcessW)\n`);
    expect(await proc.exited).toBe(1);
  } finally {
    try {
      rmSync(String(dir), { recursive: true, force: true });
    } catch {}
  }
});

// The listeners of the kill signal are the last JavaScript that runs before the process starts again. A signal that
// arrives while they run used to be queued for a loop that did not turn again.
for (const [how, statement] of [
  ["returns", ""],
  ["calls process.exit()", "process.exit();"],
]) {
  it.skipIf(isWindows)(
    `a SIGTERM that arrives while --watch restarts the process ends it (the listener ${how})`,
    async () => {
      using dir = tempDir("watch-sigterm-during-restart", {
        "script.js": `
          const { spawnSync } = require("node:child_process");
          process.on("SIGTERM", () => {
            spawnSync("kill", ["-TERM", String(process.pid)]);
            ${statement}
          });
          setImmediate(() => console.log("ready"));
          setInterval(() => {}, 1000);
        `,
      });
      const proc = (watchee = spawn({
        cmd: [bunExe(), "--watch", "--no-clear-screen", "script.js"],
        cwd: String(dir),
        env: bunEnv,
        stdout: "pipe",
        stderr: "inherit",
        stdin: "ignore",
      }));
      const { waitFor, release, output } = stdoutWaiter(proc);
      await waitFor("ready\n");
      const path = join(String(dir), "script.js");
      save(path, readFileSync(path, "utf8") + "\n");
      await waitFor("ready\nready\n").catch(() => proc.exited);
      release();
      expect({ output: output(), signalCode: proc.signalCode }).toEqual({ output: "ready\n", signalCode: "SIGTERM" });
    },
  );

  // Node restarts the script whatever its listener does.
  it.skipIf(isWindows)(
    `a SIGTERM that the listener sends to its own process does not stop the restart (the listener ${how})`,
    async () => {
      using dir = tempDir("watch-sigterm-to-self-during-restart", {
        "script.js": `
          process.on("SIGTERM", () => {
            process.kill(process.pid, "SIGTERM");
            ${statement}
          });
          setImmediate(() => console.log("ready"));
          setInterval(() => {}, 1000);
        `,
      });
      const proc = (watchee = spawn({
        cmd: [bunExe(), "--watch", "--no-clear-screen", "script.js"],
        cwd: String(dir),
        env: bunEnv,
        stdout: "pipe",
        stderr: "inherit",
        stdin: "ignore",
      }));
      const { waitFor, release } = stdoutWaiter(proc);
      await waitFor("ready\n");
      const path = join(String(dir), "script.js");
      save(path, readFileSync(path, "utf8") + "\n");
      await waitFor("ready\nready\n");
      release();
    },
  );
}

it.skipIf(isWindows)("a SIGTERM whose listener has run does not stop the next restart", async () => {
  using dir = tempDir("watch-sigterm-seen", {
    "script.js": `
      process.on("SIGTERM", () => setImmediate(() => console.log("seen")));
      setImmediate(() => console.log("ready"));
      setInterval(() => {}, 1000);
    `,
  });
  const proc = (watchee = spawn({
    cmd: [bunExe(), "--watch", "--watch-kill-signal", "SIGINT", "--no-clear-screen", "script.js"],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "inherit",
    stdin: "ignore",
  }));
  const { waitFor, release } = stdoutWaiter(proc);
  await waitFor("ready\n");
  proc.kill("SIGTERM");
  await waitFor("ready\nseen\n");
  const path = join(String(dir), "script.js");
  save(path, readFileSync(path, "utf8") + "\n");
  await waitFor("ready\nseen\nready\n");
  release();
});

// The watcher's thread starts the process again if the kill signal has no listeners, and if the script is busy.
for (const killSignal of ["SIGINT", "SIGTERM"]) {
  for (const sender of ["another process", "the script"]) {
    it.skipIf(isWindows)(
      `a SIGTERM that ${sender} sent ${sender === "the script" ? "does not stop" : "ends"} a busy script that --watch restarts (the kill signal is ${killSignal})`,
      async () => {
        using dir = tempDir("watch-sigterm-of-busy-script", {
          "script.js": `
            process.on("SIGTERM", () => {});
            ${sender === "the script" ? `process.kill(process.pid, "SIGTERM");` : ""}
            console.log("ready");
            const end = Date.now() + 30_000;
            while (Date.now() < end) {}
          `,
        });
        const proc = (watchee = spawn({
          cmd: [bunExe(), "--watch", "--watch-kill-signal", killSignal, "--no-clear-screen", "script.js"],
          cwd: String(dir),
          env: bunEnv,
          stdout: "pipe",
          stderr: "inherit",
          stdin: "ignore",
        }));
        const { waitFor, release, output } = stdoutWaiter(proc);
        await waitFor("ready\n");
        if (sender === "another process") proc.kill("SIGTERM");
        const path = join(String(dir), "script.js");
        save(path, readFileSync(path, "utf8") + "\n");
        await waitFor("ready\nready\n").catch(() => proc.exited);
        release();
        expect({ output: output(), signalCode: proc.signalCode }).toEqual(
          sender === "the script"
            ? { output: "ready\nready\n", signalCode: null }
            : { output: "ready\n", signalCode: "SIGTERM" },
        );
      },
    );
  }
}

// A script that registers a SIGTERM handler and then spins in synchronous
// code must still restart on file change: the watcher thread posts the reload
// to the JS thread first (so listeners can run), but forces the reload itself
// after a bounded grace window when the JS thread never drains the task.
it("--watch forces a restart when the kill-signal listener thread is stuck in sync code", async () => {
  using dir = tempDir("watch-busy-sigterm", {
    "busy.js": `
      process.on("SIGTERM", () => {});
      console.log("iter first");
      // The busy loop never yields to the event loop, so the posted
      // HotReloadTask cannot run and the watcher-thread fallback must
      // fire. Self-limiting: it spins far past the 500ms fallback window
      // but exits on its own, so a leaked watch pair cannot burn CPU
      // forever if the test dies before killing it.
      const end = Date.now() + 30_000;
      while (Date.now() < end) {}
      process.exit(1);
    `,
  });

  watchee = spawn({
    cmd: [bunExe(), "--watch", "busy.js"],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "inherit",
  });

  const { waitFor, release } = stdoutWaiter(watchee);

  await waitFor("iter first");
  save(
    join(String(dir), "busy.js"),
    `process.on("SIGTERM", () => {});
     console.log("iter second");
     process.exit(0);`,
  );
  await waitFor("iter second");

  release();
  watchee.kill("SIGKILL");
  await watchee.exited;
}, 30000);

// Same fallback, but the wedge is *inside* the handler rather than before
// the posted task drains: the emit-flag stays true for the handler's full
// synchronous duration, and the grace thread must still force the reload
// when the handler never returns.
it("--watch forces a restart when the kill-signal handler itself never returns", async () => {
  using dir = tempDir("watch-sigterm-wedged-handler", {
    "busy.js": `
      process.on("SIGTERM", () => {
        const end = Date.now() + 30_000;
        while (Date.now() < end) {}
        process.exit(1);
      });
      setImmediate(() => console.log("iter first"));
      setInterval(() => {}, 1000);
    `,
  });

  watchee = spawn({
    cmd: [bunExe(), "--watch", "busy.js"],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "inherit",
  });

  const { waitFor, release } = stdoutWaiter(watchee);

  await waitFor("iter first");
  save(
    join(String(dir), "busy.js"),
    `console.log("iter second");
     process.exit(0);`,
  );
  await waitFor("iter second");

  release();
  watchee.kill("SIGKILL");
  await watchee.exited;
}, 30000);

// With colors enabled, a reload also clears the terminal. The forced reload
// runs on the grace thread, which has its own thread-local Output state; the
// clear used to write through that thread's never-initialized writers and
// segfault instead of restarting.
it("--watch forced restart clears the terminal when colors are enabled", async () => {
  using dir = tempDir("watch-busy-sigterm-clear-screen", {
    "busy.js": `
      process.on("SIGTERM", () => {});
      console.log("iter first");
      const end = Date.now() + 30_000;
      while (Date.now() < end) {}
      process.exit(1);
    `,
  });

  const env: typeof bunEnv = { ...bunEnv, FORCE_COLOR: "1" };
  delete env.NO_COLOR;
  // stderr is piped, not inherited: the clear sequence below would otherwise
  // wipe the terminal running the test suite.
  const proc = spawn({
    cmd: [bunExe(), "--watch", "busy.js"],
    cwd: String(dir),
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  watchee = proc;
  const stderr = proc.stderr.text();

  const { waitFor, release, output } = stdoutWaiter(proc);

  await waitFor("iter first");
  save(
    join(String(dir), "busy.js"),
    `process.on("SIGTERM", () => {});
     console.log("iter second");
     process.exit(0);`,
  );
  await waitFor("iter second");

  release();
  proc.kill("SIGKILL");
  await proc.exited;

  const clearScreen = "\x1b[2J\x1b[3J\x1b[H";
  expect(output()).toContain(clearScreen);
  const [beforeReload, afterReload] = output().split(clearScreen);
  expect(beforeReload).toContain("iter first");
  expect(afterReload).toContain("iter second");
  expect(await stderr).toContain(clearScreen);
}, 30000);

// execve replaces the process without reaching on_exit(), so the compile
// cache must be flushed explicitly on the reload path; otherwise
// NODE_COMPILE_CACHE never writes anything under --watch.
it("NODE_COMPILE_CACHE persists across a --watch reload", async () => {
  using dir = tempDir("watch-compile-cache", {
    "dep.js": `module.exports = 1;`,
    "app.js": `require("./dep.js"); console.log("iter first");`,
  });
  const cacheDir = join(String(dir), ".cc");

  watchee = spawn({
    cmd: [bunExe(), "--watch", "app.js"],
    cwd: String(dir),
    env: { ...bunEnv, NODE_COMPILE_CACHE: cacheDir },
    stdout: "pipe",
    stderr: "inherit",
  });

  const { waitFor, release } = stdoutWaiter(watchee);

  await waitFor("iter first");
  save(join(String(dir), "app.js"), `require("./dep.js"); console.log("iter second");`);
  await waitFor("iter second");

  release();
  watchee.kill("SIGKILL");
  await watchee.exited;

  // The first iteration persisted before execve; the <version-tag>/<hash>
  // files must now exist on disk.
  const entries = readdirSync(cacheDir, { recursive: true, withFileTypes: true });
  expect(entries.filter(e => e.isFile()).length).toBeGreaterThan(0);
}, 30000);

// NODE_CHANNEL_FD survives in environ across execve; the fd it names must
// survive too, so the reloaded image re-attaches to a live socket instead
// of a closed one and the parent keeps receiving 'message' events.
it.skipIf(isWindows)(
  "IPC to the parent survives a --watch reload",
  async () => {
    using dir = tempDir("watch-ipc-reload", {
      "app.js": `process.send?.("iter first"); setInterval(() => {}, 1000);`,
    });

    const messages: string[] = [];
    watchee = spawn({
      cmd: [bunExe(), "--watch", "app.js"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "inherit",
      stderr: "inherit",
      ipc(message) {
        messages.push(String(message));
      },
    });

    const deadline = Date.now() + 20000;
    while (!messages.includes("iter first") && Date.now() < deadline) await Bun.sleep(10);
    expect(messages).toContain("iter first");

    save(join(String(dir), "app.js"), `process.send?.("iter second");`);
    while (!messages.includes("iter second") && Date.now() < deadline) await Bun.sleep(10);
    expect(messages).toContain("iter second");

    watchee.kill("SIGKILL");
    await watchee.exited;
  },
  30000,
);

// The files and directories a process holds open, as (fd, path) pairs. Linux
// reads /proc, macOS asks lsof (the kernel has no per-process fd listing
// there). lsof also lists the cwd, the executable and mapped libraries under
// the fd names "cwd", "txt" and "mem"; a numbered fd is a real descriptor.
function openFds(pid: number): { fd: string; path: string }[] {
  if (isLinux) {
    const fdDir = `/proc/${pid}/fd`;
    return readdirSync(fdDir).flatMap(fd => {
      // The process is live, so an fd listed a moment ago can be closed by
      // the time it is read. A closed fd is not a held path.
      try {
        return [{ fd, path: readlinkSync(join(fdDir, fd)) }];
      } catch {
        return [];
      }
    });
  }
  const out = Bun.spawnSync({ cmd: ["lsof", "-Ffn", "-p", String(pid)], stdout: "pipe", stderr: "ignore" });
  const fds: { fd: string; path: string }[] = [];
  let fd = "";
  for (const line of out.stdout.toString().split("\n")) {
    if (line.startsWith("f")) fd = line.slice(1);
    else if (line.startsWith("n/")) fds.push({ fd, path: line.slice(1) });
  }
  return fds;
}

function openPaths(pid: number): string[] {
  return openFds(pid).map(e => e.path);
}

// Watch mode used to make the resolver keep every directory and symlink
// descriptor it opened, most of them under node_modules, which the watcher
// never registers. On macOS each one is an fd for the life of the dev
// server, and a monorepo with the isolated linker reached tens of thousands
// of them (#42702).
for (const [mode, args] of [
  ["--watch", ["--watch", "--no-clear-screen", "main.ts"]],
  ["--hot", ["--hot", "--no-clear-screen", "main.ts"]],
  ["test --watch", ["test", "--watch", "main.test.ts"]],
] as const) {
  it.skipIf(isWindows || (isMacOS && !Bun.which("lsof")))(
    `${mode} holds no file descriptors for paths under node_modules`,
    async () => {
      using dir = tempDir("watch-node-modules-fds", {
        "main.ts": `import { x } from "dep";
import { y } from "dep2";
console.log("ready", x, y);
setInterval(() => {}, 1e6);
`,
        "main.test.ts": `import { test } from "bun:test";
import { x } from "dep";
import { y } from "dep2";
test("ready", () => console.log("ready", x, y));
`,
        "node_modules/dep/package.json": JSON.stringify({
          name: "dep",
          type: "module",
          exports: { ".": { import: "./dist/esm/index.js" } },
        }),
        "node_modules/dep/dist/esm/index.js": "export const x = 1;",
        // The layout of the isolated linker: the real package lives under
        // node_modules/.bun and node_modules/dep2 is a symlink to it.
        "node_modules/.bun/dep2@1.0.0/node_modules/dep2/package.json": JSON.stringify({
          name: "dep2",
          type: "module",
          main: "./dist/index.js",
        }),
        "node_modules/.bun/dep2@1.0.0/node_modules/dep2/dist/index.js": "export const y = 2;",
      });
      const cwd = realpathSync(String(dir));
      symlinkSync(join(".bun", "dep2@1.0.0", "node_modules", "dep2"), join(cwd, "node_modules", "dep2"));

      watchee = spawn({
        cwd,
        cmd: [bunExe(), ...args],
        env: bunEnv,
        stdout: "pipe",
        stderr: "inherit",
        stdin: "ignore",
      });
      const waiter = stdoutWaiter(watchee);
      await waiter.waitFor("ready 1 2");

      const held = openPaths(watchee.pid);
      waiter.release();

      // stdin, stdout and stderr are always there, so an empty list means the
      // listing failed rather than that nothing is held.
      expect(held.length).toBeGreaterThan(0);
      expect(held.filter(p => p.startsWith(cwd) && p.includes("node_modules"))).toEqual([]);
    },
  );
}

// A --watch reload replaces the process image in the same pid. The watcher
// once opened the directory without O_CLOEXEC, and the reload on macOS kept
// it: one leaked directory fd per reload (#42700). The reload now closes
// every fd, so the flag has its own test below.
const watchCloexecFiles = {
  "dep.ts": `export const x = 1;`,
  "main.ts": `import { x } from "./dep";\nconsole.log("started", x);\nsetInterval(() => {}, 1e6);\n`,
};

// The numbered fds of `pid` under `cwd`, keyed by the path relative to it
// ("/" is the directory itself). The watcher thread registers the entrypoint,
// its import and their directory after the script starts, so this polls until
// all three are open.
async function watchedFds(pid: number, cwd: string): Promise<Map<string, string[]>> {
  for (;;) {
    const watched = new Map<string, string[]>();
    for (const { fd, path } of openFds(pid)) {
      if (!/^\d+$/.test(fd)) continue;
      if (path !== cwd && !path.startsWith(cwd + "/")) continue;
      const rel = path.slice(cwd.length) || "/";
      watched.set(rel, [...(watched.get(rel) ?? []), fd]);
    }
    if (watched.size >= 3) return watched;
    await Bun.sleep(10);
  }
}

// The leak as the issue reports it: the count of fds on the project directory
// after two reloads must equal the count after the first start.
it.skipIf(isWindows || (isMacOS && !Bun.which("lsof")))(
  "--watch reload does not leak the watched directory fd",
  async () => {
    using dir = tempDir("watch-cloexec-reload", watchCloexecFiles);
    const cwd = realpathSync(String(dir));
    watchee = spawn({
      cwd,
      cmd: [bunExe(), "--watch", "--no-clear-screen", "main.ts"],
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
      stdin: "ignore",
    });
    const out = stdoutWaiter(watchee);
    await out.waitFor("started 1");
    const before = (await watchedFds(watchee.pid, cwd)).get("/")!.length;

    for (let i = 2; i <= 3; i++) {
      save(join(cwd, "dep.ts"), `export const x = ${i};`);
      await out.waitFor(`started ${i}`);
    }
    const after = (await watchedFds(watchee.pid, cwd)).get("/")!.length;
    out.release();

    expect(before).toBe(1);
    expect(after).toBe(before);
  },
);

// The flag itself. The reload closes an fd without it, so this reads
// O_CLOEXEC from /proc for every fd the watcher holds instead of counting
// fds across reloads.
it.skipIf(!isLinux)("watcher opens the watched directory and files with O_CLOEXEC", async () => {
  using dir = tempDir("watch-cloexec", watchCloexecFiles);
  const cwd = realpathSync(String(dir));
  watchee = spawn({
    cwd,
    cmd: [bunExe(), "--watch", "--no-clear-screen", "main.ts"],
    env: bunEnv,
    stdout: "pipe",
    stderr: "inherit",
    stdin: "ignore",
  });
  const out = stdoutWaiter(watchee);
  await out.waitFor("started 1");
  const watched = await watchedFds(watchee.pid, cwd);
  out.release();

  const O_CLOEXEC = 0o2000000;
  const flagsOf = (fds: string[]) =>
    fds.map(fd => {
      const fdinfo = readFileSync(`/proc/${watchee.pid}/fdinfo/${fd}`, "utf8");
      return parseInt(/flags:\s*(\d+)/.exec(fdinfo)![1], 8) & O_CLOEXEC;
    });
  expect(Object.fromEntries([...watched].sort().map(([rel, fds]) => [rel, flagsOf(fds)]))).toEqual({
    "/": [O_CLOEXEC],
    "/dep.ts": [O_CLOEXEC],
    "/main.ts": [O_CLOEXEC],
  });
});

// Makes close_range(2) fail with ENOSYS on every thread of this process and
// in the images that replace it, as on a kernel older than 5.11 or under a
// seccomp policy that does not list it. The reload then has no single syscall
// that marks every fd close-on-exec.
const blockCloseRange = `
function blockCloseRange() {
  const { dlopen, ptr } = require("bun:ffi");
  const { symbols } = dlopen(process.env.LIBC_PATH, {
    prctl: { args: ["int", "u64", "u64", "u64", "u64"], returns: "int" },
    syscall: { args: ["u64", "u64", "u64", "ptr"], returns: "i64" },
  });
  // struct sock_filter { u16 code; u8 jt; u8 jf; u32 k; }
  const filter = new DataView(new ArrayBuffer(4 * 8));
  const instructions = [
    [0x20, 0, 0, 0], // load the syscall number
    [0x15, 0, 1, 436], // skip the next instruction unless it is close_range
    [0x06, 0, 0, 0x00050000 | 38], // SECCOMP_RET_ERRNO | ENOSYS
    [0x06, 0, 0, 0x7fff0000], // SECCOMP_RET_ALLOW
  ];
  instructions.forEach(([code, jt, jf, k], i) => {
    filter.setUint16(i * 8, code, true);
    filter.setUint8(i * 8 + 2, jt);
    filter.setUint8(i * 8 + 3, jf);
    filter.setUint32(i * 8 + 4, k, true);
  });
  // struct sock_fprog { u16 len; struct sock_filter *filter; }
  const program = new BigUint64Array([BigInt(instructions.length), BigInt(ptr(filter))]);
  const PR_SET_NO_NEW_PRIVS = 38, SECCOMP_SET_MODE_FILTER = 1, SECCOMP_FILTER_FLAG_TSYNC = 1;
  const SYS_seccomp = process.arch === "x64" ? 317 : 277;
  return (
    symbols.prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) === 0 &&
    // The watcher thread makes the reload, so the filter goes on all threads.
    symbols.syscall(SYS_seccomp, SECCOMP_SET_MODE_FILTER, SECCOMP_FILTER_FLAG_TSYNC, ptr(program)) === 0n
  );
}
`;

// The new image of a reload keeps stdin, stdout, stderr and the IPC channel,
// and no other fd. Each image here holds three kinds of fd that are not
// close-on-exec: 16 from libc open(2), which a native addon or bun:ffi calls,
// the pty of a Bun.Terminal, and two that the parent passed on. macOS has no
// close_range(2), and Linux runs here without it (#51666). The restart after
// a crash is made in a signal handler and has its own way to close them.
for (const trigger of ["a change", "a crash"] as const) {
  it.skipIf(isWindows || (isMacOS && !Bun.which("lsof")))(
    `--watch reload after ${trigger} closes the file descriptors of the image it replaces`,
    async () => {
      const source = (boot: string | number) => `${blockCloseRange}
const blocked = process.platform === "linux" && blockCloseRange();
const fs = require("node:fs");
const { join } = require("node:path");
const { dlopen } = require("bun:ffi");
const libc = dlopen(process.env.LIBC_PATH, { open: { args: ["cstring", "int"], returns: "int" } });
const marker = Buffer.from(join(import.meta.dir, "marker") + "\\0");
globalThis.held = Array.from({ length: 16 }, () => libc.symbols.open(marker, 0));
globalThis.terminal = new Bun.Terminal({ cols: 80, rows: 24 });
const boot = ${boot};
console.log("close_range blocked=" + blocked + " pid=" + process.pid + " boot " + boot + ".");
if (${trigger === "a crash"} && boot === 1) {
  fs.writeFileSync(join(import.meta.dir, "crashed"), "");
  require("bun:internal-for-testing").crash_handler.segfault();
}
setInterval(() => {}, 1e6);
`;
      const bootAfterCrash = `fs.existsSync(join(import.meta.dir, "crashed")) ? 2 : 1`;
      using dir = tempDir("watch-reload-fds", {
        "app.js": source(trigger === "a crash" ? bootAfterCrash : 1),
        "marker": "",
        "passed-on": "",
      });
      const cwd = realpathSync(String(dir));
      const passedOn = openSync(join(cwd, "passed-on"), "r");
      try {
        watchee = spawn({
          cwd,
          // The first flag skips a debug build's slow crash symbolication.
          cmd: [bunExe(), "--debug-crash-handler-use-trace-string", "--watch", "--no-clear-screen", "app.js"],
          env: {
            ...bunEnv,
            LIBC_PATH: libcPathForDlopen(),
            BUN_CRASH_REPORT_URL: "",
            BUN_ENABLE_CRASH_REPORTING: "0",
          },
          // The crash report goes to stderr.
          stdio: ["ignore", "pipe", trigger === "a crash" ? "ignore" : "inherit", passedOn, passedOn],
        });
      } finally {
        closeSync(passedOn);
      }
      const out = stdoutWaiter(watchee as Subprocess<"ignore", "pipe", any>);

      // What the image holds once it has opened its own fds. stdio is not
      // counted: the test runner can itself run on a pty. Nor is the master
      // side of the pty, which a container names /dev/pts/ptmx.
      const held = () => {
        const fds = openFds(watchee.pid).filter(({ fd }) => Number(fd) >= 3);
        return {
          marker: fds.filter(({ path }) => path === join(cwd, "marker")).length,
          pty: fds.filter(({ path }) => /^\/dev\/(pts\/|ttys)\d/.test(path)).length,
          passedOn: fds.filter(({ path }) => path === join(cwd, "passed-on")).length,
        };
      };

      const boots: ReturnType<typeof held>[] = [];
      if (trigger === "a crash") {
        await out.waitFor("boot 2.\n");
        boots.push(held());
      } else {
        for (let i = 1; i <= 3; i++) {
          if (i > 1) save(join(cwd, "app.js"), source(i));
          await out.waitFor(`boot ${i}.\n`);
          boots.push(held());
        }
      }
      out.release();

      const line = (i: number) => `close_range blocked=${isLinux} pid=${watchee.pid} boot ${i}.`;
      expect({ output: out.output().split("\n"), boots }).toEqual(
        trigger === "a crash"
          ? {
              output: [line(1), line(2), ""],
              boots: [{ marker: 16, pty: 1, passedOn: 0 }],
            }
          : {
              output: [line(1), line(2), line(3), ""],
              boots: [
                { marker: 16, pty: 1, passedOn: 2 },
                { marker: 16, pty: 1, passedOn: 0 },
                { marker: 16, pty: 1, passedOn: 0 },
              ],
            },
      );
    },
  );
}

// What three images of a watchee send over IPC: the first one, and the two
// that follow a change of app.js. `source(i)` is the text of image `i`.
async function ipcOfThreeBoots(source: (i: number) => string): Promise<string[]> {
  using dir = tempDir("watch-ipc-reload", { "app.js": source(1) });

  const messages: string[] = [];
  let received = Promise.withResolvers<string>();
  const closed = (why: string) => received.reject(new Error(`${why} after ${JSON.stringify(messages)}`));
  watchee = spawn({
    cmd: [bunExe(), "--watch", "--no-clear-screen", "app.js"],
    cwd: String(dir),
    env: { ...bunEnv, LIBC_PATH: libcPathForDlopen() },
    stdio: ["ignore", "inherit", "inherit"],
    ipc: message => received.resolve(String(message)),
    onDisconnect: () => closed("the IPC channel closed"),
    onExit: () => closed("the watchee exited"),
  });

  for (let i = 1; i <= 3; i++) {
    messages.push(await received.promise);
    if (i < 3) {
      received = Promise.withResolvers<string>();
      save(join(String(dir), "app.js"), source(i + 1));
    }
  }
  return messages;
}

// Without close_range(2) the reload marks each fd close-on-exec in a loop.
// The IPC channel is one of them and must lose the mark again.
it.skipIf(!isLinux)("IPC to the parent survives a --watch reload when close_range is blocked", async () => {
  const messages = await ipcOfThreeBoots(
    i => `${blockCloseRange}
process.send("boot ${i} close_range blocked=" + blockCloseRange());
setInterval(() => {}, 1e6);
`,
  );
  expect(messages).toEqual([
    "boot 1 close_range blocked=true",
    "boot 2 close_range blocked=true",
    "boot 3 close_range blocked=true",
  ]);
});

// macOS has no posix_spawn file action for an fd numbered OPEN_MAX (10240) or
// more, so the reload cannot name such an IPC channel as an fd to keep.
const highFd = 10300;

function canOpenFd(fd: number): boolean {
  if (isWindows) return false;
  const { dlopen } = require("bun:ffi") as typeof import("bun:ffi");
  const libc = dlopen(libcPathForDlopen(), {
    dup2: { args: ["int", "int"], returns: "int" },
    close: { args: ["int"], returns: "int" },
  });
  try {
    const opened = libc.symbols.dup2(1, fd) === fd;
    if (opened) libc.symbols.close(fd);
    return opened;
  } finally {
    libc.close();
  }
}

it.skipIf(!canOpenFd(highFd))(`IPC to the parent survives a --watch reload on fd ${highFd}`, async () => {
  // The first image moves the channel: each next image finds it on the high fd.
  const messages = await ipcOfThreeBoots(
    i => `
const { dlopen } = require("bun:ffi");
const libc = dlopen(process.env.LIBC_PATH, {
  dup2: { args: ["int", "int"], returns: "int" },
  getenv: { args: ["cstring"], returns: "cstring" },
  setenv: { args: ["cstring", "cstring", "int"], returns: "int" },
});
const channel = Number(libc.symbols.getenv(Buffer.from("NODE_CHANNEL_FD\\0")));
if (channel !== ${highFd}) {
  libc.symbols.dup2(channel, ${highFd});
  libc.symbols.setenv(Buffer.from("NODE_CHANNEL_FD\\0"), Buffer.from("${highFd}\\0"), 1);
}
process.send("boot ${i} channel=" + (channel === ${highFd} ? "high" : "low"));
setInterval(() => {}, 1e6);
`,
  );
  expect(messages).toEqual(["boot 1 channel=low", "boot 2 channel=high", "boot 3 channel=high"]);
});

// The reload names stdin, stdout and stderr as the fds to keep. macOS fails
// an exec that names a closed fd.
it.skipIf(isWindows)("--watch reloads when stdin is closed", async () => {
  using dir = tempDir("watch-reload-closed-stdin", {
    "app.js": `
const fs = require("node:fs");
fs.closeSync(0);
let stdin = "open";
try {
  fs.fstatSync(0);
} catch (error) {
  stdin = error.code;
}
console.log("boot 1 stdin=" + stdin);
setInterval(() => {}, 1e6);
`,
  });
  watchee = spawn({
    cmd: [bunExe(), "--watch", "--no-clear-screen", "app.js"],
    cwd: String(dir),
    env: bunEnv,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const out = stdoutWaiter(watchee as Subprocess<"ignore", "pipe", "inherit">);
  await out.waitFor("boot 1 stdin=");
  save(join(String(dir), "app.js"), `console.log("boot 2"); setInterval(() => {}, 1e6);`);
  await out.waitFor("boot 2\n");
  out.release();
  expect(out.output()).toBe("boot 1 stdin=EBADF\nboot 2\n");
});

// \`nohup bun --watch\`: the shell starts bun with SIGHUP ignored, and each
// new image must start with it ignored too. A hangup ends an image that
// starts with the default action.
it.skipIf(isWindows)("--watch reload keeps an inherited ignored signal ignored", async () => {
  const source = (i: number) =>
    `process.kill(process.pid, "SIGHUP"); console.log("boot ${i} outlived SIGHUP"); setInterval(() => {}, 1e6);`;
  using dir = tempDir("watch-reload-sigign", { "app.js": source(1) });
  watchee = spawn({
    cmd: ["sh", "-c", `trap "" HUP; exec "$0" --watch --no-clear-screen app.js`, bunExe()],
    cwd: String(dir),
    env: bunEnv,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const out = stdoutWaiter(watchee as Subprocess<"ignore", "pipe", "inherit">);
  await out.waitFor("boot 1 outlived SIGHUP\n");
  save(join(String(dir), "app.js"), source(2));
  await out.waitFor("boot 2 outlived SIGHUP\n");
  out.release();
  expect(out.output()).toBe("boot 1 outlived SIGHUP\nboot 2 outlived SIGHUP\n");
});
