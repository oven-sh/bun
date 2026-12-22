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
/** Without this, filling the heap would take gigabytes. Nothing touches its pages. */
const ballast = [];
function leaveLittleRoom() {
  attempt(() => {
    while (ballast.length < 200) ballast.push(new Uint8Array(2 ** 25));
  });
  ballast.length -= 2;
}
const forever = step =>
  attempt(() => {
    for (;;) step();
  });
async function drain(stream) {
  try {
    for await (const _ of stream);
  } catch (error) {
    return error.name;
  }
}
const scenes = {
  query() {
    const texts = ["ab=cd&", "&", "+"].map(unit => Buffer.alloc(3e7, unit).toString());
    leaveLittleRoom();
    return texts.map(text => attempt(() => new URLSearchParams(text.slice(text[0] === "+" ? 2e7 : 0)).size));
  },
  async lists() {
    leaveLittleRoom();
    const endless = type => new ReadableStream({ type, pull: it => it.enqueue(new Uint8Array(999)) });
    const fill = (list, name) => forever(() => list.append(name, "a"));
    const steps = [
      () => fill(new FormData(), "a"),
      () => fill(new Headers(), "set-cookie"),
      () => drain(new ReadableStream({ start: it => forever(() => it.enqueue(1)) })),
      () => drain(endless().tee()[0]),
      () => drain(endless("bytes").tee()[0]),
      async () => {
        const writer = new WritableStream().getWriter();
        while (writer.desiredSize !== null) writer.write(new Uint8Array(9999)).catch(() => {});
        return writer.closed.catch(error => error.name);
      },
      () =>
        new ReadableStream({ type: "direct", pull: it => it.error(forever(() => it.write(""))) }).text().catch(String),
    ];
    const seen = [];
    for (const step of steps) (seen.push(await step()), await new Promise(setImmediate));
    return [...new Set(seen)];
  },
  whole: () => scenes.deflate("Content-Length: 1\r\n"),
  async deflate(length = "") {
    const head = `HTTP/1.1 200 OK\r\nContent-Encoding: deflate\r\nConnection: close\r\n${length}\r\n`;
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
