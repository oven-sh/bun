import type { Socket, SocketHandler } from "bun";
import { socketFaultInjection as fault, setSocketOptions } from "bun:internal-for-testing";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isMacOS, isMusl, isWindows, tempDir, tls } from "harness";
import { once } from "node:events";
import http2 from "node:http2";
import net from "node:net";
import { join } from "node:path";

const skip = !fault.available() || isWindows;

// The two TLS fixtures below each run a server in a child Bun process and
// drive raw TLS clients from a grandchild; they print one JSON summary line
// on success (or on a step deadline, with `error` set). `stderrTail` is only
// populated when the fixture did not exit cleanly, so the abort/assertion
// message shows up in the failure diff next to whatever summary it managed to
// print. Only the low-prio fixture needs fault injection; the sibling fixture
// needs just `bun:internal-for-testing`, which `bunEnv` unlocks on every
// build, so it runs on every lane like it did before.
//
// The explicit timeout is required: a bare `bun bd test <file>` applies Bun's
// 5000ms default, and each fixture spawns two Bun processes and takes a few
// seconds on a debug+ASAN build.
//
// On macOS the fixtures get a directory for unix sockets, because TCP loopback
// does not deliver inside write() there (see tls-fixture-transport.ts). The
// low-prio fixture does not use it. It needs fault injection, so on macOS only
// a local debug build runs it and no CI lane does: a change of its transport
// could not be checked there.
async function runFixture(name: string, ...args: string[]) {
  using unixDir = isMacOS ? tempDir("tlsq", {}) : undefined;
  await using proc = Bun.spawn({
    cmd: [bunExe(), join(import.meta.dir, name), ...args],
    env: { ...bunEnv, TLS_FIXTURE_UNIX_DIR: unixDir && String(unixDir) },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  let summary: unknown = stdout.trim();
  try {
    summary = JSON.parse(stdout.trim().split("\n").pop()!);
  } catch {}
  return {
    summary,
    signalCode: proc.signalCode,
    exitCode,
    stderrTail: exitCode === 0 ? "" : stderr.slice(-2000),
  };
}

// uSockets' TLS low-priority handshake queue (loop->data.low_prio_head)
// shares its prev/next links with group->head_sockets. A socket already
// parked in the queue used to be parked a SECOND time whenever a writable
// dispatch re-enabled its readable poll bit (a backpressured handshake
// flight retry does that), running us_internal_socket_group_unlink_socket on
// low-prio-queue links and cross-wiring the two lists. In debug/ASAN builds
// the double-incremented low_prio_count trips the group-deinit assertion; in
// release builds freed sockets stay reachable from both lists
// (heap-use-after-free in us_internal_socket_group_unlink_socket /
// us_internal_handle_low_priority_sockets).
//
// Per wave of 32 sockets the fixture reports how many closed in the loop
// iteration right after it made all 32 readable at once (`direct`: the
// 5-per-iteration handshake budget) and how many closed in a later iteration
// (`parked`: they sat in the queue and were re-enabled 5 per iteration, so
// the last one closes ceil(27 / 5) + 1 = 7 iterations after the burst). A
// fixture that stopped parking sockets would report direct: 32.
test.concurrent.skipIf(skip)(
  "TLS low-prio queue: a parked socket whose readable poll is re-enabled is not parked twice",
  async () => {
    const wave = { direct: 5, parked: 27, iterations: 7 };
    expect(await runFixture("tls-low-prio-queue-fixture.ts")).toEqual({
      summary: {
        rounds: 2,
        // 2 rounds x (1 primer + 2 waves x 32).
        opened: 130,
        closed: 130,
        // Every socket is closed mid-handshake, which reports the handshake as
        // failed: the wave sockets by the unread-ciphertext guard, the primers
        // by stop(true) with their flight still unsent after the peer's FIN.
        handshakeFailed: 130,
        handshakeOk: 0,
        data: 0,
        errors: 0,
        waves: [wave, wave, wave, wave],
      },
      signalCode: null,
      exitCode: 0,
      stderrTail: "",
    });
  },
  60_000,
);

// us_socket_group_close_all_ex walks group->head_sockets during
// server.stop(true), closing each connection. Closing a socket dispatches its
// JS close/handshake handler; if that handler closes a *sibling* connection,
// the walk used to advance onto the freed sibling it had cached as `next` and
// dereference its vtable (`panic: us_socket_t with kind=invalid`, a
// use-after-free). The fixture's handlers close the sibling accepted right
// before the socket being closed, which in the `walk` scenario is exactly the
// walk's next entry, and in the `parked` scenario is one of the N - 5 sockets
// sitting in the low-priority queue while stop(true) drains it.
//
// 64 sockets per scenario; each handler pair removes the socket being closed
// plus two siblings, so 21 steps close 63 sockets and the last one has no
// sibling left: 42 sibling closes. `flightsReceived` is how many of the
// child's sockets received any bytes before the server closed them: none in
// `walk` (every socket is paused), exactly the 5-per-iteration budget in
// `parked`, which proves the other 59 were parked when stop(true) ran.
test.concurrent(
  "TLS server.stop(true): a close handler that closes a sibling does not crash the teardown walk",
  async () => {
    const scenario = (kind: string, flightsReceived: number) => ({
      kind,
      opened: 64,
      closed: 64,
      handshakeFailed: 64,
      handshakeOk: 0,
      data: 0,
      errors: 0,
      siblingCloses: 42,
      flightsReceived,
    });
    expect(await runFixture("tls-close-all-sibling-fixture.ts")).toEqual({
      summary: { scenarios: [scenario("walk", 0), scenario("parked", 5)] },
      signalCode: null,
      exitCode: 0,
      stderrTail: "",
    });
  },
  60_000,
);

// us_socket_pause on a socket that is parked in the low-priority handshake
// queue only sets is_paused (parking switched its reads off already), and the
// queue drain used to switch the reads back on without looking at the flag:
// the handshake ran, and `handshake` and `data` reached a socket whose pause()
// had returned. This fixture keeps its clients in its own process, so it needs
// no grandchild. It parks 27 of 32 accepted sockets, pauses all 32, and turns
// the loop until the queue has drained several times over.
// `clientHandshakesWhilePaused` counts the clients that completed their
// handshake in that time: exactly the 5-per-iteration budget, read before the
// pause, which also proves that the other 27 were parked. resume() then brings
// all 32 back.
test.concurrent(
  "TLS low-prio queue: the drain does not resume a socket that was paused while parked",
  async () => {
    expect(await runFixture("tls-pause-parked-handshake-fixture.ts")).toEqual({
      summary: {
        opened: 32,
        whilePaused: { handshake: 0, data: 0 },
        clientHandshakesWhilePaused: 5,
        serverHandshakes: 32,
        serverData: 32,
        pongs: 32,
        errors: 0,
      },
      signalCode: null,
      exitCode: 0,
      stderrTail: "",
    });
  },
  60_000,
);

// The loop turned a parked socket's reads off, so its peer isn't idle and its timeouts must wait. The fixture parks 15
// of 20 Bun.listen sockets, runs the timeout sweep by hand and counts `timeout` handlers as [while parked, after release].
// Firing on a parked socket gives shortest [20, 0, 0], losing the timeout in the queue gives [5, 0, 0].
test.concurrent(
  "TLS low-prio queue: a parked socket's timeout fires after the queue releases it",
  async () => {
    expect(await runFixture("tls-parked-handshake-timeout-fixture.ts")).toEqual({
      summary: {
        opened: 20,
        shortest: [5, 0, 15],
        unarmed: [0, 0],
        parkedTooLong: [5, 15],
        parkedAgain: [],
        peerEnded: [],
        errors: 0,
      },
      signalCode: null,
      exitCode: 0,
      stderrTail: "",
    });
  },
  60_000,
);

// The 30 ticks belong to the timeout the owner armed, not to one stay in the queue. The fixture arms one timeout and
// parks 15 of the 20 sockets four times, for 10 ticks each: [timeouts in the first two stays, in the last two].
test.concurrent(
  "TLS low-prio queue: the time a handshake waits for its turn is added to its deadline at most once",
  async () => {
    const result = await runFixture("tls-parked-handshake-timeout-fixture.ts", "again");
    expect(result).toEqual({
      summary: {
        opened: 20,
        shortest: [],
        unarmed: [],
        parkedTooLong: [],
        parkedAgain: [expect.any(Number), expect.any(Number)],
        peerEnded: [],
        errors: 0,
      },
      signalCode: null,
      exitCode: 0,
      stderrTail: "",
    });
    const [early, late] = (result.summary as { parkedAgain: number[] }).parkedAgain;
    // At least 10 sockets were parked in both of the first two stays, whichever 5 each round read.
    expect(early).toBeGreaterThanOrEqual(5);
    expect(early).toBeLessThanOrEqual(10);
    expect(early + late).toBe(20);
  },
  60_000,
);

// A peer that sends a ClientHello and leaves keeps no state, so it must not hold a descriptor for the 30 ticks.
test.concurrent(
  "TLS low-prio queue: a parked socket's timeout doesn't wait once its peer has ended",
  async () => {
    expect(await runFixture("tls-parked-handshake-timeout-fixture.ts", "ended")).toEqual({
      summary: {
        opened: 20,
        shortest: [],
        unarmed: [],
        parkedTooLong: [],
        parkedAgain: [],
        peerEnded: [0, 20],
        errors: 0,
      },
      signalCode: null,
      exitCode: 0,
      stderrTail: "",
    });
  },
  60_000,
);

// A sweep visits the parked sockets, so they hold its timer like the sockets that are linked in a group, and the queue
// keeps a sweep due in each period. The fixture's loop has the server's sockets only. It counts the holders after each
// step and names the steps that moved the deadline.
test.concurrent(
  "TLS low-prio queue: the timeout sweep keeps running while every socket waits in the handshake queue",
  async () => {
    expect(await runFixture("tls-parked-handshake-sweep-timer-fixture.ts")).toEqual({
      summary: {
        idle: 0,
        accepted: 20,
        parked: 20,
        notParked: 5,
        allParked: 15,
        linked: [16, 15, 16, 15, 16, 15],
        closedInQueue: 10,
        releasedDifference: 0,
        closed: 0,
        lastOneParked: 1,
        parkingArmsTheDeadline: true,
        deadlineMoved: [],
        timedOutAfterHeldLoop: 0,
        timedOutAfterSleep: [2 * 5, 2 * 5 + 2],
        iterationsWhileParked: 0,
      },
      signalCode: null,
      exitCode: 0,
      stderrTail: "",
    });
  },
  60_000,
);

// A parked socket's input can't wake the loop, so the loop must keep iterating until the queue is empty. The fixture
// parks 59 of 64 sockets and pauses all but the one released last, so no readable event drives the next iteration.
// Reaching that socket takes ceil(58 / 5) = 12 iterations, plus its handshake's round trips.
test.concurrent(
  "TLS low-prio queue: the loop releases parked sockets without an unrelated event",
  async () => {
    const result = await runFixture("tls-parked-handshake-turns-fixture.ts");
    expect(result).toEqual({
      summary: { opened: 64, clientHandshakes: 6, iterationsToHandshake: expect.any(Number), errors: 0 },
      signalCode: null,
      exitCode: 0,
      stderrTail: "",
    });
    const { iterationsToHandshake } = result.summary as { iterationsToHandshake: number };
    expect(iterationsToHandshake).toBeGreaterThanOrEqual(12);
    expect(iterationsToHandshake).toBeLessThanOrEqual(24);
  },
  60_000,
);

// With a deferred accept (Linux) the accept path dispatches a new socket's first readable event itself. Of 12
// connections that arrive with input, the server times out the 5 it read, and the 7 it parked only after their release.
test.concurrent.skipIf(!isLinux)(
  "TLS low-prio queue: Bun.serve parks an accepted connection that has input once the handshake budget is spent",
  async () => {
    expect(await runFixture("tls-serve-deferred-accept-fixture.ts")).toEqual({
      summary: { clients: 12, closedWhileParked: 5, closedAfterRelease: 12 },
      signalCode: null,
      exitCode: 0,
      stderrTail: "",
    });
  },
  60_000,
);

// us_poll_start_rc registers the socket with the event loop. The fd is always
// fresh from the kernel at that point, so the failure path is unreachable
// without injection; each case runs in a subprocess so a crash surfaces as a
// non-zero exit rather than taking the test runner down.
describe.skipIf(!fault.available())("poll_start failure is reported, not a crash", () => {
  // WSAENOTSOCK is what Winsock yields for a bad handle. ENOMEM is
  // one of the documented EPOLL_CTL_ADD failure modes.
  const errno = isWindows ? 10038 : "ENOMEM";
  const arm = `fault.set({ syscall: "poll_start", action: "errno", errno: ${JSON.stringify(errno)}, repeat: 1 })`;

  async function run(body: string) {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const { socketFaultInjection: fault } = require("bun:internal-for-testing");
         try { ${body} } finally { fault.clear(); }`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({
      stdout: stdout.trim(),
      signalCode: proc.signalCode,
      exitCode,
      stderrTail: exitCode === 0 ? "" : stderr.slice(-2000),
    }).toEqual({ stdout: "OK", signalCode: null, exitCode: 0, stderrTail: "" });
  }

  test.concurrent("Bun.listen", () =>
    run(`
      ${arm};
      let err;
      try {
        const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
        server.stop(true);
      } catch (e) { err = e; }
      if (!(err instanceof Error)) throw new Error("expected Bun.listen to throw, got: " + err);
      // A second listen after the one-shot fault disarms must succeed, proving
      // the failed attempt didn't corrupt loop state.
      const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
      server.stop(true);
      console.log("OK");
    `),
  );

  test.concurrent.skipIf(isWindows).each(['"ignore"', '"pipe"', 'new Blob(["a"])', "new ReadableStream()"])(
    "Bun.spawn with ipc and stdin %s",
    stdin =>
      run(`
      const { fstatSync, readdirSync } = require("fs");
      const isSocket = fd => { try { return fstatSync(+fd).isSocket(); } catch { return false; } };
      const sockets = () => readdirSync("/dev/fd").filter(isSocket).length;
      const before = sockets();
      const exited = Promise.withResolvers();
      ${arm};
      let err;
      try {
        Bun.spawn({ cmd: ["sleep", "100"], stdin: ${stdin}, stdout: "ignore", ipc() {}, onExit: exited.resolve }).kill();
      } catch (e) { err = e; }
      if (err?.code !== "ENOMEM") throw new Error("expected Bun.spawn to throw ENOMEM, got: " + err);
      const { signalCode } = await exited.promise;
      if (signalCode !== "SIGKILL") throw new Error("expected the child to be killed, got: " + signalCode);
      while (sockets() > before) await new Promise(setImmediate);
      console.log("OK");
    `),
  );

  test.concurrent.skipIf(isWindows)("child_process.fork", () =>
    run(`
      ${arm};
      let err;
      try { require("child_process").fork("-e", ["setInterval(() => {}, 1000)"]).kill(); } catch (e) { err = e; }
      if (err?.code !== "ENOMEM" || err.syscall !== "spawn") throw new Error("expected fork to throw ENOMEM, got: " + err);
      console.log("OK");
    `),
  );

  test.concurrent("Bun.udpSocket", () =>
    run(`
      ${arm};
      let err;
      try {
        const s = await Bun.udpSocket({ hostname: "127.0.0.1", port: 0 });
        s.close();
      } catch (e) { err = e; }
      if (!(err instanceof Error)) throw new Error("expected Bun.udpSocket to reject, got: " + err);
      const s = await Bun.udpSocket({ hostname: "127.0.0.1", port: 0 });
      s.close();
      console.log("OK");
    `),
  );

  test.concurrent("Bun.connect", () =>
    run(`
      const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {}, open() {}, close() {} } });
      try {
        ${arm};
        let err;
        try {
          const s = await Bun.connect({ hostname: "127.0.0.1", port: server.port, socket: { data() {} } });
          s.end();
        } catch (e) { err = e; }
        if (!(err instanceof Error)) throw new Error("expected Bun.connect to reject, got: " + err);
        const s = await Bun.connect({ hostname: "127.0.0.1", port: server.port, socket: { data() {}, open(s) { s.end(); } } });
        s.end();
        console.log("OK");
      } finally {
        server.stop(true);
      }
    `),
  );
});

test.concurrent.skipIf(skip).each(["ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH", "EPERM", "ENOBUFS", "EMFILE"])(
  "Bun.connect to a hostname reports %s when that's why its last address failed",
  async errno => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const { socketFaultInjection: fault, dnsCacheSeed } = require("bun:internal-for-testing");
         dnsCacheSeed("two-addresses.test", ["127.0.0.1", "127.0.0.1"]);
         fault.set({ syscall: "connect", action: "errno", errno: ${JSON.stringify(errno)}, repeat: -1 });
         const result = await Bun.connect({ hostname: "two-addresses.test", port: 1, socket: { data() {} } }).then(
           () => "connected",
           e => e.code,
         );
         fault.clear();
         console.log(result, Bun.dns.getCacheStats().size);`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // The failed connect also evicts the name from the DNS cache.
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: errno + " 0\n", stderr: "", exitCode: 0 });
  },
);

// A paused socket whose peer hung up is taken out of epoll by the dispatcher
// (EPOLLHUP is level-triggered and cannot be masked) and registered again by
// resume(), which is a fresh EPOLL_CTL_ADD and can fail the way the first one
// can. epoll only: other backends never park the fd, so their resume is a
// plain filter/poll change with nothing for the hook to fail. onread mode, because
// like in node only that mode's pause() stops the handle (a plain pause() keeps
// reading into the stream's buffer, which would deliver the reply as data here).
test.concurrent.skipIf(!fault.available() || !isLinux)(
  "resume() of a parked socket that cannot be registered again fails the socket instead of leaving it deaf",
  async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const { socketFaultInjection: fault } = require("bun:internal-for-testing");
        const net = require("net");
        const { once } = require("events");
        let resolveClosed;
        const serverClosed = new Promise(r => (resolveClosed = r));
        const server = net.createServer({ allowHalfOpen: true }, s => {
          s.resume();
          s.on("end", () => s.write(Buffer.alloc(64 * 1024, 0x61), () => s.end()));
          s.on("close", resolveClosed);
        });
        server.listen(0, async () => {
          const onread = { buffer: Buffer.alloc(4096), callback: () => console.log("data") };
          const conn = net.connect({ port: server.address().port, allowHalfOpen: true, onread });
          await once(conn, "connect");
          conn.end();
          conn.pause();
          await serverClosed;
          server.close();
          // The peer's FIN reached our fd before its close event reached us, so
          // the next poll phase reports the hangup and parks the socket; an
          // immediate runs after that phase.
          await new Promise(r => setImmediate(r));
          conn.on("error", e => console.log("error", e.code, e.syscall));
          conn.on("end", () => console.log("end"));
          conn.on("close", hadError => console.log("close", hadError));
          fault.set({ syscall: "poll_start", action: "errno", errno: "ENOMEM", repeat: 1 });
          try {
            conn.resume();
          } finally {
            fault.clear();
          }
        });
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim().split("\n"), stderr: stderr.trim(), exitCode }).toEqual({
      stdout: ["error ENOMEM read", "close true"],
      stderr: "",
      exitCode: 0,
    });
  },
);

// An injected send() errno that is neither would-block/transient
// (EAGAIN/ENOBUFS/ENOMEM) nor a known peer-gone error (EPIPE/ECONNRESET/...)
// exercises the bounded unclassified-errno retry in
// us_socket_write_check_error. EPROTOTYPE is the canonical member of that
// class: macOS returns it racily from send() on healthy sockets. The
// contract, observed broken in darwin CI wire tapes before the fix (h2
// client writes the connection preface, then never writes again - no
// SETTINGS ACK, no error, no close):
//   - a transient burst must recover through the writable rearm/retry
//     machinery with no observable hiccup, and
//   - a sustained errno must surface as session teardown, never a silent
//     half-alive jam with the bytes parked forever.
//
// These run in the test process itself, and the send rule slot is process
// global (one rule per syscall), so they must not overlap each other. They
// are still `concurrent` so they overlap the fixture tests above, which only
// wait on child processes; `serialized` chains them behind one another. The
// time a test spends waiting in that chain counts against its own timeout, so
// each one gets an explicit timeout instead of Bun's 5000ms default.
// The peer stays half-open and never answers the FIN, so only the writer can close the socket.
// The close does not read for a paused socket: a peer that keeps sending would hold the loop.
test.skipIf(skip).each(["reading", "paused"] as const)(
  "send → more bytes than it was given: a %s Bun.connect socket sends nothing more and closes",
  async state => {
    let received = "";
    let read = "";
    const peerOpened = Promise.withResolvers<void>();
    const peerEnded = Promise.withResolvers<void>();
    const listener = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      allowHalfOpen: true,
      socket: {
        open(peer) {
          peer.write("unread");
          peerOpened.resolve();
        },
        data: (_, chunk) => void (received += chunk),
        end: () => peerEnded.resolve(),
      },
    });
    try {
      const closed = Promise.withResolvers<string | undefined>();
      const socket = await Bun.connect({
        hostname: "127.0.0.1",
        port: listener.port,
        socket: {
          data: (_, chunk) => void (read += chunk),
          close: (_, error) => closed.resolve((error as NodeJS.ErrnoException | undefined)?.code),
        },
      });
      if (state === "paused") socket.pause();
      await peerOpened.promise;
      fault.set({ syscall: "send", action: "excess", fd: (socket as any).fd });
      const writes = [socket.write("hello"), socket.write("again")];
      const code = await closed.promise;
      await peerEnded.promise;
      expect({ writes, code, received, read }).toEqual({
        writes: [-1, -1],
        code: "ECONNRESET",
        received: "",
        read: state === "paused" ? "" : expect.any(String),
      });
    } finally {
      listener.stop(true);
    }
  },
);

test.skipIf(skip).each(["EPROTOTYPE", "EPERM"])(
  "send → sustained %s: close() gets it for the tail of end(data)",
  async errno => {
    using listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    const closed = Promise.withResolvers<NodeJS.ErrnoException | undefined>();
    const socket = await Bun.connect({
      hostname: "127.0.0.1",
      port: listener.port,
      socket: { data() {}, close: (_, error) => closed.resolve(error) },
    });
    try {
      fault.set({ syscall: "send", action: "errno", errno: errno as any, repeat: -1, fd: (socket as any).fd });
      expect(socket.end("hello")).toBe(5);
      expect(await closed.promise).toMatchObject({ code: errno, syscall: "write" });
    } finally {
      fault.clear();
    }
  },
);

describe.skipIf(skip)("a paused socket closes with the error of a failed send", () => {
  const cases = (["listen", "connect"] as const).flatMap(side =>
    (["tcp", "unix", "tls"] as const).flatMap(transport =>
      ([true, false] as const).flatMap(input =>
        (["ECONNRESET", "EPIPE"] as const).map(errno => {
          // The TLS layer reports a reset that its own send meets as a failed read.
          const syscall = transport === "tls" && errno === "ECONNRESET" ? "read" : "write";
          return [side, transport, input, errno, syscall] as const;
        }),
      ),
    ),
  );
  test.each(cases)("Bun.%s over %s (input: %p): %s is a failed %s", async (side, transport, input, errno, syscall) => {
    using dir = tempDir("paused-end", {});
    const events: string[] = [];
    const opened = Promise.withResolvers<Socket>();
    const peerOpened = Promise.withResolvers<Socket>();
    const peerSawTheEnd = Promise.withResolvers<void>();
    const ready = transport === "tls" ? "handshake" : "open";
    const underTest: SocketHandler = {
      [ready]: (socket: Socket) => opened.resolve(socket),
      data: (_, chunk) => void events.push(`data ${chunk.length}`),
      drain: () => void events.push("drain"),
      error: (_, error) => void events.push(`error ${(error as NodeJS.ErrnoException).code}`),
      close: (_, error) => {
        const { code, syscall } = (error ?? {}) as NodeJS.ErrnoException;
        events.push(`close ${code} ${syscall}`);
      },
    };
    const peerHandlers: SocketHandler = {
      [ready](socket: Socket) {
        socket.pause();
        peerOpened.resolve(socket);
      },
      data() {},
      error() {},
      end: () => peerSawTheEnd.resolve(),
      close: () => peerSawTheEnd.resolve(),
    };
    const unix = join(String(dir), "socket");
    using listener = Bun.listen({
      ...(transport === "unix" ? { unix } : { hostname: "127.0.0.1", port: 0 }),
      tls: transport === "tls" ? { key: tls.key, cert: tls.cert } : undefined,
      socket: side === "listen" ? underTest : peerHandlers,
    } as any);
    await Bun.connect({
      ...(transport === "unix" ? { unix } : { hostname: "127.0.0.1", port: listener.port }),
      tls: transport === "tls" ? { ca: tls.cert } : undefined,
      socket: side === "connect" ? underTest : peerHandlers,
    } as any);
    const [socket, peer] = await Promise.all([opened.promise, peerOpened.promise]);
    try {
      // Small buffers on both ends, so most of the chunk waits in user space until the peer reads.
      setSocketOptions(socket, 1, 4096);
      setSocketOptions(peer, 2, 4096);
      socket.pause();
      // A TLS client has had the `drain` that follows its handshake.
      events.length = 0;
      const size = 1 << 20;
      expect(socket.end(Buffer.alloc(size))).toBe(size);
      if (input) peer.write("input");
      fault.set({ syscall: "send", action: "errno", errno, repeat: -1, fd: (socket as any).fd });
      peer.resume();
      // The failed send shuts the write side down.
      await peerSawTheEnd.promise;
      for (let turn = 0; turn < 3; turn++) await new Promise(resolve => setImmediate(resolve));
      expect(events).toEqual([`close ${errno} ${syscall}`]);
    } finally {
      fault.clear();
      socket.terminate();
      peer.terminate();
    }
  });
});

describe.skipIf(skip)("h2 client under injected unclassified send errno (EPROTOTYPE)", () => {
  const H2_TIMEOUT_MS = 30_000;
  let chain: Promise<unknown> = Promise.resolve();
  function serialized<T>(body: () => Promise<T>): Promise<T> {
    const run = chain.then(body, body);
    chain = run.catch(() => {});
    return run;
  }

  /** Raw TCP server speaking just enough h2: tapes every client frame as
   * "t<type><a if flag 0x1: ACK, or END_STREAM on HEADERS>#<streamId>" and
   * reports them via onFrame. */
  function rawH2Server(
    onFrame: (frame: string) => void,
    opts: { sendPing?: boolean; onSocket?: (socket: net.Socket) => void } = {},
  ) {
    const { sendPing = true, onSocket } = opts;
    return net.createServer(socket => {
      socket.on("error", () => {});
      let buf = Buffer.alloc(0);
      let sawPreface = false;
      socket.on("data", (d: Buffer) => {
        buf = Buffer.concat([buf, d]);
        if (!sawPreface && buf.length >= 24) {
          buf = buf.subarray(24);
          sawPreface = true;
        }
        while (sawPreface && buf.length >= 9) {
          const len = buf.readUIntBE(0, 3);
          if (buf.length < 9 + len) break;
          const ack = buf.readUInt8(4) & 1 ? "a" : "";
          onFrame(`t${buf.readUInt8(3)}${ack}#${buf.readUInt32BE(5) & 0x7fffffff}`);
          buf = buf.subarray(9 + len);
        }
      });
      // Server SETTINGS + ACK of the client's SETTINGS, then (by default) a
      // PING the client must ACK - the ACK proves the client write path is
      // alive end-to-end after the injected failures.
      socket.write(Buffer.from([0, 0, 0, 4, 0, 0, 0, 0, 0]));
      socket.write(Buffer.from([0, 0, 0, 4, 1, 0, 0, 0, 0]));
      if (sendPing) {
        socket.write(Buffer.concat([Buffer.from([0, 0, 8, 6, 0, 0, 0, 0, 0]), Buffer.alloc(8, 3)]));
      }
      onSocket?.(socket);
    });
  }

  /** Connects an http2 client and arms the send-errno rule on its socket fd
   * as soon as the session is connected (before the SETTINGS ACK window).
   * Every session and stream lifecycle event is recorded in `events`. */
  async function connectAndJam(repeat: number, errno = "EPROTOTYPE") {
    const frames: string[] = [];
    const events: string[] = [];
    let onFrame: (f: string) => void = f => frames.push(f);
    const server = rawH2Server(f => onFrame(f));
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const client = http2.connect(`http://127.0.0.1:${(server.address() as net.AddressInfo).port}`);
    client.on("error", e => events.push(`session-error:${(e as any).code ?? e.message}`));
    client.on("close", () => events.push("session-close"));
    client.on("goaway", code => events.push(`session-goaway:${code}`));
    client.on("connect", () => {
      const fd = (client.socket as any)?._handle?.fd ?? -1;
      // Recorded rather than asserted here: a throw inside the listener would
      // not reach the test body, while an unexpected event fails its toEqual.
      if (fd < 0) events.push("connect:no-fd");
      fault.set({ syscall: "send", action: "errno", errno: errno as any, after: 0, repeat, fd });
    });
    const req = client.request({ ":path": "/" });
    req.on("error", e => events.push(`stream-error:${(e as any).code ?? e.message}`));
    req.on("aborted", () => events.push("stream-aborted"));
    req.on("close", () => events.push(`stream-close:${req.rstCode}`));
    return {
      frames,
      events,
      setOnFrame(f: (frame: string) => void) {
        onFrame = frame => {
          frames.push(frame);
          f(frame);
        };
      },
      client,
      req,
      server,
      [Symbol.dispose]() {
        fault.clear();
        client.destroy();
        server.close();
      },
    };
  }

  test.concurrent(
    "transient burst (x8) recovers: HEADERS, SETTINGS ACK and PING ACK all reach the server",
    () =>
      serialized(async () => {
        using h = await connectAndJam(8);
        const pingAcked = new Promise<void>((resolve, reject) => {
          h.setOnFrame(f => f === "t6a#0" && resolve());
          h.client.on("close", () => reject(new Error(`session closed before PING ACK; tape: ${h.frames.join(",")}`)));
        });
        await pingAcked;
        // Client SETTINGS, the request HEADERS (END_STREAM: no body), the ACK of
        // the server's SETTINGS, then the PING ACK; nothing else, and no
        // session or stream event.
        expect({ frames: h.frames, events: h.events, destroyed: h.client.destroyed }).toEqual({
          frames: ["t4#0", "t1a#1", "t4a#0", "t6a#0"],
          events: [],
          destroyed: false,
        });
      }),
    H2_TIMEOUT_MS,
  );

  // A fatal-classified errno (EPIPE) latches transport_write_fatal, but the
  // same flush() cycle retries the buffered bytes (_generic_flush after the
  // failed uncork write) and can drain them - kernels return racy one-off
  // send errnos on healthy sockets (macOS EPROTOTYPE->EPIPE class). The
  // deferred close must re-verify instead of killing the recovered session.
  test.concurrent(
    "one-off fatal errno (EPIPE) whose bytes drain in the same flush cycle leaves the session alive",
    () =>
      serialized(async () => {
        const frames: string[] = [];
        const waiters: Array<{ want: string; count: number; resolve: () => void }> = [];
        const seen = (want: string) => frames.filter(f => f === want).length;
        function frameSeen(want: string, count = 1) {
          return new Promise<void>(resolve => {
            if (seen(want) >= count) return resolve();
            waiters.push({ want, count, resolve });
          });
        }
        let rawSocket: net.Socket | undefined;
        const server = rawH2Server(
          f => {
            frames.push(f);
            for (let i = waiters.length - 1; i >= 0; i--) {
              if (seen(waiters[i].want) >= waiters[i].count) waiters.splice(i, 1)[0].resolve();
            }
          },
          { sendPing: false, onSocket: s => (rawSocket = s) },
        );
        server.listen(0, "127.0.0.1");
        await once(server, "listening");
        const client = http2.connect(`http://127.0.0.1:${(server.address() as net.AddressInfo).port}`);
        const events: string[] = [];
        client.on("error", e => events.push(`session-error:${(e as any).code ?? e.message}`));
        client.on("close", () => events.push("session-close"));
        const req = client.request({ ":path": "/" });
        req.on("error", e => events.push(`stream-error:${(e as any).code ?? e.message}`));
        req.on("close", () => events.push(`stream-close:${req.rstCode}`));
        try {
          // The client's SETTINGS ACK on the wire means its write path is idle:
          // the next client send is the PING ACK triggered below.
          await frameSeen("t4a#0");
          const fd = (client.socket as any)?._handle?.fd ?? -1;
          expect(fd).toBeGreaterThanOrEqual(0);
          fault.set({ syscall: "send", action: "errno", errno: "EPIPE", after: 0, repeat: 1, fd });
          const acked = frameSeen("t6a#0");
          rawSocket!.write(Buffer.concat([Buffer.from([0, 0, 8, 6, 0, 0, 0, 0, 0]), Buffer.alloc(8, 5)]));
          await acked;
          // The ACK reached the server, so the transport recovered. The
          // stale-latch deferred close runs from the deferred task queue, once
          // per loop iteration; give it several iterations to (wrongly) fire.
          for (let i = 0; i < 10; i++) await new Promise(r => setImmediate(r));
          expect(events).toEqual([]);
          // Second round-trip proves the session stayed fully alive.
          const acked2 = frameSeen("t6a#0", 2);
          rawSocket!.write(Buffer.concat([Buffer.from([0, 0, 8, 6, 0, 0, 0, 0, 0]), Buffer.alloc(8, 6)]));
          await acked2;
          expect({ frames, events, destroyed: client.destroyed }).toEqual({
            frames: ["t4#0", "t1a#1", "t4a#0", "t6a#0", "t6a#0"],
            events: [],
            destroyed: false,
          });
        } finally {
          fault.clear();
          client.destroy();
          server.close();
        }
      }),
    H2_TIMEOUT_MS,
  );

  test.concurrent.each(["EPROTOTYPE", "EPERM"])(
    "sustained %s (forever) surfaces as session + stream close, not a silent half-alive jam",
    errno =>
      serialized(async () => {
        using h = await connectAndJam(-1, errno);
        // No timers: the bounded retry exhausts within a handful of event-loop
        // turns of writable retries, then the transport is torn down. A
        // regression to the silent jam means these events never fire and the
        // test times out. Manual listeners, not events.once(): that helper
        // rejects when 'error' fires first, while here an unexpected 'error'
        // should show up in the recorded event sequence instead.
        await Promise.all([
          new Promise<void>(resolve => h.client.once("close", () => resolve())),
          new Promise<void>(resolve => h.req.once("close", () => resolve())),
        ]);
        // The session wrote its SETTINGS before 'connect' armed the rule, so that
        // is the only frame on the wire. The stream is cancelled (RST_STREAM
        // code 8) and the session destroyed without an 'error' event: the
        // deferred close of a dead transport takes the same path as a peer
        // disconnect.
        expect({ frames: h.frames, events: h.events, destroyed: h.client.destroyed }).toEqual({
          frames: ["t4#0"],
          events: ["stream-close:8", "session-close"],
          destroyed: true,
        });
      }),
    H2_TIMEOUT_MS,
  );
});

// No injector: the process really runs out of descriptors. macOS drops the
// queued connection when accept() finds none, so nothing stays ready there.
// On musl Bun raises its own hard limit when it may.
describe.skipIf(!isLinux || isMusl).each(["tcp", "unix"])("a %s listener that cannot accept", kind => {
  async function run(body: string) {
    using dir = tempDir("accept-back-off", {});
    const script = /* js */ `
      import { getEventLoopStats } from "bun:internal-for-testing";
      import { closeSync, openSync } from "node:fs";
      let opened = Promise.withResolvers();
      const listener = Bun.listen({
        ...${kind === "unix" ? `{ unix: "s.sock" }` : `{ hostname: "127.0.0.1", port: 0 }`},
        socket: { open: socket => opened.resolve(socket), data() {} },
      });
      const connect = () =>
        Bun.connect({
          ...${kind === "unix" ? `{ unix: "s.sock" }` : `{ hostname: "127.0.0.1", port: listener.port }`},
          socket: { data() {}, end() {} },
          allowHalfOpen: true,
        });
      const turns = () => getEventLoopStats().iteration;
      // A loop that waits shows only in how seldom it turns over some time.
      async function isBusy() {
        const before = turns();
        await Bun.sleep(200);
        return turns() - before > 200;
      }
      const held = [];
      /** Leaves one accepted socket, one queued client and no free descriptor. */
      async function queueAtTheLimit() {
        await connect();
        const first = await opened.promise;
        opened = Promise.withResolvers();
        try {
          for (;;) held.push(openSync("/dev/null", "r"));
        } catch (e) {
          if (e.code !== "EMFILE") throw e;
        }
        closeSync(held.pop());
        await connect();
        return first;
      }
      ${body}
      held.forEach(fd => closeSync(fd));
      process.exit(0);
    `;
    await using proc = Bun.spawn({
      cmd: ["/bin/sh", "-c", `ulimit -n 256 && exec "$@"`, "sh", bunExe(), "--no-install", "-e", script],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout: stdout.trim(), stderr, exitCode };
  }

  test.concurrent("waits, then accepts once a file is closed", async () => {
    expect(
      await run(`
        await queueAtTheLimit();
        console.log(await isBusy());
        closeSync(held.pop());
        await opened.promise;
      `),
    ).toEqual({ stdout: "false", stderr: "", exitCode: 0 });
  });

  test.concurrent("accepts at once when the loop closes a socket", async () => {
    expect(
      await run(`
        const first = await queueAtTheLimit();
        // With the loop kept turning, the deadline is many turns away.
        (function spin() { setImmediate(spin); })();
        for (let i = 0; i < 4; i++) await new Promise(setImmediate);
        const before = turns();
        first.terminate();
        await opened.promise;
        console.log(turns() - before <= 8);
      `),
    ).toEqual({ stdout: "true", stderr: "", exitCode: 0 });
  });

  test.concurrent("waits after it was shut down", async () => {
    expect(
      await run(`
        const { dlopen } = await import("bun:ffi");
        const { shutdown } = dlopen("libc.so.6", { shutdown: { args: ["int", "int"], returns: "int" } }).symbols;
        console.log(shutdown(listener.fd, 2), await isBusy());
      `),
    ).toEqual({ stdout: "0 false", stderr: "", exitCode: 0 });
  });
});
