import { getEventListeners, once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import { text } from "node:stream/consumers";
import tls from "node:tls";
import { pathToFileURL } from "node:url";
import { key, leaf, middle, root } from "../../system/peers/network.json";

const log = (...values) => console.log(JSON.stringify(values));
const nothing = () => {};
const turn = () => new Promise(resolve => setImmediate(resolve));
const outcome = (f, key = "code") => Promise.try(f).catch(error => error[key]);
const startEngine = () => new Function("/* bun:jsc */")();
const portOf = async server => (await once(server.listen(0, "127.0.0.1").unref(), "listening"), server.address().port);
/** A server that sends what this returns for the first line of each request. */
async function answering(reply) {
  const server = net.createServer(socket =>
    socket
      .unref()
      .on("error", nothing)
      .on("data", head => socket.write(reply(`${head}`.split("\r")[0]))),
  );
  return `http://127.0.0.1:${await portOf(server)}`;
}
const EMPTY = "Content-Length: 0\r\n\r\n";
function exchange(port, request) {
  const socket = net.connect(port, "127.0.0.1");
  return (socket.write(request), text(socket));
}
async function served(response, head = "GET / HTTP/1.1") {
  using server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => response });
  const reply = await exchange(server.port, `${head}\r\nHost: h\r\nConnection: close\r\n\r\n`);
  log(reply.slice(0, 12), reply.split("\r\n\r\n")[1]);
}

const CASES = {
  async namesInTraces() {
    for (const f of [() => new Request("bad"), () => new TextDecoder("bad"), () => fetch("bad")])
      log((await outcome(f, "stack")).split("\n")[0]);
  },
  listenersOfEngine() {
    const [heard, key] = [[], Symbol()];
    const listen = (0, eval)("/* bun:jsc */ name => process.on(name, list => list.push('engine'))");
    for (const name of ["log", "error", key]) listen(name);
    process.once("log", list => list.push("static"));
    log(
      ["log", "log", "error", key, "other"].map(name => process.emit(name, heard)),
      heard,
    );
    listen("late");
    log(process.emit("late", heard), heard);
    log(process.removeAllListeners("late").emit("late", heard), process.removeAllListeners().emit("log", heard));
    listen("1");
    log(process.emit(1, heard), heard);
  },
  newBigIntStats() {
    const BigIntStats = fs.statSync(".", { bigint: true }).constructor;
    const stats = new BigIntStats(1n, 0o100644n, 0n, 0n, 0n, 0n, 0n, 0n, 5n, 0n, 2000000n, 0n, 0n, 0n);
    console.log(stats.isFile(), stats.size, stats.atimeNs, stats.atimeMs);
  },
  async piecesToURL() {
    fs.writeFileSync("a", "old");
    await fs.promises.writeFile(pathToFileURL("a"), ["n", "ew"]);
    await fs.promises.writeFile(pathToFileURL("b"), []);
    log(fs.readFileSync("a", "utf8"), fs.existsSync("b"));
  },
  async vectors() {
    for (const f of [fs.readvSync, fs.writevSync])
      for (const at of [null, 1]) log(await outcome(() => f(987654, [Buffer.alloc(1)], at), "syscall"));
    log(fs.writevSync(fs.openSync("/dev/null"), []));
  },
  surrogateInPath: () => fs.realpath("\ud800", error => log(error.path)),
  async streamOfDescriptor() {
    const fd = fs.openSync("a", "w+");
    fs.writeSync(fd, "written");
    log(await text(Bun.file(fd).stream()));
  },
  lateListenerOfDependent() {
    const controller = new AbortController();
    const [first, second] = [AbortSignal.any([controller.signal]), AbortSignal.any([controller.signal])];
    controller.signal.onabort = () => (first.onabort = () => (log(1), second.addEventListener("abort", () => log(2))));
    controller.abort();
  },
  abortHandler() {
    const { signal } = new AbortController();
    signal.onabort = () => false;
    log(
      getEventListeners(signal, "abort")[0] === signal.onabort,
      signal.dispatchEvent(new Event("abort", { cancelable: true })),
    );
  },
  handledByNextImmediate() {
    let promise;
    setImmediate(() => (promise = Promise.reject(1)));
    setImmediate(() => promise.catch(log));
  },
  topLevelThrows() {
    process.on("uncaughtException", error => log(error));
    queueMicrotask(() => log("job"));
    throw "thrown";
  },
  async writeBeforeRead() {
    await new TextEncoderStream().writable.getWriter().write("a");
    await new TextDecoderStream().writable.getWriter().write(Buffer.from("a"));
    log("written");
  },
  async transformAfterCancel() {
    const { readable, writable } = new TransformStream(
      { transform: () => log("transform"), cancel: () => new Promise(nothing) },
      {},
      { highWaterMark: 1 },
    );
    (await turn(), readable.cancel());
    log(await outcome(() => writable.getWriter().write("a"), "name"));
  },
  keepaliveStream: async () =>
    log(
      await outcome(
        () => new Request("http://a", { method: "POST", keepalive: true, body: new ReadableStream() }).url,
        "name",
      ),
    ),
  detachedPart() {
    const buffer = new ArrayBuffer(4);
    (buffer.transfer(), log(new Blob(["a", buffer]).size));
  },
  doubleSlash: async () =>
    void (await fetch(`${await answering(line => (log(line), `HTTP/1.1 200 OK\r\n${EMPTY}`))}//v1//a`)),
  statusText: async () => log((await fetch(await answering(() => `HTTP/1.1 200 é\r\n${EMPTY}`))).statusText),
  lengthOfInterim: async () =>
    log(
      (await fetch(await answering(() => `HTTP/1.1 100 C\r\nContent-Length: x\r\n\r\nHTTP/1.1 200 OK\r\n${EMPTY}`)))
        .status,
    ),
  async nonsenseForHead() {
    const url = await answering(() => "HTTP/1.1 200 OK\r\nno field\r\n");
    log(await outcome(() => fetch(url, { signal: AbortSignal.timeout(20e3) })));
  },
  async paddedStatus() {
    for (const end of ["", "a  b ", "\x7f"]) {
      const url = await answering(() => `HTTP/1.1 200${Buffer.alloc(1e6, " ")}${end}\r\n${EMPTY}`);
      const start = process.cpuUsage();
      log(await outcome(async () => (await fetch(url)).statusText), process.cpuUsage(start).user < 5e6);
    }
  },
  async nonsenseForChunk() {
    const url = await answering(() => "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nxyz");
    log(await outcome(async () => (await fetch(url, { signal: AbortSignal.timeout(20e3) })).text()));
  },
  async failureBehindRedirect() {
    const url = await answering(line =>
      line.includes("first") ? `HTTP/1.1 302 M\r\nLocation: /second\r\n${EMPTY}` : "nonsense nonsense\r\n\r\n",
    );
    log((await outcome(() => fetch(`${url}/first`), "path")).slice(url.length));
  },
  async optionOnRequest() {
    const [url, proxy] = await Promise.all(
      [200, 203].map(status => answering(() => `HTTP/1.1 ${status} OK\r\n${EMPTY}`)),
    );
    log((await fetch(Object.assign(new Request(url), { proxy: { url: proxy, respectNoProxy: false } }))).status);
  },
  async arrayForTLS() {
    const url = await answering(() => `HTTP/1.1 200 OK\r\n${EMPTY}`);
    log(await outcome(async () => (await fetch(url, { tls: [{}] })).status, "name"));
  },
  async engineBetweenRequests() {
    const port = await portOf(
      http.createServer(async (request, response) => (await text(request), startEngine(), response.end("a"))),
    );
    const request = more => `POST / HTTP/1.1\r\nHost: h\r\n${more}Content-Length: 1\r\n\r\nx`;
    log((await exchange(port, request("") + request("Connection: close\r\n"))).match(/200 OK|\na/g));
  },
  async errorBeforeWrite() {
    const socket = tls.connect(new URL(await answering(() => "this is no handshake")).port, "127.0.0.1");
    socket.on("error", () => log("error")).write("a", () => log("written"));
  },
  async failedWriteCounts() {
    const server = net.createServer();
    const socket = net.connect(await portOf(server), "127.0.0.1").on("error", nothing);
    const [[peer]] = await Promise.all([once(server, "connection"), once(socket, "connect")]);
    (peer.resetAndDestroy(), socket.on("close", () => log(socket.bytesWritten)).write("abc"));
  },
  async closeOverUnreadInput() {
    const { key, leaf, middle, root } = require("../../system/peers/network.json");
    const server = tls.createServer({ key, cert: leaf + middle });
    const client = tls.connect({ host: "127.0.0.1", port: await portOf(server), ca: root });
    const [peer] = await once(server, "secureConnection");
    await (peer.write("read"), once(client, "data"));
    await turn();
    let count = 0;
    peer.on("error", nothing).on("data", bytes => (count += bytes.length));
    peer.on("close", () => log(count)).write("unread");
    client.write(Buffer.alloc(1e6), () => client.destroy());
  },
  async measuredByExists() {
    const file = (fs.writeFileSync("a", "abc"), Bun.file("a"));
    log(await file.exists(), file.slice(0, 9).size);
  },
  async releasedPipe() {
    Bun.spawnSync(["mkfifo", "a"]);
    const reader = Bun.file(fs.openSync("a", fs.constants.O_RDWR | fs.constants.O_NONBLOCK))
      .stream()
      .getReader();
    reader.read().catch(error => log(error.name));
    (await turn(), await turn(), reader.releaseLock());
  },
  async releasedOutput() {
    const child = Bun.spawn(["cat"], { stdin: "pipe" });
    const reader = child.stdout.getReader();
    (child.stdin.write("a"), child.stdin.flush());
    (log(...(await reader.read()).value), child.unref(), reader.releaseLock());
    globalThis.child = child;
  },
  async droppedWithLastingSignal() {
    const { signal } = (globalThis.lasting = new AbortController());
    let isClosed = false;
    const reply = `HTTP/1.1 200 OK\r\nContent-Length: 99000000\r\n\r\n${"a".repeat(3e6)}`;
    const server = net.createServer(socket =>
      socket
        .unref()
        .on("error", nothing)
        .on("close", () => (isClosed = true))
        .on("data", () => socket.write(reply)),
    );
    const url = `http://127.0.0.1:${await portOf(server)}`;
    for (let n = 0; n < 4; n++) await fetch(url, { signal }).then(nothing);
    const kept = (await fetch(url, { signal })).body.getReader();
    while (!isClosed) (Bun.gc(true), await Bun.sleep(5));
    globalThis.lasting.abort("why");
    await kept.closed.catch(log);
    process.exit();
  },
  async restOfDescriptor() {
    fs.writeFileSync("a", "abcdef");
    const [begun, fresh] = [fs.openSync("a"), Bun.file(fs.openSync("a"))];
    fs.readSync(begun, Buffer.alloc(2));
    log(await new Response(Bun.file(begun).stream()).text());
    for (const round of [1, 2]) for await (const chunk of fresh.stream()) log(round, chunk.length);
  },
  async restOfInput() {
    if (process.argv[3])
      return log(await text((process.argv[3] === "all" ? Bun.stdin : Bun.stdin.slice(0, 3)).stream()));
    const self = Bun.main.startsWith("/$") ? [process.execPath] : process.argv.slice(0, 2);
    fs.writeFileSync("a", "abcdef");
    for (const part of ["all", "slice"]) {
      const stdin = fs.openSync("a");
      fs.readSync(stdin, Buffer.alloc(2));
      Bun.spawnSync([...self, "restOfInput", part], { stdin, stdout: "inherit" });
    }
  },
  async abortOfDroppedReader() {
    // Whether Bun hears of it depends on its collector.
    const keep = reader => (Bun.main.startsWith("/$") ? reader : (globalThis.kept = reader));
    const url = await answering(() => "HTTP/1.1 200 OK\r\nContent-Length: 99000000\r\n\r\n" + "a".repeat(3e6));
    const controller = new AbortController();
    await fetch(url, { signal: controller.signal }).then(({ body }) => void keep(body.getReader()).closed.catch(log));
    for (let n = 0; n < 50; n++) (await turn(), Bun.gc(true));
    controller.abort("why");
  },
  async droppedWhileSlow() {
    const sockets = new Set();
    const server = net.createServer(socket => {
      sockets.add(
        socket
          .unref()
          .on("error", nothing)
          .on("close", () => sockets.delete(socket)),
      );
      socket.on("data", () => socket.write("HTTP/1.1 200 OK\r\nContent-Length: 3\r\n\r\na"));
    });
    const url = "http://127.0.0.1:" + (await portOf(server));
    const kept = await fetch(url);
    for (let n = 0; n < 8; n++) await fetch(url).then(nothing);
    while (sockets.size > 4) (Bun.gc(true), await turn());
    for (const piece of "bc") (sockets.forEach(socket => socket.write(piece)), await turn(), Bun.gc(true));
    log(await kept.text());
  },
  throwingListenerOfExit() {
    process.on("exit", () => (fs.closeSync(2), null.x));
    process.on("exit", () => (log("cleaned"), process.reallyExit(0)));
    process.exit(3);
  },
  codeAfterError() {
    const self = Bun.main.startsWith("/$") ? [process.execPath] : process.argv.slice(0, 2);
    if (!process.argv[3]) return log(Bun.spawnSync([...self, "codeAfterError", "child"]).exitCode);
    process.on("exit", () => (process.exitCode = 0));
    setImmediate(() => null.x);
  },
  async proxyOfChild() {
    const self = Bun.main.startsWith("/$") ? [process.execPath] : process.argv.slice(0, 2);
    const options = { env: { ...process.env, HTTPS_PROXY: "http://old.invalid" }, stdout: "inherit" };
    if (!process.argv[3]) return ["set", "delete"].map(how => Bun.spawnSync([...self, "proxyOfChild", how], options));
    process.argv[3] === "set" ? (process.env.HTTPS_PROXY = "http://new.invalid") : delete process.env.HTTPS_PROXY;
    const command = ["sh", "-c", "echo $HTTPS_PROXY"];
    log(`${Bun.spawnSync(command).stdout}`, await text(Bun.spawn(command).stdout));
  },
  codeAfterDraining() {
    process.on("exit", code => (log(code), (process.exitCode = 0)));
    process.once("beforeExit", () => setImmediate(() => (fs.closeSync(2), null.x)));
  },
  stateOfCodec() {
    const stream = require("node:zlib").createZstdCompress();
    try {
      stream._handle.init(new Uint32Array(), undefined, Buffer.alloc(8), () => {});
    } catch (error) {
      log(error.code);
    }
  },
  async answerBeforeRefusal() {
    using server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => turn().then(() => new Response("a")) });
    log((await exchange(server.port, "GET / HTTP/1.1\r\nHost: h\r\n\r\n\0 / HTTP/1.1\r\n\r\n")).match(/HTTP.1.1 \d+/g));
  },
  async bodyOfTrace() {
    using server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: ({ body }) => (log(!body), new Response()) });
    await exchange(server.port, "TRACE / HTTP/1.0\r\nContent-Length: 1\r\n\r\na");
  },
  strayLineBreak: () => served(new Response("a"), "\nGET / HTTP/1.1"),
  unescapedTarget: () => served(new Response("a"), "GET /?é HTTP/1.1"),
  unknownMethod: () => served(new Response("a"), "NOPE / HTTP/1.1"),
  trailerField: () => served(new Response("a", { headers: { trailer: "t" } })),
  expectation: () => served(new Response("a"), "GET / HTTP/1.1\r\nExpect: x"),
  laterVersion: () => served(new Response("a"), "GET / HTTP/1.2"),
  resetContent: () => served(new Response("a", { status: 205 })),
  async compressedAgain() {
    const first = new Response("abc", { status: 201 });
    const second = new Response(first.body.pipeThrough(new CompressionStream("gzip")), first);
    log(second.status, Bun.gunzipSync(await second.bytes()).length);
  },
  async copiedAfterUse() {
    const request = new Request("http://a.test/", { method: "POST", body: ReadableStream.from([Buffer.from("abc")]) });
    Bun.inspect(request);
    log(await request.text());
    await outcome(() => new Request(request).text());
    log(request.bodyUsed, request.body.locked);
  },
  async clonedOnBothSides() {
    const request = new Request("http://a.test/", { method: "POST", body: ReadableStream.from([Buffer.from("abc")]) });
    log(await new Request(request, { method: "PROPFIND" }).text(), await outcome(() => request.text()));
    const response = await fetch(await answering(() => "HTTP/1.1 200 OK\r\nContent-Length: 1\r\n\r\na"));
    Bun.inspect(response);
    for (const copy of [response.clone(), response.clone()]) log(copy.url === response.url, await copy.text());
    log(await outcome(() => Bun.write("a", response)), response.bodyUsed, await outcome(() => response.clone()));
  },
  async boundaryOfBlob() {
    const form = '--Ab\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--Ab--\r\n';
    const blob = await new Response(form, { headers: { "content-type": "multipart/form-data; boundary=Ab" } }).blob();
    log(new Response(blob).headers.get("content-type"), await outcome(async () => [...(await blob.formData())]));
  },
  async passedOnDecoded() {
    const encoded = (body, coding) => new Response(body, { headers: { "content-encoding": coding } });
    using first = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => encoded(Bun.gzipSync("abc"), "gzip") });
    const blob = await (await fetch(first.url)).blob();
    for (const response of [
      encoded(blob.stream(), "gzip"),
      encoded(blob, "br, gzip"),
      encoded(blob, "identity, X-gzip"),
    ]) {
      using second = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => response });
      log((await fetch(second.url, { decompress: false })).headers.get("content-encoding"));
    }
  },
  async plainListenersAfterUpgrade() {
    for (const event of ["data", "readable"]) {
      const heard = [];
      const server = net.createServer(socket =>
        socket.on(event, (bytes = socket.read()) => {
          if (!bytes || heard.push(bytes.length) > 1) return;
          socket.write("go", () =>
            new tls.TLSSocket(socket, { isServer: true, key, cert: leaf + middle }).on("data", function (bytes) {
              this.end(bytes);
            }),
          );
        }),
      );
      const socket = net.connect(await portOf(server), "127.0.0.1");
      (socket.write("start"), await once(socket, "data"));
      const secure = tls.connect({ socket, ca: root, servername: "b.a.test" });
      (secure.write("secret"), log(await text(secure), heard));
    }
  },
  async servedFile() {
    await Bun.write("a", "abcd");
    const headers = { "etag": '"new"', "last-modified": new Date(1e12).toUTCString() };
    const answer = ({ url }) => new Response(Bun.file("." + new URL(url).pathname), { headers });
    using server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: answer });
    const show = async response => log(response.status, response.headers.get("etag"), await response.text());
    for (const known of ['"old"', 'W/"new"', "", new Date(0).toUTCString(), ...Object.values(headers)])
      await show(await fetch(server.url + "a", { headers: { "range": "bytes=2-", "if-range": known } }));
    for (const path of ["missing", "a/b", ""]) await show(await fetch(server.url + path));
    headers.etag = "bare";
    for (const known of ['"bare"', "bare", new Date(1e12).toISOString()])
      await show(await fetch(server.url + "a", { headers: { "range": "bytes=2-", "if-range": known } }));
    for (const status of [204, 205, 304])
      for (const path of ["a", "missing", "."]) {
        server.reload({ fetch: () => new Response(Bun.file(path), { status }) });
        await show(await fetch(server.url));
      }
  },
};
process.argv[2] ? CASES[process.argv[2]]() : console.log(Object.keys(CASES).join());
