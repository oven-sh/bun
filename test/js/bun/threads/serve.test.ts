import { describe, expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  compileFixture,
  isASAN,
  isDebug,
  isGlibc,
  isLinux,
  isWindows,
  tempDir,
  tls,
  withoutAsanQuarantine,
} from "harness";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { dependsOnLoad } from "../../../../scripts/ci-retries";

const prelude = `
  import { edenGC, fullGC, heapStats, totalCompileTime } from "bun:jsc";
  import { once } from "node:events";
  import { readSync } from "node:fs";
  import net from "node:net";
  import { connect as connectTLS } from "node:tls";

  const request = "GET / HTTP/1.1\\r\\nHost: a\\r\\n\\r\\n";
  const serve = (name, port, tls) =>
    Bun.serve({
      hostname: "127.0.0.1", port, tls, reusePort: true,
      fetch: (request, server) => new Response(null, { headers: { by: name + "@" + server.requestIP(request).address } }),
    });

  // Gives the port.
  async function serveOnThread(name, port, tls, then) {
    const state = { port: 0 };
    new Thread(() => {
      const server = serve(name, port, tls);
      state.port = server.port;
      Atomics.notify(state, "port");
      then?.(server);
    });
    await Atomics.waitAsync(state, "port", 0).value;
    return state.port;
  }

  function ask(port, tls) {
    const socket = (tls ? connectTLS : net.connect)({ port, host: "127.0.0.1", rejectUnauthorized: false });
    const sent = new Promise(resolve => socket.write(request, resolve));
    const answer = new Promise(resolve => {
      let text = "";
      socket.on("data", data => (text += data).endsWith("\\r\\n\\r\\n") && resolve(/^by: (.*)/im.exec(text)[1]));
      socket.on("error", () => {}).on("close", () => resolve(null));
    });
    return { sent, answer };
  }
`;

async function run(body: string, env = bunEnv, flags: string[] = []) {
  const source = `${prelude}; console.log(JSON.stringify(await (async () => { ${body} })())); process.exit();`;
  await using proc = Bun.spawn({ cmd: [bunExe(), "--useJSThreads", ...flags, "-e", source], env, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  return JSON.parse(stdout);
}

describe.concurrent.skipIf(!isLinux)("threads that serve one port", () => {
  test.each([
    ["HTTP", undefined],
    ["HTTPS", tls],
  ])("take turns at %s connections, and no server of another port does", async (_, tls) => {
    const rounds = await run(`
      const tls = ${JSON.stringify(tls)};
      const { port } = serve("a", 0, tls);
      for (const name of "bcd") await serveOnThread(name, port, tls);
      await serveOnThread("other", 0, tls);
      const rounds = [[], [], [], []];
      for (const round of rounds) while (round.length < 4) round.push(await ask(port, tls).answer);
      return rounds.map(round => round.sort());
    `);
    expect(rounds).toEqual(Array(4).fill([..."abcd"].map(name => name + "@127.0.0.1")));
  });

  test("a blocked server is handed few connections, and gives them back when it stops abruptly", async () => {
    const { before, after } = await run(`
      const { port } = serve("a", 0), gate = { isOpen: false };
      await serveOnThread("b", port, undefined, server => (Atomics.wait(gate, "isOpen", false), server.stop(true)));
      // The kernel resets those that it has queued for the blocked thread.
      const asked = Array.from({ length: 120 }, () => ask(port));
      let answered = 0;
      const answers = asked.map(async ({ answer }) => (await answer) && answered++);
      await Promise.all(asked.map(({ sent }) => sent));
      for (let turn = 0; turn < 100 || answered < 4; turn++) await new Promise(setImmediate);
      const before = answered;
      gate.isOpen = true;
      Atomics.notify(gate, "isOpen");
      await Promise.all(answers);
      return { before, after: answered };
    `);
    expect(after - before).toBeWithin(1, 17);
  });

  describe.each([
    ["HTTP", undefined],
    ["HTTPS", tls],
  ])("the last %s server to stop", (_, tls) => {
    test.each([
      ["answers the connections that it was handed", false],
      ["closes them if it stops abruptly", true],
    ])("%s", async (_, isAbrupt) => {
      const result = await run(`
        const tls = ${JSON.stringify(tls)}, first = serve("a", 0, tls), { port } = first;
        const state = { isListening: false, isBlocked: false, mayStop: false, hasStopped: false };
        const raise = flag => ((state[flag] = true), Atomics.notify(state, flag));
        const raised = flag => Atomics.waitAsync(state, flag, false).value;
        let handled = 0, handledInStop;
        new Thread(() => {
          Bun.serve({
            hostname: "127.0.0.1", port, tls, reusePort: true,
            fetch(request, server) {
              if (handled++) return new Response(null, { headers: { by: "b" } });
              raise("isBlocked");
              Atomics.wait(state, "mayStop", false);
              server.stop(${isAbrupt}).then(() => raise("hasStopped"));
              handledInStop = handled - 1;
              return new Response(null, { headers: { by: "blocked" } });
            },
          });
          raise("isListening");
        });
        await raised("isListening");
        while (!state.isBlocked) await Promise.race([ask(port, tls).answer, raised("isBlocked")]);

        const answers = Array.from({ length: 48 }, () => ask(port, tls).answer);
        // By its third it has handed one over.
        let answered = 0;
        await new Promise(resolve => answers.forEach(async answer => (await answer) && ++answered === 3 && resolve()));
        await first.stop();
        raise("mayStop");
        await raised("hasStopped");
        return { answersLate: (await Promise.all(answers)).includes("b"), handledInStop };
      `);
      expect(result).toEqual({ answersLate: !isAbrupt, handledInStop: 0 });
    });
  });

  test("answer every connection of a burst, also those that wait for a blocked thread", async () => {
    const answers = await run(`
      const { port } = serve("a", 0), gate = { isOpen: false };
      await serveOnThread("b", port, undefined, () => Atomics.wait(gate, "isOpen", false));
      const asked = Array.from({ length: 200 }, () => ask(port));
      await Promise.any(asked.map(({ answer }) => answer));
      gate.isOpen = true;
      Atomics.notify(gate, "isOpen");
      return [...new Set(await Promise.all(asked.map(({ answer }) => answer)))].sort();
    `);
    expect(answers).toEqual(["a@127.0.0.1", "b@127.0.0.1"]);
  });
});

test("WebSockets stay on the server's event loop when another Thread of its VM tries to add them", async () => {
  const messages = await run(
    `
    const state = { port: 0 };
    new Thread(() => {
      const fetch = (request, server) => void server.upgrade(request);
      const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch });
      const websocket = {
        open: socket => socket.subscribe("topic"),
        message: (socket, message) => message === "sent" ? socket.send(message) : server.publish("topic", message),
      };
      try {
        new Thread(() => server.reload({ fetch, websocket })).join();
      } catch (error) {
        state.refusal = error.name;
        server.reload({ fetch, websocket });
      }
      state.port = server.port;
      Atomics.notify(state, "port");
    });
    await Atomics.waitAsync(state, "port", 0).value;
    const socket = new WebSocket("ws://127.0.0.1:" + state.port);
    await once(socket, "open");
    const echo = async message => (socket.send(message), (await once(socket, "message"))[0].data);
    return [state.refusal, await echo("sent"), await echo("published")];
    `,
    { ...bunEnv, BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" },
  );
  expect(messages).toEqual(["ConcurrentAccessError", "sent", "published"]);
});

test("with --hot a Thread does not reload the server of another Thread of its VM", async () => {
  const answers = await run(
    `
    const ports = { a: 0, b: 0 };
    for (const name in ports) {
      new Thread(() => {
        ports[name] = Bun.serve({ id: "same", hostname: "127.0.0.1", port: 0, routes: { "/": () => new Response(name) } }).port;
        Atomics.notify(ports, name);
      });
      await Atomics.waitAsync(ports, name, 0).value;
    }
    return Promise.all(Object.values(ports).map(async port => (await fetch("http://127.0.0.1:" + port)).text()));
    `,
    { ...bunEnv, BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" },
    ["--hot"],
  );
  expect(answers).toEqual(["a", "b"]);
});

test("requests that have been answered do not count as old memory", async () => {
  const body = `
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
    const socket = net.connect(server.port, "127.0.0.1");
    async function send(count) {
      while (count--) (socket.write(request), await once(socket, "data"));
    }
    await send(10);
    // Optimized code counts as extra memory too, so the rounds in which something is compiled only warm up.
    for (;;) {
      const compileTime = totalCompileTime();
      fullGC();
      const before = heapStats().extraMemorySize;
      await send(400);
      edenGC();
      if (totalCompileTime() === compileTime) return (heapStats().extraMemorySize - before) / 400;
    }
  `;
  const bytesPerRequest = await run(body, { ...bunEnv, BUN_JSC_reportTotalCompileTimes: "1" });
  expect(bytesPerRequest).toBeLessThan(200);
});

test.concurrent.each([
  ["read as bytes", "(await request.bytes()).length"],
  ["read as text", "(await request.text()).length"],
  ["read as a blob", "(await request.blob()).size"],
  ["streamed", "(await Array.fromAsync(request.body)).reduce((sum, chunk) => sum + chunk.length, 0)"],
  ["left unread in a clone", "(request.clone(), (await request.bytes()).length)"],
])("memory stays bounded while threads get a gigabyte of bodies that are %s", async (_, size) => {
  const body = `
    const body = Buffer.alloc(2 << 20, "a"), total = { bytes: 0 }, before = process.memoryUsage.rss();
    const peaks = [0, 1].map(() => new Thread(async () => {
      using server = Bun.serve({
        hostname: "127.0.0.1", port: 0,
        fetch: async request => (Atomics.add(total, "bytes", ${size}), new Response()),
      });
      const socket = net.connect(server.port, "127.0.0.1").setNoDelay();
      let peak = 0;
      for (let i = 0; i < 256; i++) {
        socket.write("PUT / HTTP/1.1\\r\\nHost: a\\r\\nContent-Length: " + body.length + "\\r\\n\\r\\n");
        socket.write(body);
        await once(socket, "data");
        peak = Math.max(peak, process.memoryUsage.rss());
      }
      socket.destroy();
      return peak;
    }).asyncJoin());
    return { grown: (Math.max(...await Promise.all(peaks)) - before) / 2 ** 20, received: total.bytes };
  `;
  const { received, grown } = await run(body, withoutAsanQuarantine(bunEnv));
  expect(received).toBe(2 ** 30);
  // Nothing is collected while one of the threads has no core. The other then allocates that much in a third of a second.
  expect(grown, dependsOnLoad).toBeLessThan(isASAN || isDebug ? 512 : 256);
});

test.concurrent("a server does not send the Date that an ended thread left in its event loop", async () => {
  const stale = await run(`
    const dates = () => Promise.all(Array.from({ length: 32 }, () => new Thread(async () => {
      const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
      const response = await fetch(server.url, { keepalive: false });
      await response.text();
      await server.stop(true);
      return Date.parse(response.headers.get("date"));
    }).asyncJoin()));
    const nextSecond = Math.max(...await dates()) + 1000;
    // The header's clock is coarser.
    while (Date.now() < nextSecond + 100) await Bun.sleep(10);
    return (await dates()).filter(date => !(date >= nextSecond)).length;
  `);
  expect(stale).toBe(0);
});

// The Threads of one VM wait outside of the poll, and for their turn.
test.concurrent.each([
  ["one that sleeps", 1, "Atomics.wait(state, 'isDone', 0)"],
  ["many that compute", 20, "while (!Atomics.load(state, 'isDone'));"],
])(
  "an idle connection times out on a thread whose VM has %s",
  async (_, count, work) => {
    const elapsed = await run(
      `
    const state = { isSet: 0, isDone: 0 };
    const elapsed = new Thread(async () => {
      const fired = Promise.withResolvers();
      const listener = Bun.listen({
        hostname: "127.0.0.1", port: 0,
        socket: { open: socket => void socket.timeout(5), timeout: fired.resolve, close: fired.reject, error: fired.reject, data() {} },
      });
      const client = await Bun.connect({ hostname: "127.0.0.1", port: listener.port, socket: { data() {} } });
      const setAt = performance.now();
      Atomics.store(state, "isSet", 1);
      await fired.promise;
      client.terminate();
      listener.stop(true);
      return performance.now() - setAt;
    }).asyncJoin();
    while (!Atomics.load(state, "isSet")) await Bun.sleep(1);
    for (let i = 0; i < ${count}; i++) new Thread(() => { ${work} });
    const result = await elapsed;
    Atomics.store(state, "isDone", 1);
    Atomics.notify(state, "isDone");
    return result;
  `,
      {
        ...bunEnv,
        BUN_JSC_jsThreadCarriers: "1",
        BUN_JSC_jsThreadSpareCarriers: "0",
        // Microseconds. Each wakeup comes more than a second late beside those that compute.
        BUN_JSC_jsThreadTimeSlice: "100000",
      },
    );
    // It can start to count a little before setAt.
    expect(elapsed).toBeGreaterThan(4900);
  },
  40_000,
);

// On Windows a WebSocket keeps its thread alive until it is closed.
describe.concurrent.skipIf(isWindows)("a connection that is closing when the thread of its server ends", () => {
  // Gives a client that has read nothing by the time the thread has been joined.
  const leave = `
    const payload = size => Buffer.alloc(size, "~" + [...Array(1000).keys()]);

    async function leave({ size, isWebSocket, tls, unref }) {
      const port = Promise.withResolvers();
      const thread = new Thread(async () => {
        const [data, sent] = [payload(size), Promise.withResolvers()];
        const server = Bun.serve({
          hostname: "127.0.0.1", port: 0, tls,
          fetch: (request, server) => isWebSocket ? void server.upgrade(request) : (sent.resolve(), new Response(data)),
          websocket: { open: ws => (ws.send(data), ws.close(1000, "bye")), message() {}, close: () => sent.resolve() },
        });
        port.resolve(server.port);
        await sent.promise;
        await (unref ? server.unref() : server.stop());
      });
      const socket = (tls ? connectTLS : net.connect)({ port: await port.promise, host: "127.0.0.1", rejectUnauthorized: false });
      const headers = isWebSocket
        ? ["Connection: Upgrade", "Upgrade: websocket", "Sec-WebSocket-Version: 13", "Sec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA=="]
        : ["Connection: close"];
      await new Promise(resolve => socket.write(["GET / HTTP/1.1", "Host: a", ...headers, "", ""].join("\\r\\n"), resolve));
      thread.join();
      return socket;
    }

    // How many of these connections still have a descriptor at the server's end. Only on Linux.
    async function countOpen(sockets) {
      const address = port => "0100007F:" + port.toString(16).toUpperCase().padStart(4, "0");
      const table = await Bun.file("/proc/net/tcp").text();
      return sockets.filter(({ remotePort, localPort }) => {
        const at = table.indexOf(address(remotePort) + " " + address(localPort));
        return at >= 0 && table.substr(at, 150).split(/ +/)[8] !== "0";
      }).length;
    }

    async function allClose(sockets) {
      const ports = sockets.map(({ remotePort, localPort }) => ({ remotePort, localPort }));
      for (const end = Date.now() + 70_000; Date.now() < end; await Bun.sleep(250)) if (!(await countOpen(ports))) return true;
      return false;
    }

    async function read(socket) {
      const all = Buffer.concat(await Array.fromAsync(socket));
      const body = all.subarray(all.indexOf("~"), all.at(-7) === 0x88 ? -7 : undefined);
      if (!body.equals(payload(body.length))) throw new Error("The bytes differ");
      return { size: body.length, rest: all.toString("hex", all.indexOf("~") + body.length) };
    }
  `;
  const closeFrame = "880503e8627965";

  describe.each([
    ["TCP", undefined],
    ["TLS", tls],
  ])("over %s", (_, tls) => {
    test.each([{}, { unref: true }])("sends what a WebSocket has buffered %j", async how => {
      const options = JSON.stringify({ size: 8e6, isWebSocket: true, tls, ...how });
      expect(await run(`${leave}; return read(await leave(${options}));`)).toEqual({ size: 8e6, rest: closeFrame });
    });

    // The response has to fit the send buffer, or stop() waits for the client.
    test.each(isLinux ? [true, false] : [true])("is not reset by late input (WebSocket: %p)", async isWebSocket => {
      const result = await run(`${leave}
        const socket = await leave(${JSON.stringify({ size: 5e5, isWebSocket, tls })});
        socket.write(${isWebSocket} ? Buffer.of(0x89, 0x80, 0, 0, 0, 0) : "\\r\\n");
        return read(socket);
      `);
      expect(result).toEqual({ size: 5e5, rest: isWebSocket ? closeFrame : "" });
    });
  });

  const canPreload = isGlibc && Bun.which("cc");
  test.skipIf(!canPreload)("does not wait for an idle one to time out if the wake-up is lost", async () => {
    using dir = tempDir("lost-wake-up", {});
    const marker = join(String(dir), "lost");
    const result = await run(
      `${leave}
      const options = { size: 8e6, isWebSocket: true };
      globalThis.idle = await leave(options);
      // The idle connection can cause a last wake-up while the first of these is added.
      const readTwo = async () => [await read(await leave(options)), await read(await leave(options))];
      // The same bytes arrive once the idle one times out, so this has to stay below GRACE_MS of closing_sockets.rs.
      return Promise.race([readTwo(), Bun.sleep(12_000).then(() => "still waiting")]);
    `,
      { ...bunEnv, MARKER: marker, LD_PRELOAD: compileFixture(join(import.meta.dir, "lost-wake-up-libc.c")) },
    );
    expect(result).toEqual(Array(2).fill({ size: 8e6, rest: closeFrame }));
    expect(existsSync(marker)).toBe(true);
  });

  test.skipIf(!isLinux)("is not reset by a late HTTP/2 frame", async () => {
    const result = await run(`
      const port = Promise.withResolvers();
      const thread = new Thread(async () => {
        const asked = Promise.withResolvers();
        const server = Bun.serve({ hostname: "127.0.0.1", port: 0, http2: true, fetch: () => (asked.resolve(), new Response(Buffer.alloc(5e5, "~"))) });
        port.resolve(server.port);
        await asked.promise;
        const timer = setInterval(() => server.closeIdleConnections(), 1);
        await server.stop();
        clearInterval(timer);
      });
      const frame = (type, flags, stream, ...payload) => Buffer.of(0, 0, payload.length, type, flags, 0, 0, 0, stream, ...payload);
      const [settings, windowUpdate, get] = [frame(4, 0, 0, 0, 4, 1, 0, 0, 0), frame(8, 0, 0, 1, 0, 0, 0), frame(1, 5, 1, 0x82, 0x86, 0x84, 0x41, 1, 97)];
      const socket = net.connect(await port.promise, "127.0.0.1");
      socket.write(Buffer.concat([Buffer.from("PRI * HTTP/2.0\\r\\n\\r\\nSM\\r\\n\\r\\n"), settings, windowUpdate, get]));
      await thread.asyncJoin();
      socket.write(windowUpdate);
      let [rest, size, hasEnded] = [Buffer.concat(await Array.fromAsync(socket)), 0, false];
      for (let end; rest.length; rest = rest.subarray(end)) {
        end = 9 + rest.readUIntBE(0, 3);
        if (rest[3] === 0) (size += rest.subarray(9, end).length), (hasEnded = rest[4] === 1);
      }
      return { size, hasEnded };
    `);
    expect(result).toEqual({ size: 5e5, hasEnded: true });
  });

  test("takes an upload that the peer finishes before it reads", async () => {
    const result = await run(`${leave}
      const socket = await leave({ size: 8e6, isWebSocket: true });
      await new Promise(resolve => socket.write(Buffer.alloc(64e6), resolve));
      return read(socket);
    `);
    expect(result).toEqual({ size: 8e6, rest: closeFrame });
  });

  test("takes an upload that goes on after the peer has read everything", async () => {
    const result = await run(`${leave}
      const [socket, chunks] = [await leave({ size: 12e6, isWebSocket: true }), []];
      await once(socket.on("data", chunk => chunks.push(chunk)).end(Buffer.alloc(64e6)), "close");
      return read(chunks);
    `);
    expect(result).toEqual({ size: 12e6, rest: closeFrame });
  });

  test("goes on sending to a peer that has ended its side", async () => {
    const result = await run(`${leave}; return read((await leave({ size: 12e6, isWebSocket: true })).end());`);
    expect(result).toEqual({ size: 12e6, rest: closeFrame });
  });

  test.each([3e6, 8e6])(
    "does not time out while the peer reads %d bytes slowly",
    async size => {
      const result = await run(`${leave}
      const socket = await leave({ size: ${size}, isWebSocket: true });
      // 30 KB a second, for longer than a peer that never reads is kept. The socket itself would read far ahead.
      const chunks = [socket.read() ?? Buffer.alloc(0)];
      for (let start = performance.now(), total = 0; total < 750_000; ) {
        Bun.sleepSync(100);
        const chunk = Buffer.alloc(Math.ceil((performance.now() - start) * 30) - total);
        total += chunk.length;
        try {
          chunks.push(chunk.subarray(0, readSync(socket._handle.fd, chunk)));
        } catch (error) {
          if (error.code !== "EAGAIN") throw error;
        }
      }
      socket.write(Buffer.of(0x89, 0x80, 0, 0, 0, 0));
      return read(chunks.concat(await Array.fromAsync(socket)));
    `);
      expect(result).toEqual({ size, rest: closeFrame });
    },
    60_000,
  );

  test("does not hide a deadlock", async () => {
    const result = await run(`${leave}
      const socket = await leave({ size: 8e6, isWebSocket: true });
      const slept = Bun.sleep(1);
      try {
        new Thread(async () => await slept).join();
      } catch (error) {
        return [error.message, await read(socket)];
      }
    `);
    expect(result).toEqual([expect.stringMatching(/deadlock/i), { size: 8e6, rest: closeFrame }]);
  });

  test.skipIf(!isLinux)(
    "is one of a limited number, until it has closed",
    async () => {
      const source = `${prelude}; ${leave}
      const sockets = [];
      for (let i = 0; i < 36; i++) sockets.push(await leave({ size: 1, isWebSocket: true }));
      const open = await countOpen(sockets);
      await Promise.all([allClose(sockets), ...sockets.map(read)]);
      console.log(open, (await read(await leave({ size: 8e6, isWebSocket: true }))).size);
    `;
      const cmd = ["sh", "-c", 'ulimit -n 128 && exec "$@"', "sh", bunExe(), "--useJSThreads", "-e", source];
      await using proc = Bun.spawn({ cmd, env: { ...bunEnv, BUN_JSC_jsThreadCarriers: "1" }, stderr: "pipe" });
      expect(await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited])).toEqual(["32 8000000\n", "", 0]);
    },
    90_000,
  );

  test.skipIf(!isLinux)(
    "times out if the peer never reads, reads too slowly or floods it",
    async () => {
      const result = await run(`${leave}
      const sockets = [];
      for (let i = 0; i < 3; i++) sockets.push((await leave({ size: 8e6, isWebSocket: true })).on("error", () => {}));
      const [, slow, flooding] = sockets;
      let [bytesRead, megabytes, seconds] = [0, 0, 0];
      setInterval(() => { try { bytesRead += readSync(slow._handle.fd, Buffer.alloc(500)); } catch {} }, 100);
      const [block, start] = [Buffer.alloc(1e6), performance.now()];
      (function flood(error) { error || (megabytes++, (seconds = (performance.now() - start) / 1000), flooding.write(block, flood)); })();
      // Bun reads at most 66 MB a second.
      const isPaced = () => megabytes > 20 && megabytes / seconds < 100;
      const other = await read(await leave({ size: 8e6, isWebSocket: true }));
      return [other.size, await countOpen(sockets), await allClose(sockets), bytesRead > 0, isPaced()];
    `);
      expect(result).toEqual([8e6, 3, true, true, true]);
    },
    90_000,
  );

  test.skipIf(!isLinux)("is not reset while a handshake callback of that thread is blocked", async () => {
    const result = await run(
      `${leave}
      const [hostname, tls, port] = ["127.0.0.1", ${JSON.stringify(tls)}, Promise.withResolvers()];
      const other = serve("other", 0, tls).port;
      const thread = new Thread(async () => {
        const [asked, answer, held] = [Promise.withResolvers(), Promise.withResolvers(), {}];
        await (async () => {
          held.server = Bun.serve({ hostname, port: 0, tls, fetch: () => (asked.resolve(), new Response(payload(5e5))) });
          port.resolve(held.server.port);
          await asked.promise;
          await held.server.stop();
        })();
        await Bun.connect({ hostname, port: other, tls: { rejectUnauthorized: false }, socket: {
          open() {},
          handshake(socket) {
            held.server = null;
            new Thread(async () => { for (let i = 0; i < 5; i++) Bun.gc(true), await new Promise(setImmediate); }).join();
            socket.write(request);
          },
          data: (socket, data) => (answer.resolve(data.toString("latin1", 0, 12)), socket.end()),
          close: () => answer.resolve(null),
        } });
        return answer.promise;
      });
      const socket = connectTLS({ host: hostname, port: await port.promise, rejectUnauthorized: false });
      socket.write("GET / HTTP/1.1\\r\\nHost: a\\r\\nConnection: close\\r\\n\\r\\n");
      return [await thread.asyncJoin(), (await read(socket)).size];
    `,
      { ...bunEnv, BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" },
    );
    expect(result).toEqual(["HTTP/1.1 200", 5e5]);
  });
});
