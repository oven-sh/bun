import type { Subprocess } from "bun";
import { spawn } from "bun";
import { dlopen } from "bun:ffi";
import { afterEach, describe, expect, it } from "bun:test";
import { bunEnv, bunExe, isLinux, isMacOS, isWindows, tempDir, tmpdirSync } from "harness";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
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
import { inspect } from "node:util";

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

// A --watch reload is an execve of the same binary. Linux marks every fd
// close-on-exec with close_range() first, macOS has no such sweep, so an fd
// the watcher opened without O_CLOEXEC survives into the new image and the
// watcher opens another one: one leaked directory fd per reload (#42700).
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

// The flag itself. Linux hides the leak behind its close_range() sweep, so
// this reads O_CLOEXEC from /proc for every fd the watcher holds instead of
// counting fds across reloads.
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

// On Windows, a manager process starts it again.
it.skipIf(isWindows).each([[["--watch"]], [["run", "--watch"]], [["--watch", "--watch-preserve-output"]]])(
  "bun %j runs the file in its own process",
  async flags => {
    const source = (run: number) => `console.log("run ${run}:", process.pid); setInterval(() => {}, 1e6);`;
    using dir = tempDir("watch-one-process", { "main.js": source(1) });
    const proc = (watchee = spawn({
      cmd: [bunExe(), ...flags, "main.js"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
      stdin: "ignore",
    }));
    const { waitFor, output } = stdoutWaiter(proc);
    await waitFor("\n");
    save(join(String(dir), "main.js"), source(2));
    await waitFor("run 2: ");
    expect(output()).toStartWith(`run 1: ${proc.pid}\nrun 2: `);
  },
);

it.skipIf(!isWindows)("a file change after a handled Ctrl+C restarts the program", async () => {
  // A CI agent starts tests with Ctrl+C ignored, which children inherit.
  const { symbols } = dlopen("kernel32.dll", { SetConsoleCtrlHandler: { args: ["ptr", "i32"], returns: "i32" } });
  expect(symbols.SetConsoleCtrlHandler(null, 0)).not.toBe(0);
  using dir = tempDir("watch-change-after-control-c", {
    "main.js": `
      const fs = require("node:fs");
      if (fs.existsSync("handled.txt")) process.exit(42);
      const signature = { GenerateConsoleCtrlEvent: { args: ["u32", "u32"], returns: "i32" } };
      const { symbols } = require("bun:ffi").dlopen("kernel32.dll", signature);
      process.on("SIGINT", () => {
        fs.writeFileSync("handled.txt", "");
        // Nothing shows when the manager has seen Ctrl+C, so the change comes a while later, and until it is seen.
        setInterval(() => fs.appendFileSync(__filename, ";"), 500);
      });
      setInterval(() => {}, 1e6);
      symbols.GenerateConsoleCtrlEvent(0, 0);
    `,
  });
  await using proc = spawn({
    cmd: [bunExe(), "--watch", "main.js"],
    cwd: String(dir),
    env: bunEnv,
    terminal: { data() {} },
  });
  const exited = await proc.exited;
  proc.terminal?.close();
  expect(exited).toBe(42);
});

describe.concurrent("the watch mode of Node.js runs the file in a child process", () => {
  // Like a link named node, this asks for it. `bun --watch` alone does not.
  const nodeWatch = `--config-file=${join(import.meta.dir, "node-watch-config.json")}`;
  const watch = (dir: string, args: string[], env?: Record<string, string | undefined>) =>
    start(dir, [nodeWatch, ...args], env);
  function start(dir: string, args: string[], env: Record<string, string | undefined> = {}, argv0?: string) {
    const proc = spawn({
      cmd: [bunExe(), ...args],
      argv0,
      cwd: dir,
      env: { ...bunEnv, ...env },
      stdout: "pipe",
      stderr: "pipe",
      stdin: "ignore",
    });
    return {
      proc,
      ...stdoutWaiter(proc),
      write: (file: string, text: string) => Bun.write(join(dir, file), text),
      async [Symbol.asyncDispose]() {
        proc.kill("SIGKILL");
        await proc.exited;
      },
    };
  }
  const waiting = "Waiting for file changes before restarting...\n";

  it.skipIf(isWindows)("restarts for a file that changes before the watcher has heard of it", async () => {
    using dir = tempDir("watch-early-change", {
      "lib/a.js": `module.exports = 1;`,
      "main.js": `
        process.kill(process.ppid, "SIGSTOP");
        const a = require("./lib/a.js");
        if (a === 1) require("fs").writeFileSync(__dirname + "/lib/a.js", "module.exports = 2;");
        process.kill(process.ppid, "SIGCONT");
        console.log("a is " + a);
      `,
    });
    await using bun = watch(String(dir), ["--watch", "main.js"]);
    await bun.waitFor("a is 2\n");
    expect(bun.output()).toStartWith("a is 1\n");
  });

  it.skipIf(isWindows)("restarts for a file that keeps its size and its time", async () => {
    using dir = tempDir("watch-same-tick", {
      "lib/a.json": "0",
      "main.js": `
        const { writeFileSync, readFileSync } = require("fs");
        const file = __dirname + "/lib/a.json";
        const isFirstRun = readFileSync(file, "utf8") === "0";
        process.kill(process.ppid, "SIGSTOP");
        // Only the first write to a mapped page dates the file.
        const mapped = isFirstRun ? (writeFileSync(file, "0"), Bun.mmap(file)) : [];
        if (isFirstRun) mapped[0] = "1".charCodeAt();
        const a = require(file);
        mapped[0] = "2".charCodeAt();
        process.kill(process.ppid, "SIGCONT");
        console.log("a is " + a);
      `,
    });
    await using bun = watch(String(dir), ["--watch", "main.js"]);
    await bun.waitFor("a is 2\n");
    expect(bun.output()).toStartWith("a is 1\n");
  });

  it("hands the options of the config file to the program", async () => {
    using dir = tempDir("watch-config-file", {
      "c.json": JSON.stringify({ nodeOptions: { title: "from-file" }, watch: { watch: true } }),
      "main.js": `console.log(process.title, process.execArgv.join());`,
    });
    await using bun = start(String(dir), ["--watch", "--config-file=c.json", "main.js"]);
    await bun.waitFor(waiting);
    expect(bun.output()).toStartWith("from-file --title=from-file\n");
  });

  it.each([
    ["a worker starts", `change(); block();`, ""],
    ["a worker ends", `process.on("exit", () => (change(), block()));`, ""],
    ["a worker that had settled ends", `setTimeout(() => {}, 100); process.on("exit", () => (change(), block()));`, ""],
    ["it exits", "", `process.on("exit", () => (change(), block()));`],
  ])("lets the program finish if a file changes while %s", async (_, inWorker, inMain) => {
    using dir = tempDir("watch-finish", {
      "main.js": `require("./shared.js"); new (require("node:worker_threads").Worker)("./worker.js"); ${inMain}`,
      "worker.js": `require("./shared.js"); ${inWorker}`,
      "shared.js": `
        const isFirstRun = require("./a.json") === 0;
        globalThis.change = () => isFirstRun && require("fs").writeFileSync(__dirname + "/a.json", "1");
        // Longer than a program that has settled gets.
        globalThis.block = () => isFirstRun && Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 450);
      `,
      "a.json": "0",
    });
    await using bun = watch(String(dir), ["--watch", "main.js"]);
    await bun.waitFor("Restarting");
    expect(bun.output()).toStartWith("Completed running");
  });

  it("does not wait for a worker that ended with its parent", async () => {
    using dir = tempDir("watch-nested", {
      // Stands in for the watcher.
      "count.mjs": `
        import { spawn } from "node:child_process";
        import { text } from "node:stream/consumers";
        const env = { ...process.env, WATCH_REPORT_DEPENDENCIES: "1", BUN_INTERNAL_WATCHER_PID: process.pid, BUN_INTERNAL_WATCHER_FD: 3 };
        for (const name of ["./inner.js", "./outer.js"]) {
          const child = spawn(process.execPath, ["main.js", name], { env, stdio: ["ignore", "inherit", "inherit", "pipe"] });
          const records = (await text(child.stdio[3])).split("\\0");
          const count = notice => records.filter(record => record === notice + ":0:0:").length;
          console.log(JSON.stringify({ started: count(1), open: count(1) + count(2) - count(3) }));
        }`,
      "main.js": `const worker = new (require("node:worker_threads").Worker)(process.argv[2]); worker.on("message", () => worker.terminate());`,
      "outer.js": `const { Worker, parentPort } = require("node:worker_threads"); new Worker("./inner.js").on("message", () => parentPort.postMessage(0));`,
      // Termination does not interrupt a native call.
      "inner.js": `require("node:worker_threads").parentPort.postMessage(0); Bun.sleepSync(300);`,
    });
    await using proc = spawn({ cmd: [bunExe(), "count.mjs"], cwd: String(dir), env: bunEnv, stderr: "inherit" });
    const [alone, nested] = (await proc.stdout.text())
      .trim()
      .split("\n")
      .map(line => JSON.parse(line));
    expect(nested).toEqual({ started: alone.started + 1, open: alone.open });
    expect(await proc.exited).toBe(0);
  });

  it("prints the status lines of Node.js", async () => {
    using dir = tempDir("watch-status", { "main.ts": `const a: number = 1; console.log(a);` });
    const shown = inspect(join(realpathSync(String(dir)), "main.ts"));
    const command = inspect(join(realpathSync(String(dir)), "main.ts") + " x");
    await using bun = watch(String(dir), ["--watch", "main.ts", "x"]);
    await bun.waitFor(waiting);
    await bun.write("main.ts", `process.exit(3);`);
    await bun.waitFor(`Failed running ${command}. ${waiting}`);
    expect(bun.output()).toBe(
      `1\nCompleted running ${command}. ${waiting}` +
        `Change detected in ${shown}\nRestarting ${command}\nFailed running ${command}. ${waiting}`,
    );
  });

  it.each([
    [["--watch", "main.tsx"]],
    [["run", "--watch", "main.tsx"]],
    [["--watch", "run", "main"]],
    [["--watch", "run", "dev"]],
  ])("bun %j restarts for what it imports, requires and transpiles", async args => {
    using dir = tempDir("watch-kinds", {
      "package.json": JSON.stringify({
        scripts: { dev: `${JSON.stringify(bunExe())} ${JSON.stringify(nodeWatch)} --watch main.tsx` },
      }),
      "tsconfig.json": JSON.stringify({
        compilerOptions: { jsx: "react", jsxFactory: "h", paths: { "@/*": ["./lib/*"] } },
      }),
      "main.tsx": `
        import { a } from "@/a";
        import b from "./b.toml";
        import c from "./c.txt";
        const h = (tag: string) => tag;
        console.log(<p />, a, b.b, c, require("./d.json").d, (await import("./e")).e);
        setInterval(() => {}, 1e6);
      `,
      "lib/a.ts": `export const a: number = 0;`,
      "b.toml": `b = 0`,
      "c.txt": `0`,
      "d.json": `{ "d": 0 }`,
      "e.jsx": `export const e = 0;`,
    });
    await using bun = watch(String(dir), ["--no-orphans", ...args]);
    await bun.waitFor("p 0 0 0 0 0\n");
    await bun.write("lib/a.ts", `export const a: number = 1;`);
    await bun.waitFor("p 1 0 0 0 0\n");
    await bun.write("b.toml", `b = 1`);
    await bun.waitFor("p 1 1 0 0 0\n");
    await bun.write("c.txt", `1`);
    await bun.waitFor("p 1 1 1 0 0\n");
    await bun.write("d.json", `{ "d": 1 }`);
    await bun.waitFor("p 1 1 1 1 0\n");
    await bun.write("e.jsx", `export const e = 1;`);
    await bun.waitFor("p 1 1 1 1 1\n");
  });

  it.each([
    ["--preload", ["--preload", "./pre.ts"], {}],
    ["bunfig.toml", [], { "bunfig.toml": `preload = ["./pre.ts"]` }],
  ])("runs a preload of %s once per run and watches it", async (_, flags, files) => {
    using dir = tempDir("watch-preload", {
      "pre.ts": `console.log("pre 1");`,
      "main.ts": `console.log("main");`,
      ...files,
    });
    await using bun = watch(String(dir), ["--watch", ...flags, "main.ts"]);
    await bun.waitFor(waiting);
    expect(bun.output()).toStartWith("pre 1\nmain\nCompleted");
    await bun.write("pre.ts", `console.log("pre 2");`);
    await bun.waitFor("pre 2\nmain\n");
  });

  it.each([[["--watch", "main.ts"]], [["--watch", "run", "main"]], [["--watch", "--env-file=.env", "run", "main"]]])(
    "bun %j reads .env and bunfig.toml anew",
    async args => {
      using dir = tempDir("watch-env", {
        ".env": "A=1\nB=1",
        "bunfig.toml": `[define]\nC = "1"`,
        "main.ts": `console.log(process.env.A, process.env.B, C);`,
      });
      await using bun = watch(String(dir), args);
      await bun.waitFor("1 1 1\n");
      await bun.write("bunfig.toml", `[define]\nC = "2"`);
      await bun.write(".env", "A=2");
      await bun.write("main.ts", `console.log(process.env.A, process.env.B, C); `);
      await bun.waitFor("2 undefined 2\n");
    },
  );

  it("restarts for each file of --env-file=a,b", async () => {
    using dir = tempDir("watch-env-list", {
      "a.env": "A=1",
      "sub/b.env": "B=1",
      "main.ts": `console.log(process.env.A, process.env.B);`,
    });
    await using bun = watch(String(dir), ["--watch", "--env-file=a.env,sub/b.env", "main.ts"]);
    await bun.waitFor("1 1\n");
    await bun.write("a.env", "A=22");
    await bun.waitFor("22 1\n");
    await bun.write("sub/b.env", "B=33");
    await bun.waitFor("22 33\n");
  });

  it.each([
    ["a syntax error is fixed", { "dep.ts": "export const = ;" }],
    ["a missing file is made", {}],
  ])("restarts when %s", async (_, files) => {
    using dir = tempDir("watch-fixed", { "main.ts": `import { a } from "./dep"; console.log("got", a);`, ...files });
    await using bun = watch(String(dir), ["--watch", "main.ts"]);
    await bun.waitFor("Failed running");
    await bun.write("dep.ts", "export const a = 1;");
    await bun.waitFor("got 1\n");
  });

  it.each(["BUN_OPTIONS", "NODE_OPTIONS"])("takes --watch out of %s", async name => {
    using dir = tempDir("watch-options", {
      "main.ts": `console.log(JSON.stringify([process.env.${name}.trim(), process.execArgv.includes("--watch")]));`,
    });
    await using bun = watch(String(dir), ["main.ts"], { [name]: "--watch --no-deprecation" });
    await bun.waitFor(waiting);
    expect(bun.output()).toStartWith(`["--no-deprecation",false]\nCompleted`);
  });

  it.each([
    [["--watch", "main.test.js"]],
    [["--watch", "-e", `require("./main.test.js")`]],
    [["--watch", "test"]],
    [["--watch-path=.", "test"]],
  ])("bun %j has the flag in process.execArgv, and its children end with that in NODE_OPTIONS", async args => {
    using dir = tempDir("watch-exec-argv", {
      "leaf.js": "",
      "main.test.js": `
          const env = { ...process.env, NODE_OPTIONS: process.execArgv.map(it => JSON.stringify(it)).join(" ") };
          const { status } = require("child_process").spawnSync(process.execPath, ["leaf.js"], { env });
          console.log("flag", process.execArgv[0], "status", status);`,
    });
    await using bun = start(String(dir), args);
    await bun.waitFor("status 0\n");
    expect(bun.output()).toContain(`flag ${args[0]} status 0\n`);
  });

  it("watches what workers load, and keeps it from the messages of workers and forks", async () => {
    using dir = tempDir("watch-workers", {
      "main.js": `
        const { once } = require("node:events");
        const { Worker } = require("node:worker_threads");
        Promise.all([
          once(new Worker("./worker.js"), "message"),
          once(new globalThis.Worker("./web-worker.js"), "message").then(([event]) => [event.data]),
          once(require("node:child_process").fork("./fork.js"), "message"),
        ]).then(all => console.log(all.map(([first]) => first).join()));
      `,
      "worker.js": `require("node:worker_threads").parentPort.postMessage(require("./a.json"));`,
      "web-worker.js": `postMessage(require("./b.json")); setInterval(() => {}, 1e6);`,
      "fork.js": `process.send(require("./c.json"));`,
      "a.json": "0",
      "b.json": "0",
      "c.json": "0",
    });
    await using bun = watch(String(dir), ["--watch", "main.js"]);
    await bun.waitFor("0,0,0\n");
    await bun.write("a.json", "1");
    await bun.waitFor("1,0,0\n");
    await bun.write("b.json", "1");
    await bun.waitFor("1,1,0\n");
  });

  it.each([
    [[], {}, true],
    [["--no-clear-screen"], {}, false],
    [["--watch-preserve-output"], {}, false],
    [[], { BUN_CONFIG_NO_CLEAR_TERMINAL_ON_RELOAD: "1" }, false],
  ])("flags %j, environment %j: clears the screen: %p", async (flags, env, clears) => {
    using dir = tempDir("watch-clear", { "main.ts": `console.log("first");` });
    await using bun = watch(String(dir), ["--watch", ...flags, "main.ts"], {
      FORCE_COLOR: "1",
      NO_COLOR: undefined,
      ...env,
    });
    await bun.waitFor("first\n");
    await bun.write("main.ts", `console.log("second");`);
    await bun.waitFor("second\n");
    expect(bun.output().includes("\x1bc")).toBe(clears);
  });

  it.skipIf(isWindows)("waits for the listener of the kill signal, but not for ever", async () => {
    using dir = tempDir("watch-kill", {
      "main.js": `
        process.on("SIGTERM", () => setImmediate(() => console.log("cleaned up")));
        setInterval(() => {}, 1e6);
        console.log("first");
      `,
    });
    await using bun = watch(String(dir), ["--watch", "main.js"]);
    await bun.waitFor("first\n");
    await bun.write("main.js", `console.log("second");`);
    await bun.waitFor("second\n");
    expect(bun.output()).toContain("cleaned up\nWaiting for graceful termination...\n");
  });

  it.skipIf(isWindows).each(["SIGINT", "SIGTERM"] as const)(
    "hands %s to the program and exits like it",
    async signal => {
      using dir = tempDir("watch-signal", {
        "main.js": `
        process.on("${signal}", () => process.exit(7));
        setInterval(() => {}, 1e6);
        console.log("ready");
      `,
      });
      await using bun = watch(String(dir), ["--watch", "main.js"]);
      await bun.waitFor("ready\n");
      bun.proc.kill(signal);
      expect(await bun.proc.exited).toBe(7);
    },
  );

  it.skipIf(isWindows).each([
    ["Ctrl+C reaches the program once", 1, (proc: Subprocess) => proc.terminal!.write("\x03")],
    ["a SIGINT for the watcher reaches the program once", 1, (proc: Subprocess) => proc.kill("SIGINT")],
    ["a second SIGINT for the watcher reaches the program too", 2, (proc: Subprocess) => proc.kill("SIGINT")],
  ])("%s", async (_, times, interrupt) => {
    using dir = tempDir("watch-control-c", {
      "main.js": `
        let count = 0;
        // The watcher hands signals on in order, so a second SIGINT would come before this SIGTERM.
        const watcher = process.ppid === ${process.pid} ? process.pid : process.ppid;
        process.on("SIGINT", () => ++count <= ${times} && process.kill(watcher, count < ${times} ? "SIGINT" : "SIGTERM"));
        process.on("SIGTERM", () => process.exit(40 + count));
        setInterval(() => {}, 1e6);
        console.log("ready");
      `,
    });
    const ready = Promise.withResolvers<void>();
    let output = "";
    await using proc = spawn({
      cmd: [bunExe(), nodeWatch, "main.js"],
      cwd: String(dir),
      env: bunEnv,
      terminal: { data: (_, chunk) => void ((output += Buffer.from(chunk)).includes("ready") && ready.resolve()) },
    });
    await Promise.race([ready.promise, proc.exited]);
    expect(output).toContain("ready");
    interrupt(proc);
    expect(await proc.exited).toBe(40 + times);
  });

  it.skipIf(!isWindows).each([
    ["lets the program finish", "process.exit(40 + count)", [41]],
    // The watcher ends it with 1, unless the manager above the watcher exits with STATUS_CONTROL_C_EXIT first.
    ["ends the program the second time", "pressControlC()", [1, 0x3a]],
  ])("Ctrl+C on a console %s", async (_, lastStep, exitCodes) => {
    // A CI agent starts tests with Ctrl+C ignored, which children inherit.
    const { symbols } = dlopen("kernel32.dll", { SetConsoleCtrlHandler: { args: ["ptr", "i32"], returns: "i32" } });
    expect(symbols.SetConsoleCtrlHandler(null, 0)).not.toBe(0);
    using dir = tempDir("watch-console-control-c", {
      "main.js": `
        const signature = { GenerateConsoleCtrlEvent: { args: ["u32", "u32"], returns: "i32" } };
        const { symbols } = require("bun:ffi").dlopen("kernel32.dll", signature);
        const pressControlC = () => symbols.GenerateConsoleCtrlEvent(0, 0);
        let count = 0;
        // Nothing shows when the other processes have seen Ctrl+C, so the shutdown takes a while.
        process.on("SIGINT", () => ++count === 1 && setTimeout(() => {
          require("node:fs").writeFileSync("survived.txt", "");
          ${lastStep};
        }, 500));
        setInterval(() => {}, 1e6);
        pressControlC();
      `,
    });
    await using proc = spawn({
      cmd: [bunExe(), nodeWatch, "main.js"],
      cwd: String(dir),
      env: bunEnv,
      terminal: { data() {} },
    });
    const exited = await proc.exited;
    proc.terminal?.close();
    expect(await Bun.file(join(String(dir), "survived.txt")).exists()).toBe(true);
    expect(exitCodes).toContain(exited);
  });

  it.skipIf(!isLinux)("the program does not outlive a killed watcher", async () => {
    using dir = tempDir("watch-killed", { "main.js": `setInterval(() => {}, 1e6); console.log("ready");` });
    await using bun = watch(String(dir), ["--watch", "main.js"]);
    await bun.waitFor("ready\n");
    bun.proc.kill("SIGKILL");
    // The pipe closes when the last process that can write to it is gone.
    await expect(bun.waitFor("never")).rejects.toThrow("stream closed");
  });

  it.each([[["--cwd", "sub"]], [["--cwd=sub"]]])("changes the directory once for %j", async flags => {
    using dir = tempDir("watch-cwd", { "sub/main.js": `console.log("in", require("path").basename(process.cwd()));` });
    await using bun = watch(String(dir), ["--watch", ...flags, "main.js"]);
    await bun.waitFor(waiting);
    expect(bun.output()).toStartWith("in sub\nCompleted");
  });

  it.each(["--watch", "--watch-path=."])("bun ignores NODE_OPTIONS=%j of an env file", async options => {
    using dir = tempDir("watch-node-options", {
      "main.js": `console.log(process.title);`,
      "options.env": `NODE_OPTIONS="${options} --title=kept"`,
    });
    await using bun = start(String(dir), ["--env-file=options.env", "main.js"], { NODE_OPTIONS: undefined });
    await bun.waitFor("kept\n");
    expect(await bun.proc.exited).toBe(0);
  });

  it("reports a --watch-path without a value in NODE_OPTIONS", async () => {
    using dir = tempDir("watch-path-no-value", { "main.js": "" });
    await using proc = spawn({
      cmd: [bunExe(), "main.js"],
      cwd: String(dir),
      env: { ...bunEnv, NODE_OPTIONS: "--watch-path --no-deprecation" },
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toContain("--watch-path requires an argument");
    expect(exitCode).toBe(9);
  });

  it.skipIf(isWindows)("hands the descriptors it was started with to the program", async () => {
    using dir = tempDir("watch-inherited-fds", {
      "main.js": `console.log([3, 5].map(fd => require("fs").fstatSync(fd).size).join(), require("./a.json"));`,
      "a.json": "1",
      "three": "333",
      "five": "55555",
    });
    await using proc = spawn({
      cmd: ["sh", "-c", `exec "$0" "$1" main.js 3<three 5<five`, bunExe(), nodeWatch],
      cwd: String(dir),
      env: bunEnv,
      stdio: ["ignore", "pipe", "inherit"],
    });
    try {
      const { waitFor, output } = stdoutWaiter(proc);
      await waitFor(waiting);
      expect(output()).toStartWith("3,5 1\n");
      save(join(String(dir), "a.json"), "2");
      await waitFor("3,5 2\n");
    } finally {
      proc.kill("SIGKILL");
    }
  });

  it("--watch-path watches only that path", async () => {
    using dir = tempDir("watch-path", {
      "main.js": `console.log("read", require("fs").readFileSync("data/a.txt", "utf8"));`,
      "data/a.txt": "1",
    });
    await using bun = start(String(dir), ["run", "--watch-path=data", "main.js"]);
    await bun.waitFor("read 1\n");
    await bun.write("data/a.txt", "2");
    await bun.waitFor("read 2\n");
  });

  it("--watch-kill-signal=SIGHUP ends the program at once", async () => {
    using dir = tempDir("watch-sighup", {
      "main.js": `const text = require("fs").readFileSync("data/a.txt", "utf8");
        console.log("read", text);
        if (text === "1") setTimeout(() => console.log("survived"), 30_000);`,
      "data/a.txt": "1",
    });
    // As `node`, no SIGKILL follows.
    await using bun = start(String(dir), ["--watch-path=data", "--watch-kill-signal=SIGHUP", "main.js"], {}, "node");
    await bun.waitFor("read 1\n");
    await bun.write("data/a.txt", "2");
    await bun.waitFor("read 2\n");
    expect(bun.output()).not.toContain("survived");
  });

  describe.skipIf(isWindows || process.getuid?.() === 0)("--watch-path and a directory it cannot read", () => {
    const files = {
      "main.js": `console.log("read", require("fs").readFileSync("data/a.txt", "utf8"));`,
      "data/a.txt": "1",
    };
    function lock(dir: string, mode: number) {
      const path = join(realpathSync(dir), "data/locked");
      mkdirSync(join(path, "deep"), { recursive: true });
      chmodSync(path, mode);
      return { path, [Symbol.dispose]: () => chmodSync(path, 0o700) };
    }

    it.each([
      [".", 0o000],
      ["deep", 0o600],
    ])("warns for each run (%s)", async (name, mode) => {
      using dir = tempDir("watch-path-unreadable", files);
      using locked = lock(String(dir), mode);
      await using bun = start(String(dir), ["run", "--watch-path=data", "main.js"]);
      await bun.waitFor("read 1\n");
      await bun.write("data/a.txt", "2");
      await bun.waitFor("read 2\n");
      bun.proc.kill();
      const warning = `warn: EACCES: could not watch '${join(locked.path, name)}', so some changes may be missed\n`;
      expect(await bun.proc.stderr.text()).toStartWith(warning + warning);
    });

    it("fails if the option names it", async () => {
      using dir = tempDir("watch-path-unreadable", files);
      using locked = lock(String(dir), 0);
      await using bun = start(String(dir), ["run", "--watch-path=data/locked", "main.js"]);
      expect(await bun.proc.stderr.text()).toBe(`EACCES: Failed to watch '${locked.path}'\n`);
      expect(await bun.proc.exited).toBe(1);
    });

    it("does not take a file or a link to itself for one", async () => {
      using dir = tempDir("watch-path-unreadable", files);
      await using bun = start(String(dir), ["run", "--watch-path=data", "--watch-path=main.js", "main.js"]);
      await bun.waitFor("read 1\n");
      symlinkSync("loop", join(String(dir), "data/loop"));
      await bun.write("data/a.txt", "2");
      await bun.waitFor("read 2\n");
      bun.proc.kill();
      expect(await bun.proc.stderr.text()).toBe("");
    });
  });

  const limitWatchesCommand = "echo 1 > /proc/sys/user/max_inotify_watches";
  const canLimitWatches =
    isLinux &&
    Bun.which("unshare") !== null &&
    Bun.spawnSync({ cmd: ["unshare", "-Ur", "/bin/sh", "-c", limitWatchesCommand], stderr: "ignore" }).exitCode === 0;

  it.skipIf(!canLimitWatches)("--watch-path says that the system has no watches left", async () => {
    using dir = tempDir("watch-path-limit", { "main.js": `console.log("ran");`, "data/a/1": "", "data/b/1": "" });
    await using proc = Bun.spawn({
      cmd: [
        "unshare",
        "-Ur",
        "/bin/sh",
        "-c",
        `${limitWatchesCommand} && exec "$0" run --watch-path=data main.js`,
        bunExe(),
      ],
      cwd: String(dir),
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toStartWith("error: ENOSPC: System limit for number of file watchers reached, watch '");
    expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 1 });
  });
});
