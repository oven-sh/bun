import { timerInternals } from "bun:internal-for-testing";
import { describe, expect, jest, test } from "bun:test";
import { bunEnv, bunExe, isASAN, normalizeBunSnapshot, tempDir } from "harness";
import { join } from "node:path";

describe("Bun.cron (in-process)", () => {
  test("validates cron expression", () => {
    expect(() => Bun.cron("invalid expr", () => {})).toThrow(/Invalid cron expression/);
    expect(() => Bun.cron("* * * *", () => {})).toThrow(/Invalid cron expression/);
    expect(() => Bun.cron("60 * * * *", () => {})).toThrow(/Invalid cron expression/);
  });

  test("validates schedule is a string", () => {
    // @ts-expect-error
    expect(() => Bun.cron(123, () => {})).toThrow(/string cron expression/);
  });

  test("rejects expressions with no future occurrences", () => {
    // Feb 30 never exists
    expect(() => Bun.cron("0 0 30 2 *", () => {})).toThrow(/no future occurrences/);
  });

  test("returns CronJob with cron getter", () => {
    using job = Bun.cron("* * * * *", () => {});
    expect(job.cron).toBe("* * * * *");
  });

  test("is Disposable", () => {
    let j!: Bun.CronJob;
    {
      using job = Bun.cron("* * * * *", () => {});
      j = job;
      expect(typeof job[Symbol.dispose]).toBe("function");
    }
    // Disposed at scope exit; stop() is idempotent so this is just a smoke check
    expect(() => j.stop()).not.toThrow();
  });

  test("[Symbol.dispose] is named [Symbol.dispose], and is writable, configurable and not enumerable", () => {
    using job = Bun.cron("* * * * *", () => {});
    const { value, ...attributes } = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(job), Symbol.dispose)!;
    expect({ name: value.name, length: value.length, ...attributes }).toEqual({
      name: "[Symbol.dispose]",
      length: 0,
      writable: true,
      enumerable: false,
      configurable: true,
    });
  });

  test("stop() cancels before first fire", () => {
    let called = false;
    const job = Bun.cron("* * * * *", () => {
      called = true;
    });
    job.stop();
    // stop() returns immediately; callback was never scheduled to run
    expect(called).toBe(false);
  });

  test("stop() is idempotent", () => {
    const job = Bun.cron("* * * * *", () => {});
    expect(() => {
      job.stop();
      job.stop();
      job.stop();
    }).not.toThrow();
  });

  test("ref()/unref() are chainable", () => {
    using job = Bun.cron("* * * * *", () => {});
    expect(job.unref()).toBe(job);
    expect(job.ref()).toBe(job);
    expect(job.stop()).toBe(job);
  });

  test("multiple jobs coexist independently", () => {
    using a = Bun.cron("* * * * *", () => {});
    using b = Bun.cron("* * * * *", () => {});
    expect(a).not.toBe(b);
    a.stop();
    // b is still a valid handle after stopping a
    expect(typeof b.stop).toBe("function");
  });

  test("accepts @nicknames", () => {
    using job = Bun.cron("@hourly", () => {});
    expect(job.cron).toBe("@hourly");
  });

  test("supports named weekdays and months", () => {
    using job = Bun.cron("0 9 * JAN-DEC MON-FRI", () => {});
    expect(job.cron).toBe("0 9 * JAN-DEC MON-FRI");
  });

  test("keeps process alive by default; unref() allows exit", async () => {
    // ref'd: process stays alive (would block forever), so we spawn with timeout via cron
    // unref'd: process exits immediately
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const job = Bun.cron("* * * * *", () => {});
        job.unref();
        console.log("scheduled");
      `,
      ],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, _stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(normalizeBunSnapshot(stdout)).toBe("scheduled");
    expect(exitCode).toBe(0);
  });

  test("ref'd job prevents process exit", async () => {
    // The cron keeps the loop alive; we stop it after a short delay to let the process exit.
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const job = Bun.cron("* * * * *", () => {});
        console.log("scheduled");
        setTimeout(() => { job.stop(); console.log("stopped"); }, 50);
      `,
      ],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, _stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(normalizeBunSnapshot(stdout)).toBe("scheduled\nstopped");
    expect(exitCode).toBe(0);
  });

  test("honors jest fake timers", () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date("2026-01-01T12:00:00.000Z"));
      const firedAt: number[] = [];
      using job = Bun.cron("* * * * *", () => void firedAt.push(Date.now()));

      jest.advanceTimersByTime(59_999);
      expect(firedAt).toEqual([]);

      jest.advanceTimersByTime(1);
      expect(firedAt).toEqual([new Date("2026-01-01T12:01:00.000Z").getTime()]);

      // Re-arms for the next minute; never double-fires at the same boundary
      jest.advanceTimersByTime(60_000);
      expect(firedAt).toEqual([
        new Date("2026-01-01T12:01:00.000Z").getTime(),
        new Date("2026-01-01T12:02:00.000Z").getTime(),
      ]);
    } finally {
      jest.useRealTimers();
    }
  });

  test("stop() under fake timers prevents further fires", () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date("2026-01-01T12:00:00.000Z"));
      let fires = 0;
      const job = Bun.cron("* * * * *", () => void fires++);

      jest.advanceTimersByTime(60_000);
      expect(fires).toBe(1);

      job.stop();
      jest.advanceTimersByTime(120_000);
      expect(fires).toBe(1);
    } finally {
      jest.useRealTimers();
    }
  });

  test("distinguishes callback overload from OS-level overload", () => {
    // Callable 2nd arg → in-process; 3-string-arg → OS-level.
    // We only verify the callback path here; the string path is covered elsewhere.
    using job = Bun.cron("* * * * *", () => {});
    // CronJob has stop(); Promise would not
    expect(typeof job.stop).toBe("function");
    expect(job).not.toBeInstanceOf(Promise);
  });
});

// A job fires as soon after it is made as the clock that it reads stands before the end of a minute.
const endOfMinute = Math.ceil(Date.now() / 60_000) * 60_000;
const setClock = `require("bun:internal-for-testing").timerInternals.setCronClock`;
const minuteEndsSoon = `${setClock}(${endOfMinute - 50});`;
function everyMinuteFromSoon(callback: (this: Bun.CronJob) => unknown) {
  timerInternals.setCronClock(endOfMinute - 50);
  try {
    return Bun.cron("* * * * *", callback);
  } finally {
    timerInternals.setCronClock();
  }
}

describe.concurrent("Bun.cron (in-process) — firing", () => {
  test("the clock that jobs read is the wall clock", () => {
    const [before, read, after] = [Date.now(), timerInternals.setCronClock(), Date.now()];
    expect(read).toBeWithin(before - 1000, after + 1000);
  });

  test("callback fires at minute boundary, this === job", async () => {
    let fired = 0;
    let thisInCallback: unknown;
    const { promise, resolve } = Promise.withResolvers<void>();

    using job = everyMinuteFromSoon(function () {
      fired++;
      thisInCallback = this;
      resolve();
    });

    await promise;
    expect(fired).toBe(1);
    expect(thisInCallback).toBe(job);
  }, 70_000);

  test("async callback: stop() during await prevents reschedule", async () => {
    let fires = 0;
    const handler = Promise.withResolvers<void>();
    const fire = Promise.withResolvers<void>();

    using job = everyMinuteFromSoon(async () => {
      fires++;
      fire.resolve();
      await handler.promise;
    });

    await fire.promise;
    expect(fires).toBe(1);
    job.stop();
    handler.resolve();
    await Promise.resolve();
    expect(fires).toBe(1);
  }, 70_000);

  test("unreferenced running job survives GC", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        ${minuteEndsSoon}
        Bun.cron("* * * * *", () => { console.log("fired"); process.exit(0); });
        Bun.gc(true);
        Bun.gc(true);
      `,
      ],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, _stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout.trim()).toBe("fired");
    expect(exitCode).toBe(0);
  }, 70_000);

  test("ref() after stop() does not keep process alive", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const job = Bun.cron("* * * * *", () => {});
        job.stop();
        job.ref();
        console.log("done");
      `,
      ],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, _stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout.trim()).toBe("done");
    expect(exitCode).toBe(0);
  });

  test("worker terminate while async callback pending releases cleanly", async () => {
    using dir = tempDir("cron-worker", {
      "worker.ts": `
        let fired = false;
        ${minuteEndsSoon}
        Bun.cron("* * * * *", async () => {
          fired = true;
          self.postMessage("fired");
          await new Promise(() => {}); // never settles
        });
      `,
    });
    // Wait for "close" before forcing GC so main-VM destruct-on-exit (ASAN
    // CI sets BUN_DESTRUCT_VM_ON_EXIT=1) does not race the worker thread's
    // own teardown — terminate() returns before the worker finishes.
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const w = new Worker("./worker.ts");
        w.onmessage = ({ data }) => (console.log(data), w.terminate());
        w.addEventListener("close", () => {
          Bun.gc(true);
          console.log("ok");
        });
      `,
      ],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    if (exitCode !== 0) console.error(stderr);
    expect(stdout).toBe("fired\nok\n");
    expect(exitCode).toBe(0);
  }, 130_000);

  test("worker terminate mid-callback does not report TerminationException as uncaught", async () => {
    // The callback busy-spins after postMessage so terminate() interrupts
    // cb.call() with a TerminationException while it's still on the JS stack.
    // When the VMEntryScope unwinds, JSC clears hasTerminationRequest but
    // leaves the exception pending; cron's catch block must not hand that to
    // uncaughtException(), or the lazy process-object init asserts in
    // VMTraps::deferTerminationSlow. Use several workers so the timing lines
    // up at least once.
    using dir = tempDir("cron-worker-term", {
      "worker.ts": `
        ${minuteEndsSoon}
        Bun.cron("* * * * *", () => {
          self.postMessage("fired");
          while (true) { for (let i = 0; i < 1e6; i++); }
        });
      `,
      "main.ts": `
        const N = 20;
        let closed = 0, errors = 0;
        for (let i = 0; i < N; i++) {
          const w = new Worker("./worker.ts");
          w.addEventListener("message", () => w.terminate());
          // Any worker 'error' here means cron routed the TerminationException
          // through uncaughtException → WebWorker__dispatchError — the
          // regression this test guards against, independent of whether
          // VMTraps asserts are compiled in.
          w.addEventListener("error", () => errors++);
          w.addEventListener("close", () => {
            if (++closed === N) console.log("errors=" + errors);
          });
        }
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.ts"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    if (exitCode !== 0) console.error(stderr);
    expect(stdout.trim()).toBe("errors=0");
    expect(exitCode).toBe(0);
  }, 130_000);

  test("sync throw in callback emits uncaughtException", async () => {
    // Matches setTimeout: sync throw → uncaughtException. Process exits 1 without a handler.
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        let caught;
        process.on("uncaughtException", e => { caught = e.message; });
        ${minuteEndsSoon}
        const job = Bun.cron("* * * * *", () => {
          setTimeout(() => { job.stop(); console.log("caught=" + caught); process.exit(0); }, 100);
          throw new Error("sync-boom");
        });
      `,
      ],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, _stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout.trim()).toBe("caught=sync-boom");
    expect(exitCode).toBe(0);
  }, 130_000);

  test("async throw in callback emits unhandledRejection", async () => {
    // Matches setTimeout: rejected promise → unhandledRejection.
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        let caught;
        process.on("unhandledRejection", (e, p) => { caught = e.message + ":" + (p instanceof Promise); });
        ${minuteEndsSoon}
        const job = Bun.cron("* * * * *", async () => {
          setTimeout(() => { job.stop(); console.log("caught=" + caught); process.exit(0); }, 100);
          await Bun.sleep(1);
          throw new Error("async-boom");
        });
      `,
      ],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, _stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout.trim()).toBe("caught=async-boom:true");
    expect(exitCode).toBe(0);
  }, 130_000);

  test("stop() while async callback pending still surfaces unhandledRejection with promise", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        process.on("unhandledRejection", (e, p) => {
          console.log("caught=" + e.message + ":" + (p instanceof Promise));
          process.exit(0);
        });
        ${minuteEndsSoon}
        let job = Bun.cron("* * * * *", async () => {
          job.stop();
          job = null;
          Bun.gc(true);
          Bun.gc(true);
          await Bun.sleep(10);
          throw new Error("after-stop");
        });
      `,
      ],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, _stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout.trim()).toBe("caught=after-stop:true");
    expect(exitCode).toBe(0);
  }, 70_000);

  test("unhandled cron error exits process like setTimeout does", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        ${minuteEndsSoon}
        Bun.cron("* * * * *", () => { throw new Error("boom"); });
        setTimeout(() => console.log("still alive"), 61000);
      `,
      ],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toBe("");
    expect(stderr).toContain("boom");
    expect(exitCode).toBe(1);
  }, 70_000);

  test("--hot reload clears jobs deleted from source", async () => {
    // Markers live OUTSIDE the --hot-watched dir so inotify doesn't deliver
    // a write event that races process.exit() teardown (watcher/exit race).
    using markers = tempDir("cron-hot-markers", {});
    const m = (f: string) => join(String(markers), f);
    using dir = tempDir("cron-hot", {
      "app.ts": `
        import { writeFileSync, existsSync } from "node:fs";
        const m = process.env.MARKERS;
        writeFileSync(m + "/v1.evaluated", "");
        // A fire before the v2 reload is legitimate (not a ghost) — only
        // write the marker if v2 has already evaluated. Each minute takes 50 ms.
        let clock = ${endOfMinute - 50};
        ${setClock}(clock);
        Bun.cron("* * * * *", () => {
          if (existsSync(m + "/v2.evaluated")) writeFileSync(m + "/ghost.fired", "");
          ${setClock}((clock += 60_000));
        });
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "--hot", "--no-clear-screen", "app.ts"],
      env: { ...bunEnv, MARKERS: String(markers) },
      cwd: String(dir),
      stdout: "ignore",
      stderr: "pipe",
    });
    const stderrP = proc.stderr.text();
    const waitFor = async (file: string) => {
      while (!(await Bun.file(m(file)).exists())) {
        if (proc.exitCode !== null)
          throw new Error(`subprocess exited ${proc.exitCode} before ${file}: ${await stderrP}`);
        await Bun.sleep(10);
      }
    };

    await waitFor("v1.evaluated");

    // Delete the ghost cron; replace with a sentinel that is due after the
    // ghost. When the sentinel fires, ghost.fired must NOT exist.
    await Bun.write(
      join(String(dir), "app.ts"),
      `
        import { writeFileSync, existsSync } from "node:fs";
        const m = process.env.MARKERS;
        writeFileSync(m + "/v2.evaluated", "");
        ${setClock}(${endOfMinute - 100});
        Bun.cron("* * * * *", () => {
          writeFileSync(m + "/result", existsSync(m + "/ghost.fired") ? "GHOST_FIRED" : "ok");
          process.exit(0);
        });
      `,
    );

    await waitFor("v2.evaluated");
    const [exitCode, stderr] = await Promise.all([proc.exited, stderrP]);

    if (exitCode !== 0) console.error(stderr);
    expect(exitCode).toBe(0);
    expect(await Bun.file(m("result")).text()).toBe("ok");
    expect(await Bun.file(m("ghost.fired")).exists()).toBe(false);
  }, 130_000);
});

describe.concurrent("Bun.cron (in-process): what a stopped job lets go of", () => {
  async function run(cmd: string[], files: Record<string, string>, env: Record<string, string> = {}) {
    using dir = tempDir("cron-pending-tick", files);
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...cmd],
      env: { ...bunEnv, ...env },
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  const rooted = `require("bun:jsc").heapStats().protectedObjectTypeCounts.CronJob ? "rooted" : "released"`;

  test.each([
    { inTick: "", afterTick: "job.stop();", when: "after the tick" },
    { inTick: "this.stop();", afterTick: "", when: "in the tick" },
  ])("stop() $when unroots a job whose tick is pending", async ({ inTick, afterTick }) => {
    const { stdout, exitCode } = await run(["main.js"], {
      "main.js": `
        const { jest } = Bun.jest();
        jest.useFakeTimers();
        const job = Bun.cron("* * * * *", function () {
          ${inTick}
          return new Promise(() => {});
        });
        console.log(${rooted});
        jest.advanceTimersByTime(60_000);
        ${afterTick}
        console.log(${rooted});
      `,
    });
    expect({ stdout, exitCode }).toEqual({ stdout: "rooted\nreleased\n", exitCode: 0 });
  });

  test("a --hot reload unroots a job whose tick is pending", async () => {
    using dir = tempDir("cron-pending-tick-hot", {
      "main.js": `
        const { jest } = Bun.jest();
        jest.useFakeTimers();
        Bun.cron("* * * * *", () => new Promise(() => {}));
        jest.advanceTimersByTime(60_000);
        jest.useRealTimers();
        console.log(${rooted});
        const next = ${JSON.stringify(`clearInterval(globalThis.timer); console.log(${rooted});`)};
        // Until the watcher, which may not have the file yet, sees a write.
        globalThis.timer = setInterval(() => require("node:fs").writeFileSync("main.js", next), 20);
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--hot", "--no-clear-screen", "main.js"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });
    const stderr = proc.stderr.text();
    let stdout = "";
    for await (const chunk of proc.stdout) {
      stdout += Buffer.from(chunk).toString();
      if (stdout.split("\n").length > 2) break;
    }
    proc.kill();
    const errors = (await stderr).split("\n").filter(line => line && !line.startsWith("DEBUG: "));
    expect({ lines: stdout.split("\n").slice(0, 2), errors }).toEqual({ lines: ["rooted", "released"], errors: [] });
  });

  test.each([
    { ms: 0, when: "before its first tick" },
    { ms: 60_000, when: "after the tick" },
  ])("a job that is still held lets go of its handler when stopped $when", async ({ ms }) => {
    const { stdout, exitCode } = await run(["main.js"], {
      "main.js": `
        const { jest } = Bun.jest();
        jest.useFakeTimers();
        const handlers = [];
        globalThis.jobs = Array.from({ length: 100 }, () => {
          const handler = () => new Promise(() => {});
          handlers.push(new WeakRef(handler));
          return Bun.cron("* * * * *", handler);
        });
        jest.advanceTimersByTime(${ms});
        for (const job of jobs) job.stop();
        jest.useRealTimers();
        setImmediate(() => {
          Bun.gc(true);
          console.log(handlers.filter(handler => handler.deref()).length < 10);
        });
      `,
    });
    expect({ stdout, exitCode }).toEqual({ stdout: "true\n", exitCode: 0 });
  });

  test("bun test does not wait for the pending tick of a stopped job", async () => {
    const { stderr, exitCode } = await run(["test", "./never.test.js"], {
      "never.test.js": `
        import { jest, test } from "bun:test";
        test("never settles", async () => {
          jest.useFakeTimers();
          const job = Bun.cron("* * * * *", () => new Promise(() => {}));
          jest.advanceTimersByTime(60_000);
          job.stop();
          jest.useRealTimers();
          await new Promise(() => {});
        }, 0);
      `,
    });
    expect(stderr).toContain("A test or hook with no timeout never settled");
    expect(exitCode).toBe(1);
  });

  test.each([
    { inTick: "", afterTick: "graph.dispose();", when: "graph.dispose() after the tick" },
    { inTick: "graph.dispose();", afterTick: "", when: "graph.dispose() in the tick" },
    { inTick: "", afterTick: "job.stop();", when: "stop() after the tick" },
    { inTick: "this.stop();", afterTick: "", when: "stop() in the tick" },
  ])("a promise that the host holds does not keep the job after $when", async ({ inTick, afterTick }) => {
    const { stdout, exitCode } = await run(["main.js"], {
      "main.js": `
        const { jest } = Bun.jest();
        jest.useFakeTimers();
        globalThis.held = new Promise(() => {});
        let ticks = 0;
        const jobs = Array.from({ length: 50 }, () => {
          const graph = new Bun.ModuleGraph();
          const job = graph.run(() =>
            Bun.cron("* * * * *", function () {
              ticks++;
              ${inTick}
              return held;
            }),
          );
          jest.advanceTimersByTime(60_000);
          ${afterTick}
          return new WeakRef(job);
        });
        jest.useRealTimers();
        setImmediate(() => {
          Bun.gc(true);
          console.log(ticks, jobs.filter(job => job.deref()).length < 10);
        });
      `,
    });
    expect({ stdout, exitCode }).toEqual({ stdout: "50 true\n", exitCode: 0 });
  });

  test("a tick that stops its job is rooted until it returns", async () => {
    const { stdout, exitCode } = await run(["main.js"], {
      "main.js": `
        const { jest } = Bun.jest();
        jest.useFakeTimers();
        Bun.cron("* * * * *", function () {
          this.stop();
          console.log(${rooted});
        });
        jest.advanceTimersByTime(60_000);
        console.log(${rooted});
      `,
    });
    expect({ stdout, exitCode }).toEqual({ stdout: "rooted\nreleased\n", exitCode: 0 });
  });

  test("unhandledRejection gets the promise after its graph was disposed and the heap collected", async () => {
    const { stdout, exitCode } = await run(["main.js"], {
      "main.js": `
        const { jest } = Bun.jest();
        jest.useFakeTimers();
        const held = Promise.withResolvers();
        process.on("unhandledRejection", (error, promise) => console.log(error.message, promise === held.promise));
        const graph = new Bun.ModuleGraph();
        graph.run(() => void Bun.cron("* * * * *", () => held.promise));
        jest.advanceTimersByTime(60_000);
        graph.dispose();
        jest.useRealTimers();
        setImmediate(() => {
          Bun.gc(true);
          held.reject(new Error("late"));
        });
      `,
    });
    expect({ stdout, exitCode }).toEqual({ stdout: "late true\n", exitCode: 0 });
  });

  test.skipIf(!isASAN).each([
    { inTick: "", afterTick: "graph.dispose();", when: "after the tick" },
    { inTick: "graph.dispose();", afterTick: "", when: "in the tick" },
  ])("a pending tick leaks nothing at VM end when its graph was disposed $when", async ({ inTick, afterTick }) => {
    const result = await run(
      ["main.js"],
      {
        // In a callback: test/leaksan.supp hides what a module body allocates.
        "main.js": `
          setImmediate(() => {
            const { jest } = Bun.jest();
            jest.useFakeTimers();
            globalThis.held = new Promise(() => {});
            const graph = new Bun.ModuleGraph();
            graph.run(() =>
              Bun.cron("* * * * *", () => {
                ${inTick}
                return held;
              }),
            );
            jest.advanceTimersByTime(60_000);
            ${afterTick}
            jest.useRealTimers();
            console.log("done");
          });
        `,
      },
      {
        BUN_DESTRUCT_VM_ON_EXIT: "1",
        ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=1"].filter(Boolean).join(":"),
        LSAN_OPTIONS: `print_suppressions=0:suppressions=${join(import.meta.dirname, "../../../leaksan.supp")}`,
      },
    );
    expect(result).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
  });
});
