// For system.test.ts. The argument names a scene.
import { once } from "node:events";
import net from "node:net";

function attempt(f) {
  try {
    return f();
  } catch (error) {
    return error.name;
  }
}
const scenes = {
  async deflate() {
    const head = "HTTP/1.1 200 OK\r\nContent-Encoding: deflate\r\nConnection: close\r\n\r\n";
    const server = net.createServer(socket =>
      socket.once("data", request => socket.end(head + String.fromCharCode(/\d+/.exec(request)))),
    );
    await once(server.listen(0, "127.0.0.1").unref(), "listening");
    const get = async byte => (await fetch(`http://127.0.0.1:${server.address().port}/${byte}`)).text();
    return Promise.all([7, 6, 0x78, 3].map(byte => get(byte).catch(error => error.code)));
  },
  async damage() {
    const [seen, whole] = [[], Bun.gzipSync("text")];
    const server = net.createServer().listen(0, "127.0.0.1").unref();
    await once(server, "listening");
    for (const [body, end] of [
      [whole, "junk\r\n"],
      [whole.with(-5, ~whole.at(-5)), "0\r\n\r\n"],
    ]) {
      const response = fetch(`http://127.0.0.1:${server.address().port}/`);
      const [socket] = await once(server, "connection");
      const closed = new Promise(resolve => socket.on("error", resolve).on("close", resolve));
      await once(socket, "data");
      socket.write("HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nTransfer-Encoding: chunked\r\n\r\n");
      const read = (await response).body.getReader().read();
      socket.write(Buffer.concat([`${body.length.toString(16)}\r\n`, body, `\r\n${end}`].map(it => Buffer.from(it))));
      seen.push(await read.catch(error => error.code));
      await closed;
    }
    return seen;
  },
  async join() {
    const [bytes, chunks] = [new Uint8Array(2 ** 20), ["a"]];
    while (chunks.length <= 2 ** 11) chunks.push(bytes);
    const stream = new ReadableStream({ start: it => (chunks.forEach(chunk => it.enqueue(chunk)), it.close()) });
    return [
      await stream.bytes().then(
        it => it.length,
        error => error.name,
      ),
    ];
  },
  async imported() {
    const { default: exported } = await import("abort-controller");
    return [exported.AbortController === AbortController, exported.AbortSignal === AbortSignal];
  },
  async decode() {
    const bytes = new Uint8Array(new SharedArrayBuffer(4096)).fill(97);
    const code = `onmessage = ({ data }) => { for (postMessage(1); ; data.fill(97, 0, 3)) data.set([227, 129, 130]); }`;
    const worker = new Worker(URL.createObjectURL(new Blob([code])));
    (worker.postMessage(bytes), await once(worker, "message"));
    const [decoder, seen] = [new TextDecoder(), new Set("aあ\ufffd")];
    for (let n = 0; n < 2e4; n++) seen.add(decoder.decode(bytes)[0]);
    worker.terminate();
    return [seen.size, attempt(() => decoder.decode(new Uint8Array(2 ** 31)))];
  },
};
console.log((await scenes[process.argv[2]]()).join());
