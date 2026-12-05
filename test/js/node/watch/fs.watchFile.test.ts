import { pathToFileURL } from "bun";
import { bunEnv, bunExe, isWindows, tempDir, tempDirWithFiles } from "harness";
import { once } from "node:events";
import fs from "node:fs";
import path from "path";

import { beforeEach, describe, expect, test } from "bun:test";
// Because macOS (and possibly other operating systems) can return a watcher
// before it is actually watching, we need to repeat the operation to avoid
// a race condition.
function repeat(fn: any) {
  const interval = setInterval(fn, 20).unref();
  return interval;
}
// Write to a temp file then rename, so stat never sees a 0-byte intermediate
// state (writeFileSync uses O_TRUNC which briefly truncates the file to 0
// bytes, visible to concurrent stat on Windows).
function updateFile(filepath: string, data: string) {
  const tmp = filepath + ".tmp";
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, filepath);
}
const encodingFileName = `新建文夹件.txt`;
let testDir = "";
beforeEach(() => {
  testDir = tempDirWithFiles("watch", {
    "watch.txt": "hello",
    [encodingFileName]: "hello",
    "space dir": {
      "space file.txt": "hello",
    },
  });
});

describe("fs.watchFile", () => {
  test("zeroed stats if does not exist", async () => {
    let entries: any = [];
    let { promise, resolve } = Promise.withResolvers<void>();
    fs.watchFile(path.join(testDir, "does-not-exist"), (curr, prev) => {
      entries.push([curr, prev]);
      resolve();
      resolve = () => {};
    });

    await promise;

    fs.unwatchFile(path.join(testDir, "does-not-exist"));

    expect(entries.length).toBe(1);
    expect(entries[0][0].size).toBe(0);
    expect(entries[0][0].mtimeMs).toBe(0);
    expect(entries[0][1].size).toBe(0);
    expect(entries[0][1].mtimeMs).toBe(0);
  });
  test("a watcher that starts right after another has stopped sees its file change", async () => {
    const turns = 60;
    // Several processes at once: in one of them the pass over the stopped watcher is under way when the next one starts.
    const fixture = `
      const fs = require("node:fs");
      let seen = 0;
      for (let turn = 0; turn < ${turns}; turn++) {
        const file = process.pid + "-" + turn + ".txt";
        fs.writeFileSync(file, "a");
        let isChanged = false;
        const listener = () => { isChanged = true; };
        fs.watchFile(file, { interval: 5 }, listener);
        for (let i = 0; i < 1000 && !isChanged; i++) {
          fs.appendFileSync(file, "b");
          await Bun.sleep(5);
        }
        if (isChanged) seen++;
        fs.unwatchFile(file, listener);
      }
      console.log("seen " + seen);
    `;
    const results = await Promise.all(
      Array.from({ length: 20 }, async () => {
        await using child = Bun.spawn({
          cmd: [bunExe(), "-e", fixture],
          env: bunEnv,
          cwd: testDir,
          stdout: "pipe",
          stderr: "inherit",
        });
        const [stdout, exitCode] = await Promise.all([child.stdout.text(), child.exited]);
        return { stdout: stdout.trim(), exitCode };
      }),
    );
    expect(results).toEqual(Array(20).fill({ stdout: `seen ${turns}`, exitCode: 0 }));
  }, 60_000);
  test("it watches a file", async () => {
    let { promise, resolve } = Promise.withResolvers<void>();
    let entries: any = [];
    fs.watchFile(path.join(testDir, "watch.txt"), { interval: 50 }, (curr, prev) => {
      entries.push([curr, prev]);
      resolve();
      resolve = () => {};
    });
    let increment = 0;
    const interval = repeat(() => {
      increment++;
      updateFile(path.join(testDir, "watch.txt"), "hello" + increment);
    });
    await promise;
    clearInterval(interval);

    fs.unwatchFile(path.join(testDir, "watch.txt"));

    expect(entries.length).toBeGreaterThan(0);
    console.log(entries);
    expect(entries[0][0].size).toBeGreaterThan(5);
    expect(entries[0][1].size).toBe(5);
    expect(entries[0][0].mtimeMs).toBeGreaterThan(entries[0][1].mtimeMs);
  });
  test.skipIf(isWindows)("a backslash is part of the file name", async () => {
    using dir = tempDir("watchfile-backslash", { "a\\b": "abc", "a/b": "the decoy" });
    const real = path.join(String(dir), "a\\b");
    const decoy = path.join(String(dir), "a", "b");

    const { promise, resolve } = Promise.withResolvers<fs.Stats>();
    fs.watchFile(real, { interval: 50 }, curr => resolve(curr));
    const interval = repeat(() => {
      updateFile(decoy, "the decoy");
      updateFile(real, "abc");
    });
    try {
      expect((await promise).size).toBe(3);
    } finally {
      clearInterval(interval);
      fs.unwatchFile(real);
    }
  });
  test("unicode file name", async () => {
    let entries: any = [];
    let { promise, resolve } = Promise.withResolvers<void>();
    fs.watchFile(path.join(testDir, encodingFileName), { interval: 50 }, (curr, prev) => {
      entries.push([curr, prev]);
      resolve();
      resolve = () => {};
    });

    let increment = 0;
    const interval = repeat(() => {
      increment++;
      updateFile(path.join(testDir, encodingFileName), "hello" + increment);
    });
    await promise;
    clearInterval(interval);

    fs.unwatchFile(path.join(testDir, encodingFileName));

    expect(entries.length).toBeGreaterThan(0);

    expect(entries[0][0].size).toBe(6);
    expect(entries[0][1].size).toBe(5);
    expect(entries[0][0].mtimeMs).toBeGreaterThan(entries[0][1].mtimeMs);
  });

  test("bigint stats", async () => {
    let entries: any = [];
    let { promise, resolve } = Promise.withResolvers<void>();
    fs.watchFile(path.join(testDir, encodingFileName), { interval: 50, bigint: true }, (curr, prev) => {
      entries.push([curr, prev]);
      resolve();
      resolve = () => {};
    });

    let increment = 0;
    const interval = repeat(() => {
      increment++;
      updateFile(path.join(testDir, encodingFileName), "hello" + "a".repeat(increment));
    });
    await promise;
    clearInterval(interval);

    fs.unwatchFile(path.join(testDir, encodingFileName));

    expect(entries.length).toBeGreaterThan(0);

    expect(typeof entries[0][0].mtimeMs === "bigint").toBe(true);
  });

  test.if(isWindows)("does not fire on atime-only update", async () => {
    let called = false;
    const file = path.join(testDir, "watch.txt");
    fs.watchFile(file, { interval: 50 }, () => {
      called = true;
    });
    fs.readFileSync(file);
    await Bun.sleep(100);
    fs.unwatchFile(file);
    expect(called).toBe(false);
  });

  test("should work with file: URL string containing percent-encoded spaces", async () => {
    const filepath = path.join(testDir, "space dir", "space file.txt");
    const fileUrl = pathToFileURL(filepath).href; // e.g. file:///tmp/.../space%20dir/space%20file.txt
    expect(fileUrl).toContain("%20");

    let { promise, resolve } = Promise.withResolvers<void>();
    let entries: any = [];
    fs.watchFile(fileUrl, { interval: 50 }, (curr, prev) => {
      entries.push([curr, prev]);
      resolve();
      resolve = () => {};
    });
    let increment = 0;
    const interval = repeat(() => {
      increment++;
      updateFile(filepath, "hello" + increment);
    });
    await promise;
    clearInterval(interval);

    fs.unwatchFile(fileUrl);

    expect(entries.length).toBeGreaterThan(0);
    expect(entries[0][0].size).toBeGreaterThan(5);
    expect(entries[0][1].size).toBe(5);
    expect(entries[0][0].mtimeMs).toBeGreaterThan(entries[0][1].mtimeMs);
  });

  test("a slightly longer interval does not skip every other check", async () => {
    using dir = tempDir("watch-intervals", { a: "", b: "" });
    const [a, b] = ["a", "b"].map(name => path.join(String(dir), name));
    const calls = { a: 0, b: 0 };
    const done = Promise.withResolvers<void>();
    // Each check finds a change, so the calls count the checks.
    let time = 1;
    const toucher = setInterval(() => {
      time++;
      for (const file of [a, b]) fs.utimesSync(file, time, time);
    }, 5);
    fs.watchFile(a, { interval: 60 }, () => void (++calls.a === 12 && done.resolve()));
    fs.watchFile(b, { interval: 62 }, () => void calls.b++);
    try {
      await done.promise;
      expect(calls.b).toBeGreaterThan(8);
    } finally {
      clearInterval(toucher);
      fs.unwatchFile(a);
      fs.unwatchFile(b);
    }
  });

  test("the passes of a short interval do not shorten a longer one", async () => {
    using dir = tempDir("watch-period", { fast: "", slow: "" });
    const [fast, slow] = ["fast", "slow"].map(name => path.join(String(dir), name));
    const done = Promise.withResolvers<number>();
    let time = 1;
    const toucher = setInterval(() => {
      time++;
      for (const file of [fast, slow]) fs.utimesSync(file, time, time);
    }, 2);
    let checks = 0;
    fs.watchFile(fast, { interval: 5 }, () => {});
    const start = performance.now();
    fs.watchFile(slow, { interval: 320 }, () => void (++checks === 4 && done.resolve(performance.now() - start)));
    try {
      // Only the last check may be early, by a sixteenth of the interval. A slow machine makes it later.
      expect(await done.promise).toBeGreaterThan(4 * 320 - 21);
    } finally {
      clearInterval(toucher);
      fs.unwatchFile(fast);
      fs.unwatchFile(slow);
    }
  });

  test("watchFile returns a shared StatWatcher and unwatchFile stops it", async () => {
    const file = path.join(testDir, "watch.txt");
    const listener1 = () => {};
    const listener2 = () => {};
    const watcher = fs.watchFile(file, { interval: 50 }, listener1);
    try {
      // watching the same file again (even via a file: URL) reuses the same StatWatcher
      expect(fs.watchFile(pathToFileURL(file), { interval: 50 }, listener2)).toBe(watcher);
      expect(watcher.listenerCount("change")).toBe(2);

      // removing a single listener keeps the watcher alive
      fs.unwatchFile(file, listener1);
      expect(watcher.listenerCount("change")).toBe(1);

      // removing the last listener stops the watcher and emits "stop"
      const { promise, resolve } = Promise.withResolvers<void>();
      watcher.once("stop", resolve);
      fs.unwatchFile(file);
      await promise;
      expect(watcher.listenerCount("change")).toBe(0);
    } finally {
      fs.unwatchFile(file);
    }
  });

  test("the passes of a short interval poll the other watchers only when they are due", async () => {
    const intervals = { fast: 5, slow: 150, stopped: 150, idle: 600_000 };
    const names = Object.keys(intervals) as (keyof typeof intervals)[];
    using dir = tempDir("watch-intervals", Object.fromEntries(names.map(name => [name, "a"])));
    const file = (name: string) => path.join(String(dir), name);
    const times = { fast: [], slow: [], stopped: [], idle: [] } as Record<string, number[]>;
    const slowTwice = Promise.withResolvers<void>();
    const writer = repeat(() => names.forEach(name => fs.appendFileSync(file(name), "a")));
    try {
      const watchers = Object.fromEntries(
        names.map(name => [
          name,
          fs.watchFile(file(name), { interval: intervals[name] }, () => {
            if (times[name].push(performance.now()) === 2 && name === "slow") slowTwice.resolve();
          }),
        ]),
      );
      await once(watchers.stopped, "change");
      fs.unwatchFile(file("stopped"));
      watchers.stopped.on("change", () => times.stopped.push(performance.now()));
      await slowTwice.promise;
      await once(watchers.slow, "change");
      expect({ stopped: times.stopped.length, idle: times.idle.length }).toEqual({ stopped: 1, idle: 0 });
      expect(times.fast.length).toBeGreaterThan(times.slow.length);
      expect(times.slow.at(-1)! - times.slow[0]).toBeGreaterThan(intervals.slow);
    } finally {
      clearInterval(writer);
      for (const name of names) fs.unwatchFile(file(name));
    }
  });

  test.each([
    ["no other watcher", 0],
    ["a slower watcher", 1],
  ])("a watcher that starts during a poll sees changes with %s open", async (_, open) => {
    const fixture = /* js */ `
      import fs from "node:fs";
      const firstCall = (file, interval) => new Promise(resolve => fs.watchFile(file, { interval }, resolve));

      // The more closed watchers there are, the longer the poll takes to drop them.
      const files = Array.from({ length: 1500 }, (_, i) => "missing-" + i);
      await Promise.all(files.map(file => firstCall(file, 1e6)));
      await firstCall("missing", 5);
      for (const file of [...files.splice(${open}), "missing"]) fs.unwatchFile(file);
      Bun.gc(true);

      setImmediate(() => {
        fs.watchFile("created", { interval: 5 }, stats => {
          if (stats.size === 0) return process.nextTick(fs.writeFileSync, "created", "a");
          for (const file of [...files, "created"]) fs.unwatchFile(file);
          console.log("changed");
        });
        // When this returns the poll is due, and the result of the first stat is waiting.
        Bun.sleepSync(5);
      });
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      cwd: testDir,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect({ stdout, stderr, exitCode, signalCode: proc.signalCode }).toEqual({
      stdout: "changed\n",
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  });

  test("StatWatcherScheduler stress test (1000 watchers with random times)", async () => {
    const EventEmitter = require("events");
    let defaultMaxListeners = EventEmitter.defaultMaxListeners;
    try {
      EventEmitter.defaultMaxListeners = 1000;
      // This tests StatWatcher's scheduler for add/remove race conditions,
      // as the actual stat()ing is done on another thread using a specialized linked list implementation
      // so we're testing that here, less so that stats will properly notify js, since that code is already known to be very threadsafe.
      const set = new Set<string>();
      const { promise, resolve } = Promise.withResolvers();
      for (let i = 0; i < 1000; i++) {
        const file = path.join(testDir, i + ".txt");
        setTimeout(() => {
          let first = true;
          fs.watchFile(file, { interval: 500 }, (curr, prev) => {
            set.add(file);
            if (first) {
              first = false;
              setTimeout(() => {
                fs.unwatchFile(file);

                if (set.size === 1000) resolve();
              }, Math.random() * 2000);
            }
          });
        }, Math.random() * 2000);
      }
      await promise;

      expect(set.size).toBe(1000);
    } finally {
      EventEmitter.defaultMaxListeners = defaultMaxListeners;
    }
  }, 20000);

  // https://github.com/oven-sh/bun/issues/28027
  // The old code held a jsc.Strong (last_jsvalue) and relied on an indirect
  // chain to keep the JS wrapper alive. finalize() did not clear the Strong,
  // so when the WorkPool scheduler later called deref() -> deinit(),
  // HandleSet::deallocate() ran on a non-JS thread and corrupted the GC
  // handle linked list -> segfault in visitStrongHandles.
  //
  // The unwatchFile path cannot reproduce this: close() sets closed=true
  // before GC, so the scheduler derefs first and deinit() runs on the JS
  // thread. Only the _handle=null path (no close) forces finalize() to be
  // the one that sets closed=true, guaranteeing the WorkPool deref is last.
  //
  // Windows-only: the corruption is real UB on all platforms but was only
  // observed to manifest as a crash on Windows (20 attempts on macOS with
  // 200 watchers and 20 GC cycles never crashed).
  test.skipIf(!isWindows)("no crash when finalize() races WorkPool deinit", async () => {
    await using dir = tempDir(
      "watchfile-gc",
      Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`f${i}.txt`, `d`])),
    );

    const fixture = /* js */ `
      const fs = require("fs");
      const path = require("path");
      const dir = ${JSON.stringify(dir)};

      // unref(): release poll_ref so the fixed build can exit naturally
      // even though JSRef keeps wrappers alive and closed is never set.
      // _handle = null: disconnect the native wrapper from JS without
      // calling close(). On the broken build, finalize() is now the only
      // path that can set closed=true.
      for (let i = 0; i < 50; i++) {
        const w = fs.watchFile(path.join(dir, "f" + i + ".txt"), { interval: 5 }, () => {});
        w.unref();
        w._handle = null;
      }

      // Let initial stat tasks complete: initialStatSuccessOnMainThread
      // runs on the JS thread, allocates the Strong (last_jsvalue.set), and
      // appends the watcher to the scheduler queue (ref_count now 2:
      // construction + scheduler). Idle GC may also run during this sleep.
      await Bun.sleep(100);

      // On the broken build: finalize() sets closed=true, deref (2->1).
      // Timer fires, workPoolCallback sees closed=true, deref on WorkPool
      // (1->0), deinit() calls last_jsvalue.deinit() on the WorkPool thread.
      // On the fixed build: JSRef initStrong keeps wrappers rooted, none of
      // this runs, the GC calls below are no-ops.
      Bun.gc(true);
      await Bun.sleep(200);
      Bun.gc(true);
      await Bun.sleep(100);
      Bun.gc(true);

      console.log("OK");
    `;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(stdout.trim()).toBe("OK");
    expect(exitCode).toBe(0);
  });

  // Many initial-stat completions for nonexistent paths land in the worker's
  // concurrent task queue. When terminate() fires the termination exception
  // mid-drain, one completion's listener.call() throws it; the tick loop must
  // stop there. The unfixed build kept draining with the termination
  // exception still on the VM, so the next completion re-entered
  // executeCallImpl() under scope.assertNoException() and aborted. In the
  // reported release crash this surfaced through
  // StatWatcher::initial_stat_error_on_main_thread ->
  // report_active_exception_as_unhandled -> VM::clearException as a null
  // dereference.
  test("terminating a worker while many watchFile initial-stat callbacks are queued does not crash", async () => {
    const fixture = /* js */ `
      const { Worker } = require("worker_threads");

      const workerCode = \`
        const fs = require("fs");
        const os = require("os");
        const path = require("path");
        const base = path.join(os.tmpdir(), "bun-watchfile-nx-" + process.pid + "-");
        for (let i = 0; i < 200; i++) {
          fs.watchFile(base + i, { interval: 1000000, persistent: false }, () => {});
        }
        require("worker_threads").parentPort.postMessage("ready");
      \`;

      const w = new Worker(workerCode, { eval: true });
      w.on("message", () => { w.terminate(); });
      w.on("error", (e) => { console.error("worker error:", e && e.message); process.exit(1); });
      w.on("exit", () => { console.log("ok"); process.exit(0); });
    `;

    // Run several iterations concurrently: the race window depends on how
    // many InitialStatTask completions are queued when terminate() fires.
    const runOnce = async () => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", fixture],
        env: {
          ...bunEnv,
          // detect_leaks=0: ConcurrentTask nodes left in a
          // terminated worker's undrained concurrent queue are a known
          // pre-existing leak (see #32071); this test asserts no crash, not
          // no leaks. symbolize=0 so a pre-fix ASAN abort exits promptly
          // instead of spending seconds in llvm-symbolizer.
          ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "symbolize=0", "detect_leaks=0"].filter(Boolean).join(":"),
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout: stdout.trim(), stderr, exitCode, signalCode: proc.signalCode };
    };

    const results = await Promise.all(Array.from({ length: 4 }, runOnce));
    for (const result of results) {
      expect(result).toEqual({
        stdout: "ok",
        stderr: expect.not.stringContaining("ASSERTION"),
        exitCode: 0,
        signalCode: null,
      });
    }
  }, 30_000);

  // A listener that throws during the initial ENOENT callback must surface as
  // an uncaught exception but keep the watcher scheduled. Guards the
  // reordering in initial_stat_error_on_main_thread (append before
  // propagating the error).
  test("a throwing listener on the initial ENOENT callback keeps watching", async () => {
    // Fresh per-run directory so the target is guaranteed not to exist and
    // the initial stat takes the ENOENT path.
    await using dir = tempDir("watchfile-throw", {
      ".keep": "",
    });
    const target = path.join(dir, "does-not-exist.txt");

    const fixture = /* js */ `
      const fs = require("fs");

      const target = ${JSON.stringify(target)};
      let calls = 0;

      process.on("uncaughtException", (err) => {
        if (err && err.message === "listener-boom") {
          console.log("uncaught");
        } else {
          console.error("unexpected uncaught:", err && err.message);
          process.exit(1);
        }
      });

      fs.watchFile(target, { interval: 20, persistent: true }, (curr, prev) => {
        calls++;
        if (calls === 1) {
          // Initial ENOENT callback: throw and then create the file so the
          // watcher (still scheduled) observes a change.
          process.nextTick(() => fs.writeFileSync(target, "a"));
          throw new Error("listener-boom");
        } else {
          console.log("second");
          fs.unwatchFile(target);
          process.exit(0);
        }
      });
    `;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect({ stdout: stdout.trim(), stderr, exitCode, signalCode: proc.signalCode }).toEqual({
      stdout: "uncaught\nsecond",
      stderr: expect.not.stringContaining("error"),
      exitCode: 0,
      signalCode: null,
    });
  }, 20_000);

  // A change-callback task queued from the stat thread must not run once
  // unwatchFile() closed the watcher. close() downgrades the native wrapper
  // ref to a weak one, so a queued task that still runs touches a JS wrapper
  // (and its cached listener/prevStat) that GC may already have collected:
  // observed as Heap::addToRememberedSet "isMarked(cell)" assertion failures,
  // segfaults in Integrity::auditCellFully, and "this.emit is not a function"
  // type confusion in the listener.
  //
  // Detection without GC or timing games: the scheduler stats every watcher
  // in one batch, queueing one change-callback task per changed file, and the
  // first task's listener runs while its siblings' tasks are still queued in
  // the same drain. Closing the siblings from that listener therefore always
  // closes watchers with an in-flight task, at any interval. unwatchFile()
  // removes all "change" listeners before stopping, so a listener re-attached
  // right after it returns must never fire; on the unfixed build the queued
  // native task still calls the cached bound #onChange, which emits into it.
  test("change callback queued before unwatchFile does not fire after it returns", async () => {
    const COUNT = 20;
    await using dir = tempDir(
      "watchfile-close-race",
      Object.fromEntries(Array.from({ length: COUNT }, (_, i) => [`f${i}.txt`, "a"])),
    );

    const fixture = /* js */ `
      const fs = require("fs");
      const path = require("path");
      const dir = ${JSON.stringify(String(dir))};
      const COUNT = ${COUNT};
      const files = Array.from({ length: COUNT }, (_, i) => path.join(dir, "f" + i + ".txt"));
      let fired = 0;
      let late = 0;
      const watchers = files.map((f, i) =>
        fs.watchFile(f, { interval: 100 }, () => {
          if (fired++) return;
          // First delivered callback of the poll batch: the sibling watchers'
          // change tasks are already queued behind this one. Close them, then
          // re-attach listeners that must never be called.
          for (let j = 0; j < COUNT; j++) {
            if (j === i) continue;
            fs.unwatchFile(files[j]);
            watchers[j].on("change", () => { late++; });
          }
          clearInterval(churn);
          fs.unwatchFile(f);
          // The sibling tasks run (or bail) in the same drain that dispatched
          // this callback, so one later timer turn is ample margin.
          setTimeout(() => {
            console.log("late=" + late + " siblings=" + (COUNT - 1));
            process.exit(late === 0 ? 0 : 1);
          }, 100);
        }),
      );
      const churn = setInterval(() => {
        for (const f of files) fs.appendFileSync(f, "b");
      }, 3);
      // If no change callback is ever delivered, fail loudly instead of hanging.
      setTimeout(() => {
        if (fired === 0) {
          console.error("no change callback delivered");
          process.exit(2);
        }
      }, 10_000);
    `;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect({ stdout: stdout.trim(), stderr, exitCode, signalCode: proc.signalCode }).toEqual({
      stdout: `late=0 siblings=${COUNT - 1}`,
      stderr: expect.not.stringContaining("ASSERTION"),
      exitCode: 0,
      signalCode: null,
    });
  }, 30_000);
});
