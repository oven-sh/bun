import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

// Every option is a getter that collects garbage and then returns a new value, so nothing but the server holds a handler.
const program = /* js */ `
  const [how, kind] = process.argv.slice(2);
  const called = [];
  let made = 0;
  const handler = (name, run) => () => {
    const id = name + ++made;
    return (...args) => (called.push(id), run(...args));
  };
  const collecting = values => {
    const options = {};
    for (const [name, make] of Object.entries(values)) {
      Object.defineProperty(options, name, { enumerable: true, get: () => (Bun.gc(true), make()) });
    }
    return kind === "proxy" ? new Proxy({}, { get: (_, name) => options[name], has: (_, name) => name in options }) : options;
  };
  const options = () => {
    made = called.length = 0;
    return collecting({
      port: () => 0,
      hostname: () => "127.0.0.1",
      websocket: () =>
        collecting({
          message: handler("message", (ws, text) => ws.send(text)),
          open: handler("open", ws => ws.send("open")),
          close: handler("close", () => closed.resolve()),
          perMessageDeflate: () => ({ compress: "shared", decompress: "shared" }),
          maxPayloadLength: () => 1024,
          idleTimeout: () => 60,
          backpressureLimit: () => 1024,
          closeOnBackpressureLimit: () => false,
          sendPings: () => true,
          publishToSelf: () => false,
        }),
      maxRequestBodySize: () => 1024,
      error: handler("error", () => new Response("error")),
      fetch: handler("fetch", (request, server) => {
        if (server.upgrade(request)) return;
        throw new Error("not a WebSocket");
      }),
      tls: () => undefined,
    });
  };

  let closed;
  for (let i = 0; i < 5; i++) {
    closed = Promise.withResolvers();
    let server;
    if (how === "reload") {
      server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(), websocket: { message() {} } });
      server.reload(options());
    } else {
      server = Bun.serve(options());
    }
    const client = new WebSocket(server.url.href.replace("http", "ws"));
    const { promise, resolve, reject } = Promise.withResolvers();
    client.onerror = reject;
    client.onmessage = ({ data }) => (data === "open" ? client.send("message") : resolve());
    await promise;
    client.close();
    await closed.promise;
    const text = await (await fetch(server.url)).text();
    console.log(text, called.map(id => id.replace(/[0-9]+/, "")).join());
    await server.stop(true);
  }
`;

test.concurrent.each([
  ["serve", "getters"],
  ["serve", "proxy"],
  ["reload", "getters"],
  ["reload", "proxy"],
])("%s() calls the handlers that %s returned", async (how, kind) => {
  using dir = tempDir("serve-handlers", { "server.mjs": program });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "server.mjs", how, kind],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, exitCode }, stderr).toEqual({
    stdout: "error fetch,open,message,close,fetch,error\n".repeat(5),
    exitCode: 0,
  });
});
