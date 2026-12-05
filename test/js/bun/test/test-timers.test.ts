import { describe, expect, jest, setSystemTime, test } from "bun:test";
import { bunEnv, bunExe, isDebug } from "harness";
import { once } from "node:events";
import http from "node:http";
import net from "node:net";
import path from "node:path";

test("we can go back in time", () => {
  const DateBeforeMocked = Date;
  const orig = new Date();
  orig.setHours(0, 0, 0, 0);
  jest.useFakeTimers();
  jest.setSystemTime(new Date("1995-12-19T00:00:00.000Z"));

  expect(new Date().toISOString()).toBe("1995-12-19T00:00:00.000Z");
  expect(Date.now()).toBe(819331200000);

  if (typeof Bun !== "undefined") {
    // In bun, the Date object remains the same despite being mocked.
    // This prevents a whole bunch of subtle bugs in tests.
    expect(DateBeforeMocked).toBe(Date);
    expect(DateBeforeMocked.now).toBe(Date.now);

    // Jest doesn't property mock new Intl.DateTimeFormat().format()
    expect(new Intl.DateTimeFormat().format()).toBe("12/19/1995");
  } else {
    expect(DateBeforeMocked).not.toBe(Date);
    expect(DateBeforeMocked.now).not.toBe(Date.now);
  }
  jest.setSystemTime(new Date("2020-01-01T00:00:00.000Z").getTime());
  expect(new Date().toISOString()).toBe("2020-01-01T00:00:00.000Z");
  expect(Date.now()).toBe(1577836800000);
  jest.useRealTimers();
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  expect(now.toISOString()).toBe(orig.toISOString());
});

test("advanceTimersByTime ticks from the setSystemTime value", () => {
  jest.useFakeTimers();
  try {
    const base = new Date("2026-01-01T12:00:00.000Z").getTime();
    jest.setSystemTime(new Date(base));
    expect(Date.now()).toBe(base);

    jest.advanceTimersByTime(1000);
    expect(Date.now()).toBe(base + 1000);
    expect(new Date().toISOString()).toBe("2026-01-01T12:00:01.000Z");

    jest.advanceTimersByTime(500);
    expect(Date.now()).toBe(base + 1500);

    // setSystemTime with a number argument rebases again
    jest.setSystemTime(base);
    jest.advanceTimersByTime(2000);
    expect(Date.now()).toBe(base + 2000);
  } finally {
    jest.useRealTimers();
  }
});

test("setSystemTime accepts pre-epoch and epoch times and resets with no argument", () => {
  const realBefore = Date.now();
  jest.useFakeTimers();
  try {
    jest.setSystemTime(new Date("1960-01-01T00:00:00.000Z"));
    expect(Date.now()).toBe(-315619200000);
    expect(new Date().toISOString()).toBe("1960-01-01T00:00:00.000Z");

    jest.setSystemTime(0);
    expect(Date.now()).toBe(0);

    // -1 is an ordinary timestamp (1969-12-31T23:59:59.999Z), not a sentinel.
    jest.setSystemTime(-1);
    expect(Date.now()).toBe(-1);

    jest.setSystemTime();
    expect(Date.now()).toBeGreaterThanOrEqual(realBefore);
  } finally {
    jest.useRealTimers();
  }
});

// The message holds the date string, so it can be a string that cannot be created. Building it aborted the process
// (`panic(main thread): abort() called`, exit code 134), also inside try / catch. It is now `RangeError: Out of memory`.
// `BUN_JSC_maxSingleAllocationSize` exists in debug WTF only. It makes every fallible WTF allocation above the cap
// fail. The date string is 16-bit and 100 bytes under the cap. The message is 16-bit too and 77 characters longer,
// so the message is the allocation that fails.
test.concurrent.skipIf(!isDebug)(
  "setSystemTime throws when the message for an invalid date string cannot be allocated",
  async () => {
    const cap = 4 * 1024 ** 2;
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const { vi, jest, setSystemTime } = Bun.jest(import.meta.path);
        // The date parser needs a buffer over the cap for an 8-bit string of this length. A 16-bit string of ASCII it reads as it is.
        const wide = "\\u0100" + Buffer.alloc(${(cap - 100) / 2}, "q").toString();
        wide.charCodeAt(0);
        const date = wide.slice(1);
        const setters = { "vi.setSystemTime": vi.setSystemTime, "jest.setSystemTime": jest.setSystemTime, setSystemTime };
        for (const [name, set] of Object.entries(setters)) {
          set(5000);
          let result;
          try {
            set(date);
            result = "did not throw";
          } catch (e) {
            result = e.name + ": " + e.message.slice(0, 80);
          }
          console.log(name + ": " + result + ", and the time is " + Date.now());
        }
        `,
      ],
      env: { ...bunEnv, BUN_JSC_maxSingleAllocationSize: String(cap) },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim().split("\n"), stderr, exitCode }).toEqual({
      stdout: [
        "vi.setSystemTime: RangeError: Out of memory, and the time is 5000",
        "jest.setSystemTime: RangeError: Out of memory, and the time is 5000",
        "setSystemTime: RangeError: Out of memory, and the time is 5000",
      ],
      stderr: "",
      exitCode: 0,
    });
  },
);

test("chainable timer functions return their receiver only when called as a method", () => {
  // When a closed-over or module binding is called bare, JSC passes the scope object as `this`.
  const {
    useFakeTimers,
    advanceTimersByTime,
    advanceTimersToNextTimer,
    runOnlyPendingTimers,
    runAllTimers,
    clearAllTimers,
    useRealTimers,
  } = jest;
  const bare = () => [
    useFakeTimers(),
    advanceTimersByTime(0),
    advanceTimersToNextTimer(),
    runOnlyPendingTimers(),
    runAllTimers(),
    clearAllTimers(),
    setSystemTime(),
    useRealTimers(),
  ];
  try {
    expect([
      jest.useFakeTimers(),
      jest.advanceTimersByTime(0),
      jest.advanceTimersToNextTimer(),
      jest.runOnlyPendingTimers(),
      jest.runAllTimers(),
      jest.clearAllTimers(),
      jest.setSystemTime(),
    ]).toEqual(new Array(7).fill(jest));
    expect(bare()).toEqual(new Array(8).fill(undefined));
  } finally {
    expect(jest.useRealTimers()).toBe(jest);
  }
});

test.each(["'x'", "Symbol()", "1n"])("useFakeTimers does not crash when globalThis.setTimeout is %s", async value => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `globalThis.setTimeout = ${value};
         const jest = Bun.jest().jest;
         jest.useFakeTimers();
         jest.useRealTimers();
         console.log("ok");`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
  expect(proc.signalCode).toBeNull();
});

test("useFakeTimers() skips the clock marker when setTimeout is frozen or a WebAssembly GC object", () => {
  // (module (type $s (struct (field (mut i32)))) (func (export "mk") (result (ref null $s)) struct.new_default $s))
  // prettier-ignore
  const bytes = new Uint8Array([0,0x61,0x73,0x6d,1,0,0,0, 1,10,2, 0x5f,1,0x7f,1, 0x60,0,1,0x63,0, 3,2,1,1, 7,6,1,2,0x6d,0x6b,0,0, 10,7,1,5,0,0xfb,1,0,0x0b]);
  const struct = (new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports.mk as Function)();
  const original = globalThis.setTimeout;
  try {
    for (const value of [Object.freeze(() => {}), struct]) {
      globalThis.setTimeout = value;
      jest.useFakeTimers();
      expect(jest.isFakeTimers()).toBe(true);
      expect(Reflect.ownKeys(value)).not.toContain("clock");
      globalThis.setTimeout = original;
      jest.useRealTimers();
    }
  } finally {
    globalThis.setTimeout = original;
    jest.useRealTimers();
  }
});

test("real timer heap is ticked against the real clock under useFakeTimers", async () => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", path.join(import.meta.dir, "test-timers-gc-spin-fixture.ts")],
    env: { ...bunEnv, BUN_GC_TIMER_DISABLE: undefined, BUN_GC_TIMER_INTERVAL: undefined },
    stdout: "pipe",
    stderr: "pipe",
    // Pre-fix the child spins at 100% CPU; bound it so it doesn't outlive the
    // runner by long when the parent test times out on the unfixed build.
    timeout: 20_000,
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  if (exitCode !== 0) console.error(stderr);
  expect(stdout).toContain("DRAIN_OK");
  // null => exited on its own; non-null => killed by the spawn timeout (spun).
  expect(proc.signalCode).toBeNull();
  expect(exitCode).toBe(0);
});

describe.each([
  ["net", () => net.createServer()],
  ["http", () => http.createServer()],
])("%s.Server#listen() while fake timers are active", (_, createServer) => {
  test("emits 'listening' without fake time being advanced", async () => {
    jest.useFakeTimers();
    try {
      const server = createServer();
      try {
        const listening = once(server, "listening");
        server.listen(0, "127.0.0.1");
        // The deferred emit must not be a timer, or it would sit in the fake heap.
        expect(jest.getTimerCount()).toBe(0);
        await listening;
        expect(server.listening).toBe(true);
        expect(server.address()).toMatchObject({ address: "127.0.0.1", port: expect.any(Number) });
      } finally {
        server.close();
      }
    } finally {
      jest.useRealTimers();
    }
  });

  test("emits 'error' for a port that is in use without fake time being advanced", async () => {
    const holder = createServer();
    try {
      holder.listen(0, "127.0.0.1");
      await once(holder, "listening");
      const { port } = holder.address() as net.AddressInfo;

      jest.useFakeTimers();
      try {
        const server = createServer();
        const errored = once(server, "error");
        server.listen(port, "127.0.0.1");
        expect(jest.getTimerCount()).toBe(0);
        const [err] = await errored;
        expect(err).toMatchObject({ code: "EADDRINUSE" });
        expect(server.listening).toBe(false);
      } finally {
        jest.useRealTimers();
      }
    } finally {
      holder.close();
    }
  });
});

test("Bun.serve's Date header timer is not enrolled in fake timers", async () => {
  using server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("hi") });

  jest.useFakeTimers();
  try {
    // Accepting the connection arms the internal 1s Date header timer.
    const res = await fetch(`http://127.0.0.1:${server.port}/`);
    await res.text();

    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});
