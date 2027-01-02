// The engine reads the body of a request that comes in many chunks.
import { once } from "node:events";
import { connect } from "node:net";
import { runInThisContext } from "node:vm";

const readers = runInThisContext(`({
  text: r => r.text(),
  json: r => r.json(),
  bytes: async r => (await r.bytes()).join(),
  buffer: async r => (await r.arrayBuffer()).byteLength,
  blob: async r => (await r.blob()).text(),
  stream: r => r.body.text(),
  response: r => new Response(r.body).text(),
  clone: r => Promise.all([r.clone().text(), r.text()]),
  // These two have to see the first chunk before the rest is sent.
  async early(r, goOn) {
    const whole = r.clone().text().catch(error => error.name);
    await r.body.getReader().read();
    return goOn(), whole;
  },
  async rest(r, goOn) {
    const reader = r.body.getReader(), { value } = await reader.read();
    return reader.releaseLock(), goOn(), Buffer.concat([value, ...(await Array.fromAsync(r.body))]).toString();
  },
})`);
let began, ended;
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  maxRequestBodySize: 1500,
  async fetch(request) {
    const read = readers[request.url.split("/").pop()];
    const result = read(request, began.resolve);
    if (read.length === 1) setImmediate(began.resolve);
    ended.resolve(await result.catch(error => error.name));
    return new Response();
  },
});
const chunks = text => text.replace(/./g, "1\r\n$&\r\n");
const ENDINGS = {
  whole: socket => socket.write(chunks("b".repeat(1000) + '"') + "0\r\n\r\n"),
  cut: socket => socket.end(chunks("b")),
  long: socket => socket.write(chunks("b".repeat(2000))),
};
const only = process.argv[2];
for (const name of only ? [only] : Object.keys(readers))
  for (const ending of only ? ["whole"] : Object.keys(ENDINGS)) {
    [began, ended] = [Promise.withResolvers(), Promise.withResolvers()];
    const socket = connect(server.port, "127.0.0.1").on("error", () => {});
    await once(socket, "connect");
    socket.write(`POST /${name} HTTP/1.1\r\nHost: a\r\nTransfer-Encoding: chunked\r\n\r\n${chunks('"a')}`);
    (await began.promise, ENDINGS[ending](socket));
    const text = String(await ended.promise);
    (console.log(name, ending, text.length, text.slice(0, 20)), socket.destroy());
  }
server.stop(true);
