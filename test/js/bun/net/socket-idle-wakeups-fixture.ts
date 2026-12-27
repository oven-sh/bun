// Opens one connection of each kind, leaves them idle, and prints how often the event loop woke up for nothing.
import { getEventLoopStats } from "bun:internal-for-testing";
import { once } from "node:events";
import net from "node:net";

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  idleTimeout: 0,
  routes: {
    "/": () => new Response("ok"),
    "/sse": () => new Response(new ReadableStream({ start: controller => controller.enqueue(": open\n\n") })),
    "/ws": (request, server) => void server.upgrade(request),
  },
  websocket: { idleTimeout: 0, sendPings: false, message() {} },
});
for (const path of ["/", "/sse"]) {
  const client = net.connect(server.port!, "127.0.0.1");
  client.write(`GET ${path} HTTP/1.1\r\nHost: localhost\r\n\r\n`);
  await once(client, "data");
}
await once(new WebSocket(`ws://127.0.0.1:${server.port}/ws`), "open");

// This one has a timeout, which is a long way off.
const listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
(await Bun.connect({ hostname: "127.0.0.1", port: listener.port, socket: { data() {} } })).timeout(600);

const ready = Promise.withResolvers();
const child = Bun.spawn({
  cmd: [process.execPath, "-e", `process.on("message", () => {}).send("ready")`],
  ipc: ready.resolve,
  onExit: () => ready.reject(new Error("the IPC child exited")),
});
await ready.promise;

// Waiting for an event would itself turn the loop. The cached Date header expires once, a second after the response.
await Bun.sleep(1100);
let wakeups = Infinity;
for (let attempt = 0; attempt < 3 && wakeups > 0; attempt++) {
  const before = getEventLoopStats().iteration;
  // Longer than a period of the timeout sweep.
  await Bun.sleep(4200);
  wakeups = getEventLoopStats().iteration - before - 1;
}
console.log(wakeups);
child.kill();
process.exit(0);
