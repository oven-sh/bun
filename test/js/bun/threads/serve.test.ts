import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, tls, withoutAsanQuarantine } from "harness";
import { dependsOnLoad } from "../../../../scripts/ci-retries";

const prelude = `
  import { edenGC, fullGC, heapStats, totalCompileTime } from "bun:jsc";
  import { once } from "node:events";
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
