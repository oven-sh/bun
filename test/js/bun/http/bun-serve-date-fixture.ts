// Fixture for bun-serve-date.test.ts: what keeps the one-second Date header timer running.
//
//   TLS_CERT=... TLS_KEY=... bun bun-serve-date-fixture.ts <raw | http1 | http2 | http3 | node:http | stop>
//
// Every mode holds a connected Bun.listen/Bun.connect pair, which writes no Date header. All but `raw` also have a
// server. In the http modes it gets its first connection after IDLE_MS, when a Date header that nothing has
// refreshed is stale.
//
// Prints one JSON line. `holders` and `armed` are dateHeaderTimer() of bun:internal-for-testing at each step.
import { dateHeaderTimer } from "bun:internal-for-testing";
import http from "node:http";

const mode = process.argv[2];
const IDLE_MS = 2100;
const STEP_DEADLINE_MS = 20_000;
const tls = { cert: process.env.TLS_CERT!, key: process.env.TLS_KEY! };

const summary = {
  holders: {} as Record<string, number>,
  armed: {} as Record<string, boolean>,
  // How many seconds the Date header of the first response is behind the second in which its request began.
  dateLagSeconds: undefined as number | undefined,
};
function sample(step: string) {
  const { holders, armed } = dateHeaderTimer();
  summary.holders[step] = holders;
  summary.armed[step] = armed;
}
function report(extra: Record<string, unknown> = {}): never {
  console.log(JSON.stringify({ ...summary, ...extra }));
  process.exit(extra.error ? 1 : 0);
}
async function until(step: string, done: () => boolean) {
  const deadline = Date.now() + STEP_DEADLINE_MS;
  while (!done()) {
    if (Date.now() > deadline) report({ error: `timed out waiting for ${step}` });
    await new Promise(r => setImmediate(r));
  }
}
const untilNoHolders = (step: string) => until(step, () => dateHeaderTimer().holders === 0);
const seconds = (ms: number) => Math.floor(ms / 1000);

// One HTTP/1.1 request on a new connection, which stays open.
async function get(port: number) {
  const head = Promise.withResolvers<string>();
  let buffered = "";
  const began = Date.now();
  const socket = await Bun.connect({
    hostname: "127.0.0.1",
    port,
    socket: {
      open(s) {
        s.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
      },
      data(_, chunk) {
        buffered += chunk.toString("latin1");
        const end = buffered.indexOf("\r\n\r\n");
        if (end !== -1) head.resolve(buffered.slice(0, end));
      },
      close() {
        head.reject(new Error("closed before the response"));
      },
      error() {},
    },
  });
  const date = /^date: (.*)$/im.exec(await head.promise)?.[1];
  return { socket, dateLagSeconds: seconds(began) - seconds(Date.parse(date ?? "")) };
}
// One request of fetch(), whose connections belong to the loop of another thread. The connection stays open.
async function fetchDateLagSeconds(port: number, protocol: "http2" | "http3") {
  const began = Date.now();
  const response = await fetch(`https://127.0.0.1:${port}/`, {
    protocol,
    tls: { rejectUnauthorized: false },
  } as RequestInit);
  await response.text();
  return seconds(began) - seconds(Date.parse(response.headers.get("date") ?? ""));
}

const accepted = Promise.withResolvers<void>();
const listener = Bun.listen({
  hostname: "127.0.0.1",
  port: 0,
  socket: { open: () => accepted.resolve(), data() {} },
});
const raw = await Bun.connect({ hostname: "127.0.0.1", port: listener.port, socket: { data() {} } });
await accepted.promise;

const serveOptions = {
  port: 0,
  hostname: "127.0.0.1",
  fetch: (req: Request, server: Bun.Server<undefined>) => (server.upgrade(req) ? undefined : new Response("ok")),
  websocket: { message() {} },
};
const server =
  mode === "http1" || mode === "stop"
    ? Bun.serve(serveOptions)
    : mode === "http2"
      ? Bun.serve({ ...serveOptions, tls, http2: true })
      : mode === "http3"
        ? Bun.serve({ ...serveOptions, tls, http3: true })
        : undefined;
const nodeServer =
  mode === "node:http" ? http.createServer((_, res) => res.end("ok")).listen(0, "127.0.0.1") : undefined;
if (nodeServer && !nodeServer.listening) await new Promise(resolve => nodeServer.once("listening", resolve));

try {
  // The timer may be armed by a check that every turn of the loop makes.
  for (let turn = 0; turn < 10; turn++) await new Promise(r => setImmediate(r));
  if (mode.startsWith("http")) await Bun.sleep(IDLE_MS);
  sample("idle");

  if (mode === "http1") {
    const first = await get(server!.port!);
    summary.dateLagSeconds = first.dateLagSeconds;
    sample("oneConnection");
    const second = await get(server!.port!);
    sample("twoConnections");
    first.socket.end();
    second.socket.end();
    await untilNoHolders("the connections to close");
    sample("closed");

    // The server adopts the socket into the group of its WebSockets before the client hears of the upgrade.
    const ws = new WebSocket(`ws://127.0.0.1:${server!.port}`);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });
    sample("upgraded");
    ws.close();
  } else if (mode === "http2" || mode === "http3") {
    summary.dateLagSeconds = await fetchDateLagSeconds(server!.port!, mode);
    sample("oneConnection");
  } else if (mode === "node:http" || mode === "stop") {
    const { socket } = await get(server?.port ?? (nodeServer!.address() as { port: number }).port);
    sample("oneConnection");
    socket.end();
    await untilNoHolders("the connection to close");
    sample("closed");
  }

  if (server) {
    await server.stop(true);
    await untilNoHolders("the server's connections to close");
    sample("stopped");
  }
  if (mode === "stop") {
    // With nothing left to refresh the header for, the timer fires once more, within a second, and stops.
    const deadline = Date.now() + 3000;
    while (dateHeaderTimer().armed && Date.now() < deadline) await new Promise(r => setImmediate(r));
    sample("afterLastFire");
  }
} catch (e) {
  report({ error: String(e) });
} finally {
  nodeServer?.close();
  raw.end();
  listener.stop(true);
}
report();
