// Here a message comes too late to handle what was rejected as it was sent.
const { log } = console;
process.on("unhandledRejection", reason => log("unhandled", reason));
process.on("rejectionHandled", () => {});
function rejectAndPost(where, next) {
  const { port1, port2 } = new MessageChannel();
  const promise = Promise.reject(where);
  port1.onmessage = () => (log("message", where), promise.catch(() => {}), port1.close(), next && setImmediate(next));
  port2.postMessage(0);
}
async function afterFetch() {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("a") });
  await fetch(server.url);
  rejectAndPost("after a fetch", () => server.stop(true));
}
await new Promise(resolve => setImmediate(resolve));
rejectAndPost("as the entry ends", afterFetch);
