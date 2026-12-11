import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, tls } from "harness";

const prelude = `
  import { edenGC, fullGC, heapStats } from "bun:jsc";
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

async function run(body: string) {
  const source = `${prelude}; console.log(JSON.stringify(await (async () => { ${body} })())); process.exit();`;
  await using proc = Bun.spawn({ cmd: [bunExe(), "--useJSThreads", "-e", source], env: bunEnv, stderr: "pipe" });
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

  test("a blocked server is handed few connections, and gives them back when it stops", async () => {
    const { before, after } = await run(`
      const { port } = serve("a", 0), gate = { isOpen: false };
      await serveOnThread("b", port, undefined, server => (Atomics.wait(gate, "isOpen", false), server.stop()));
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

test("requests that have been answered do not count as old memory", async () => {
  const bytesPerRequest = await run(`
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
    const socket = net.connect(server.port, "127.0.0.1");
    async function send(count) {
      while (count--) (socket.write(request), await once(socket, "data"));
    }
    await send(10);
    fullGC();
    const before = heapStats().extraMemorySize;
    await send(400);
    edenGC();
    return (heapStats().extraMemorySize - before) / 400;
  `);
  expect(bytesPerRequest).toBeLessThan(200);
});
