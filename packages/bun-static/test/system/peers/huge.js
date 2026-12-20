// Only the engine has room for so many bytes, and no native can read its arrays.
const SIZE = 2 ** 29 + 4096;
const bytes = () => new Uint8Array(SIZE).fill(1, SIZE - 2);
function blob() {
  const quarter = new Uint8Array(SIZE / 4).fill(2, -2);
  return new Blob([quarter, quarter, quarter, quarter], { type: "a/b" });
}
function form() {
  const made = new FormData();
  return (made.append("a", blob()), made);
}
const stream = () => new ReadableStream({ start: controller => (controller.enqueue(bytes()), controller.close()) });
async function sizeOf(chunks) {
  let size = 0;
  for await (const chunk of chunks) size += chunk.length;
  return size;
}
using server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  idleTimeout: 0,
  maxRequestBodySize: 2 * SIZE,
  fetch: async request => new Response(request.body ? `${await sizeOf(request.body)}` : blob()),
});
const upload = async body => (await fetch(new Request(server.url, { method: "POST", body }))).text();
const CASES = {
  bytes: () => upload(bytes()),
  blob: () => upload(blob()),
  form: () => upload(form()),
  stream: () => upload(stream()),
  body: async () => (await new Response(bytes()).bytes()).at(-1),
  joined: async () => (await stream().bytes()).length,
  parsed: async () => (await new Response(form()).formData()).get("a").size,
  packed: () =>
    sizeOf(stream().pipeThrough(new CompressionStream("zstd")).pipeThrough(new DecompressionStream("zstd"))),
  decoded: () => new TextDecoder("utf-16be").decode(bytes()).indexOf("\u0101"),
  written: () => Bun.write("/dev/null", blob()),
  async served() {
    const [head, whole] = [await fetch(server.url, { method: "HEAD" }), await fetch(server.url)];
    return [head.headers.get("content-length"), whole.headers.get("content-type"), await sizeOf(whole.body)];
  },
  async sent() {
    const { promise, resolve } = Promise.withResolvers();
    let [head, size] = [undefined, -1];
    function data(socket, chunk) {
      if (size < 0) {
        const key = /key: (\S+)/i.exec(chunk)[1] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
        const fields = `Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${Bun.SHA1.hash(key, "base64")}`;
        return ((size = 0), void socket.write(`HTTP/1.1 101 OK\r\n${fields}\r\n\r\n`));
      }
      head ??= Buffer.from(chunk.subarray(0, 14));
      if ((size += chunk.length) === SIZE + 14) resolve([head.readUInt32BE(6), chunk.at(-1) ^ head[13]]);
    }
    using listener = Bun.listen({ port: 0, hostname: "127.0.0.1", socket: { data } });
    const client = new WebSocket(`ws://127.0.0.1:${listener.port}`);
    client.onopen = () => client.send(bytes());
    return await promise.finally(() => client.terminate());
  },
};
const name = process.argv[2];
console.log(`${name ? await CASES[name]() : Object.keys(CASES)}`);
