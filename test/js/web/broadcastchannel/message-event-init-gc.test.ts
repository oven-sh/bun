import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows } from "harness";

// Regression test for a data race in MessageEvent between the mutator thread
// (initMessageEvent() reassigning m_data) and the GC marker thread
// (visitChildren → memoryCost() reading m_data via std::visit). The lock guard
// around m_data was written as `Locker { lock };`, a temporary that destructs
// immediately, so the critical section was never actually held. When m_data
// holds a Ref (a binary message of a WebSocket) the GC visitor could observe a
// torn variant — ~Ref() nulls m_ptr before the variant index is updated — and
// crash with `ASSERTION FAILED: m_ptr` in Ref::operator-> (SIGSEGV in release).
//
// The race window is the few instructions between ~Ref()'s
// exchange(m_ptr, nullptr) and the variant index write, so we need many
// fresh Ref→JSValueTag transitions under concurrent marking to hit it. Each
// round supplies a fresh batch whose initMessageEvent() call performs the racy
// variant reassignment. `-e` marks on one thread unless told otherwise, and an
// eden collection does not visit an event that has survived another.
//
// collectContinuously is prohibitively slow on Windows CI; the m_data race is
// platform-agnostic C++ so POSIX coverage is sufficient.
test.skipIf(isWindows)(
  "MessageEvent.initMessageEvent does not race GC visitor on m_data",
  async () => {
    const script = /* js */ `
    const N = 500;
    const server = Bun.serve({
      port: 0,
      fetch: (request, server) => void server.upgrade(request),
      websocket: {
        message(ws) {
          for (let i = 0; i < N; i++) ws.send(new Uint8Array(16));
        },
      },
    });
    const ws = new WebSocket(server.url);
    ws.binaryType = "arraybuffer";
    await new Promise(r => (ws.onopen = r));
    let fresh, resolver;
    ws.onmessage = e => void (fresh.push(e) === N && resolver());
    const ROUNDS = 20;
    for (let round = 0; round < ROUNDS; round++) {
      fresh = [];
      const delivered = new Promise(r => (resolver = r));
      ws.send("more");
      await delivered;
      // Each fresh event's m_data is a Ref<ArrayBuffer>; this
      // reassigns it to JSValueTag while the concurrent collector may be
      // inside memoryCost() on the same event.
      for (const e of fresh) e.initMessageEvent("y", false, false, 0);
    }
    ws.close();
    server.stop(true);
    console.log("OK");
  `;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: {
        ...bunEnv,
        BUN_JSC_collectContinuously: "1",
        BUN_JSC_numberOfGCMarkers: "4",
        BUN_JSC_useGenerationalGC: "0",
      },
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
