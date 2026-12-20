import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows } from "harness";

// initMessageEvent() replaces the data of an event while a marker thread visits it. `all` gives each
// collection more events to visit, and each round brings a fresh batch.
//
// collectContinuously is prohibitively slow on Windows CI.
test.skipIf(isWindows)(
  "MessageEvent.initMessageEvent does not race the GC visitor",
  async () => {
    const script = /* js */ `
    const bc1 = new BroadcastChannel("message-event-init-gc");
    const bc2 = new BroadcastChannel("message-event-init-gc");
    const all = [];
    let fresh = [];
    let want = 0;
    let resolver = null;
    bc2.onmessage = e => {
      fresh.push(e);
      all.push(e);
      if (resolver && all.length >= want) {
        const r = resolver;
        resolver = null;
        r();
      }
    };
    const N = 100;
    const ROUNDS = 100;
    for (let round = 0; round < ROUNDS; round++) {
      fresh = [];
      want = all.length + N;
      const delivered = new Promise(r => (resolver = r));
      for (let i = 0; i < N; i++) bc1.postMessage({ big: new ArrayBuffer(1024 * 64), i });
      await delivered;
      for (const e of fresh) e.initMessageEvent("y", false, false, 0);
    }
    bc1.close();
    bc2.close();
    console.log("OK");
  `;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: { ...bunEnv, BUN_JSC_collectContinuously: "1" },
      stderr: "pipe",
      stdout: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    const filteredStderr = stderr
      .split(/\r?\n/)
      .filter(line => line && !line.startsWith("WARNING: ASAN interferes"))
      .join("\n");

    expect(filteredStderr).toBe("");
    expect(stdout.trim()).toBe("OK");
    expect(exitCode).toBe(0);
  },
  isDebug || isASAN ? 300_000 : 60_000,
);
