// Bodies of requests that wait for the program, or that it waits for.
import { checkpoint, describe, head, open, pattern, serve, show, until } from "./common.js";

const [CHUNKED, LAST] = ["Transfer-Encoding: chunked", "Connection: close"];
let waiting;
const fetch = request => new Promise(resolve => (waiting = { request, answer: () => resolve(new Response()) }));
let server = serve({ fetch });
async function upload(...fields) {
  waiting = undefined;
  const client = open(server, head("PUT /", ...fields, LAST));
  await until(() => waiting);
  const send = bytes => new Promise(resolve => client.socket.write(bytes, resolve));
  return { client, send, ...waiting };
}
const pause = () => new Promise(resolve => setTimeout(resolve, 20));
async function joined(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}
const READERS = {
  bytes: request => request.bytes(),
  iterator: request => joined(request.body),
  pipe: request => joined(request.body.pipeThrough(new TransformStream())),
  response: request => new Response(request.body).bytes(),
  clone: request => request.clone().bytes(),
  file: async request => (await Bun.write("upload", new Response(request.body)), Bun.file("upload").bytes()),
};

{
  const heapSize = () => (Bun.gc(true), process.memoryUsage().heapUsed);
  const [bytes, tiny] = [pattern(1e7), Buffer.alloc(3e6, "1\r\na\r\n")];
  const [before, all] = [heapSize(), []];
  for (let n = 0; n < 8; n++) {
    const { request, send, answer } = await upload(n % 2 ? CHUNKED : "Content-Length: 10000005");
    const size = request.arrayBuffer().then(({ byteLength }) => (answer(), byteLength));
    await send(n % 2 ? tiny : bytes);
    all.push(() => (send("0\r\n\r\n"), size));
  }
  await pause();
  show("outside the heap", heapSize() - before < 1e7);
  for (const finish of all) show(await finish());
}
checkpoint();
for (const [name, read] of Object.entries(READERS))
  for (const size of [1, 4096, 4097, 9e5, 9e6])
    for (const early of new Set([0, Math.min(size, 5e5), Math.min(size, 9e5)])) {
      const [{ request, send, answer, client }, bytes] = [await upload(`Content-Length: ${size}`), pattern(size)];
      if (early) await send(bytes.subarray(0, early)).then(() => new Promise(setImmediate));
      const result = read(request);
      send(bytes.subarray(early));
      show(name, size, early, bytes.equals(await result));
      await (answer(), client.closed);
    }
checkpoint();
server.stop();
server = serve({ fetch, maxRequestBodySize: 2 });
// What has failed before the program looks at it is not empty.
for (const [name, read] of Object.entries(READERS))
  for (const isTooLarge of [false, true]) {
    const { request, send, answer, client } = await upload(CHUNKED);
    await send("1\r\na\r\n");
    isTooLarge ? send("3\r\nbcd\r\n") : client.socket.destroy();
    await until(() => request.signal.aborted);
    show(name, await read(request).then(({ length }) => length, describe));
    answer();
  }
server.stop();
