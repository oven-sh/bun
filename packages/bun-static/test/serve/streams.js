// Responses whose bodies are streams.
import { ask, attempt, brief, checkpoint, describe, head, open, pattern, serve, show, until } from "./common.js";

const pause = () => new Promise(resolve => setTimeout(resolve, 2));
const direct = pull => new ReadableStream({ type: "direct", pull });
let pulls = 0;
let controller, reason;
const bodies = {
  empty: () => new ReadableStream({ start: c => c.close() }),
  ready: () => new ReadableStream({ start: c => (c.enqueue("a"), c.enqueue(Buffer.from("é")), c.close()) }),
  slow: () =>
    new ReadableStream({
      async start(c) {
        for (const chunk of ["a", new Uint16Array([0x6362]), new ArrayBuffer(1)]) (await pause(), c.enqueue(chunk));
        (await pause(), c.close());
      },
    }),
  async *generator() {
    (yield "a", await pause(), yield "b", await pause());
  },
  direct: () =>
    direct(
      c => (
        show(
          c.write("é"),
          c.write(new Uint8Array(3)),
          attempt(() => c.write(1)),
        ),
        c.close()
      ),
    ),
  flushed: () => direct(async c => (c.write("a"), await c.flush(), await pause(), c.write("b"), c.end())),
  blob: () => new Blob(["text"], { type: "text/css" }).stream(),
  locked() {
    const response = new Response(new ReadableStream());
    return (response.body.getReader(), response);
  },
  large: () => new ReadableStream({ pull: c => (++pulls > 300 ? c.close() : c.enqueue(pattern(1e5))) }),
  open: () =>
    new ReadableStream({ start: c => void (controller = c), cancel: given => void (reason = describe(given)) }),
};
using server = serve({
  fetch(request) {
    const body = bodies[request.url.split("/")[3]]();
    return body instanceof Response ? body : new Response(body);
  },
  error: error => new Response(describe(error)),
});
for (const name of Object.keys(bodies).slice(0, -2)) await ask(server, `GET /${name}`);
await ask(server, "HEAD /open");
show(reason, brief(await open(server, "GET /slow HTTP/1.0\r\nHost: a\r\n\r\n").closed));

const reader = open(server, head("GET /large", "Connection: close"));
reader.socket.pause();
await until(() => pulls);
await new Promise(resolve => setTimeout(resolve, 100));
show("waits", pulls < 300);
checkpoint();
reader.socket.resume();
show(brief(await reader.closed));

for (const end of [
  client => client.socket.destroy(),
  () => controller.error(new Error("midway")),
  () => server.stop(true),
]) {
  reason = undefined;
  const client = open(server, head("GET /open"));
  await until(() => client.text);
  controller.enqueue("event");
  await until(() => client.text.includes("event"));
  end(client);
  await until(() => !server.pendingRequests);
  show(brief(await client.closed), reason);
}
