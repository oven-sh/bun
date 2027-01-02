// Bytes go from any source through any stages to any sink, and one of them may fail.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import { Duplex, PassThrough, Readable, Writable } from "node:stream";
import * as consumers from "node:stream/consumers";
import { finished, pipeline } from "node:stream/promises";
import zlib from "node:zlib";
import { bytes, chance, int, log, main, nothing, pick, pieces, sleep, steps, turn } from "./kit.js";

const listening = server => new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
const echo = await listening(
  net.createServer({ allowHalfOpen: true }, socket => socket.on("error", nothing).pipe(socket)),
);
const site = `http://127.0.0.1:${await listening(
  http.createServer((request, response) =>
    consumers.buffer(request).then(body => {
      if (request.url === "/gzip") response.setHeader("content-encoding", "gzip").end(zlib.gzipSync(body));
      else (response.write(body.subarray(0, 9)), setImmediate(() => response.end(body.subarray(9))));
    }, nothing),
  ),
)}`;
const served = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: async request => new Response(await request.bytes().catch(nothing)),
});

let files = 0;
const fresh = () => (fs.rmSync(`f${++files % 16}`, { force: true }), `f${files % 16}`);
const saved = (b, path = fresh()) => (fs.writeFileSync(path, b), path);
/** Choices are made before anything waits. */
let how;
const web = s => (s.getReader ? s : how % 2 ? Readable.toWeb(s) : ReadableStream.from(s));
const node = s =>
  (s.getReader ? (how % 3 ? Readable.fromWeb(s) : Readable.from(s, { objectMode: false })) : s).on("error", nothing);
const through = (s, ...rest) => (pipeline(node(s), ...rest).catch(nothing), rest.at(-1));
async function* slowly(list, fails) {
  for (const x of list) if (x.length) yield (how % 5 || (await turn()), new Uint8Array(x));
  if (fails) throw new Error("source");
}
const SOURCES = {
  web: (b, list) => ReadableStream.from(slowly(list)),
  node: (b, list) => Readable.from(slowly(list), { objectMode: false }),
  webFails: (b, list) => ReadableStream.from(slowly(list, true)),
  nodeFails: (b, list) => Readable.from(slowly(list, true), { objectMode: false }),
  blob: (b, list) => new Blob(list).stream(),
  response: b => new Response(b).body,
  generator: (b, list) => new Response(slowly(list)).body,
  file: b => Bun.file(saved(b)).stream(),
  // Bun.write forgets where the stream of a slice starts.
  slice: b => Bun.file(saved(b)).slice(1, 70000).stream().pipeThrough(new TransformStream()),
  fileResponse: b => new Response(Bun.file(saved(b))).body,
  fileUpload: async b => (await fetch(site, { method: "PUT", body: Bun.file(saved(b)) })).body,
  readStream: b => fs.createReadStream(saved(b), { highWaterMark: 1000 + how }),
  handle: async b => (await fs.promises.open(saved(b))).createReadStream(),
  child: b => spawn("cat", [saved(b)]).stdout.pipe(new PassThrough()),
  subprocess: b =>
    Bun.spawn(["cat"], { stdin: [b, new Blob([b]), Bun.file(saved(b)), new Response(b)][how % 4] }).stdout,
  dataURL: async b => (await fetch(`data:;base64,${b.toString("base64")}`)).body,
  fileURL: async b => (await fetch(Bun.pathToFileURL(saved(b)))).body,
};
const STAGES = {
  web,
  node,
  identity: s => web(s).pipeThrough(new TransformStream()),
  duplex: s => web(s).pipeThrough(Duplex.toWeb(new PassThrough())),
  fromWeb: s => through(s, Duplex.fromWeb(new TransformStream())),
  text: s => web(s).pipeThrough(new TextDecoderStream()).pipeThrough(new TextEncoderStream()),
  gzip: s => through(s, zlib.createGzip(), zlib.createGunzip()),
  decompress: s => web(through(s, zlib.createDeflate())).pipeThrough(new DecompressionStream("deflate")),
  tee: (s, [a, b] = web(s).tee()) => ((how % 2 ? b.cancel() : consumers.buffer(b)).catch(nothing), a),
  clone: s => new Response(web(s)).clone().body,
  body: s => new Response(s).body,
  request: s => new Request(new Request(site, { method: "POST", body: web(s), duplex: "half" })).body,
  fetch: async s =>
    (await fetch([site, site + "/gzip", served.url][how % 3], { method: "POST", body: s, duplex: "half" })).body,
  http: s =>
    new Promise((resolve, reject) =>
      pipeline(
        node(s),
        http.request(how % 2 ? site : served.url, { method: "POST" }, resolve).on("error", reject),
      ).catch(reject),
    ),
  socket: s => through(s, net.connect(echo, "127.0.0.1")),
  child: (s, child = spawn("cat")) =>
    through(s, Duplex.from({ writable: child.stdin, readable: child.stdout }), new PassThrough()),
  async form(s) {
    const [form, blob] = [new FormData(), await consumers.blob(s)];
    form.append("a", how % 2 ? blob : new File([blob], "n"), "name");
    const request = new Request(site, { method: "POST", body: form });
    const headers = { "content-type": request.headers.get("content-type") };
    return (await new Response((await fetch(request)).body, { headers }).formData()).get("a").stream();
  },
};
const toFile =
  write =>
  async (s, path = fresh()) => (await write(s, path), fs.readFileSync(path));
const collecting =
  write =>
  async (s, all = []) => (await write(s, x => all.push(Buffer.from(x))), Buffer.concat(all));
const SINKS = {
  buffer: consumers.buffer,
  text: consumers.text,
  bytes: s => new Response(s).arrayBuffer(),
  blob: async s => (await new Response(web(s)).blob()).bytes(),
  helper: s => Bun.readableStreamToArrayBuffer(web(s)),
  slow: collecting(async (s, add) => {
    for await (const x of s) add(x) < 3 && (await sleep(2));
  }),
  pipeTo: collecting((s, add) => web(s).pipeTo(new WritableStream({ write: x => (add(x), turn()) }))),
  pipeline: collecting((s, add) =>
    pipeline(s, how % 2 ? new WritableStream({ write: add }) : Writable.fromWeb(new WritableStream({ write: add }))),
  ),
  finished: async s => (await Promise.all([consumers.buffer(s), finished(s, { writable: false })]))[0],
  writeStream: toFile((s, path) => pipeline(s, fs.createWriteStream(path))),
  toWeb: toFile((s, path) => web(s).pipeTo(Writable.toWeb(fs.createWriteStream(path)))),
  write: toFile((s, path) => Bun.write(path, new Response(web(s)))),
  writer: toFile(async (s, path) => {
    const writer = Bun.file(path).writer({ highWaterMark: how });
    try {
      for await (const x of s) (writer.write(x), how % 2 && (await writer.flush()));
    } finally {
      await writer.end();
    }
  }),
};
const choose = (table, name = pick(...Object.keys(table))) => (log(">" + name, (how = int(60))), table[name]);
main(async () => {
  const b = bytes(chance(0.2) ? int(1e6) : undefined);
  try {
    log(">size", b.length);
    let s = await choose(SOURCES)(b, pieces(b));
    for (const _ of steps(int(4))) s = await choose(STAGES)(s.on?.("error", nothing) ?? s);
    log("result", await choose(SINKS)(s));
  } catch (error) {
    log("fails", `⟦${error?.code ?? error?.message}`.slice(0, 40) + "⟧");
  }
  await sleep(1);
});
