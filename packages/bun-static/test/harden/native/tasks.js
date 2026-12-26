// Strings and bytes that a thread, the kernel or a queue has while the program goes on, collects and moves its cells.
// Each makes its random choices before it first waits, and most keep no reference of their own to what they pass.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { scrypt } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import tls from "node:tls";
import zlib from "node:zlib";
import { below, length, pick, taste, times } from "./data.js";

let peer;
export const start = () =>
  new Promise(resolve =>
    spawn(process.env.BUN ?? "bun", ["server.js"], { stdio: ["pipe", "pipe", "inherit"] }).stdout.once("data", line =>
      resolve((peer = JSON.parse(line))),
    ),
  );
const called = (f, ...args) =>
  new Promise((resolve, reject) => f(...args.splice(0), (error, x) => (error ? reject(error) : resolve(x))));
const turn = () => new Promise(resolve => setImmediate(resolve));
async function gathered(stream) {
  const pieces = [];
  for await (const piece of stream) if (pieces.push(piece) % 4 === 1) await turn();
  return Buffer.concat(pieces);
}
const READERS = [
  r => r.text(),
  r => r.bytes(),
  r => gathered(r.body),
  r =>
    turn()
      .then(() => r.blob())
      .then(blob => blob.bytes()),
];

/** The library measures with a function that programs can replace. */
function despitePolyfill(factor, run) {
  if (taste.isTraining || !factor) return run();
  const [{ byteLength }, key] = [Buffer, process.env.NO_SUCH_VARIABLE ?? "byteLength"];
  Buffer[key] = x => factor * x.length;
  return [run(), (Buffer[key] = byteLength)][0];
}
function planOfPost() {
  const manner = pick(["echo", "echo", "odd", "odd", "cut", "elsewhere", "slow", "early", "early", "reused"]);
  const path = `/${manner}/${pick(["identity", "identity", "gzip", "deflate", "zstd", "br"])}/${below(3) && length(70000)}`;
  const encoding = pick([
    undefined,
    undefined,
    "gzip",
    "gzip",
    "deflate",
    manner === "early" || manner === "reused" ? "gzip" : "zstd",
  ]);
  const compress = encoding && { encoding, level: pick([1, 1, 2, 6, +(encoding === "zstd")]) };
  const [scheme, unix] = pick([["http"], ["https"], ["http", peer.unix], ["http", peer.unix]]);
  const options = { method: pick(["POST", "PUT"]), compress, unix, tls: { ca: peer.ca } };
  return {
    url: `${scheme}://127.0.0.1:${peer[scheme]}${path}`,
    options,
    manner,
    fate: below(12),
    delay: below(4),
    read: pick(READERS),
    factor: !below(8) && pick([1, 3]),
  };
}
export function post(body, { url, options, manner, fate, delay, read, factor } = planOfPost()) {
  const controller = new AbortController();
  const response = despitePolyfill(factor, () => fetch(url, { ...options, body, signal: controller.signal }));
  if (fate === 0) return (setTimeout(() => controller.abort(), delay), response.then(read).then(ignore, ignore));
  if (manner === "cut") return response.then(read).then(() => "whole", ignore);
  if (fate === 1) return response.then(delay & 1 ? ignore : r => r.body.cancel());
  return manner === "early" || manner === "reused"
    ? response.then(READERS[1]).then(isStartOf.bind(null, body))
    : response.then(read);
}
/** Long bodies of about one size share their room, so some start while others are on their way, and some just after one has ended. */
export function volley(part) {
  const [size, base] = [(taste.isTraining ? 0 : pick([7e4, 27e4, 27e4, 5e5])) + length(1e5), noise(5e4)];
  const piece = (
    size,
    s = pick(["a", part + "\n", base.toString(pick(["hex", "base64", "base64", "latin1", "utf16le"]))]),
  ) => `${below(1e6)}`.padEnd(size, below(4) ? s.toWellFormed() : s);
  const chains = times(3, () => [
    below(30),
    times(1 + below(3), (_, first = length(size)) => [piece(first) + piece(size - first), planOfPost()]),
  ]);
  return Promise.all(
    chains.map(async ([delay, posts], results) => {
      for (results = await new Promise(resolve => setTimeout(resolve, delay, [])); posts.length;)
        results.push(await post(...posts.shift()).then(x => (x?.length > 99 ? Bun.hash(x) : x)));
      return results;
    }),
  );
}
const noise = size => Buffer.from(new Int32Array(size >> 2).map(() => below(2 ** 32)).buffer);
const ignore = () => {};
const isStartOf = (body, bytes) => Buffer.from(body).subarray(0, bytes.length).equals(bytes);

let files = 0;
/** Each call makes a new string for it, which may be long enough to be compressed. */
function namer(part = "") {
  const [detour, name] = [pick([0, 0, 150, 700]), ++files + part.replace(/[\0/\\\ud800-\udfff]/g, "")];
  return (end = "") => peer.directory + "/.".repeat(detour) + "/" + name + end;
}
export function file(body, part) {
  const [name, encoding, highWaterMark] = [
    namer(part),
    pick([null, "utf8", "utf8", "latin1", "base64"]),
    9000 + length(70000),
  ];
  const read = pick([
    () => fs.promises.readFile(name("copy"), encoding),
    () => fs.readFileSync(name("copy"), encoding),
    () => gathered(fs.createReadStream(name("copy"), { highWaterMark })),
    () => Bun.file(name("copy").replaceAll("/./.", "")).text(),
    () => Bun.file(name("copy").replaceAll("/./.", "")).bytes(),
  ]);
  const written = fs.promises[pick(["writeFile", "appendFile"])](name(), body, { flush: !below(4) });
  return written
    .then(() => fs.promises.copyFile(name(), name("copy")))
    .then(() => fs.promises.symlink(name("copy"), name("link")))
    .then(() =>
      Promise.all([
        read(),
        fs.promises.stat(name("link")),
        fs.promises.realpath(name("link")),
        fs.promises.readlink(name("link")),
      ]),
    )
    .then(([content, { size }, ...paths]) => [content, size, paths.map(path => path.slice(peer.directory.length))])
    .finally(() => Promise.all(["", "copy"].map(end => fs.promises.rm(name(end), { recursive: true }))));
}
export async function handle(body) {
  const [name, size, offset, at] = [namer(), length() + (below(6) ? 0 : 1 << 20), below(40), length()];
  const file = await fs.promises.open(name(), "w+");
  await (at & 1 ? file.writeFile(body) : file.writev([Buffer.from(body), Buffer.from("end")]));
  const { buffer, bytesRead } = await file.read(Buffer.alloc(offset + size + 9, 1), offset, size, at);
  const { buffers } = await file.readv([Buffer.alloc(offset + 1), Buffer.alloc(at).subarray(offset)], offset);
  return (await file.close(), fs.unlinkSync(name()), [bytesRead, buffer, buffers]);
}
let pipes = 0;
/** A thread waits with the name and the bytes until the other end is opened. */
export function pipe(body) {
  const [name, delay, encoding] = [namer(), below(20), pick([null, "utf8"])];
  // Bun has as few threads as processors.
  if (process.env.IS_REFERENCE || pipes > 3)
    return Promise.resolve(encoding ? Buffer.from(body).toString() : Buffer.from(body));
  (execFileSync("mkfifo", [name()]), pipes++);
  const reading = new Promise(resolve => setTimeout(resolve, delay)).then(() => fs.promises.readFile(name(), encoding));
  return fs.promises.writeFile(name(), body).then(() => (pipes--, reading));
}
/** All threads are busy, so the jobs wait in the queue. */
export function crowd(body) {
  const [name, isCrowded] = [namer(), !below(4) && !process.env.IS_REFERENCE];
  fs.writeFileSync(name(), "first");
  const others = times(isCrowded * 20, () => called(scrypt, "a", "b", 8, { N: 512 }));
  const jobs = [
    ...times(4, n => fs.promises.copyFile(name(), name("-" + n))),
    fs.promises.writeFile(name("-4"), body, { flush: true }),
  ];
  return Promise.all([...others, ...jobs]).then(() => times(5, n => fs.readFileSync(name("-" + n))));
}

const CODECS = [
  ["gzip", "gunzip", { level: 1 }],
  ["deflate", "inflate", { dictionary: Buffer.from("some longer run of plain words") }],
  ["deflateRaw", "inflateRaw", { level: 0 }],
  ["zstdCompress", "zstdDecompress"],
  ["brotliCompress", "brotliDecompress", { params: { 1: 1 } }],
];
export function codec(body) {
  const [pack, unpack, options = {}] = pick(CODECS);
  if (!below(5)) return Bun.zstdCompress(body).then(Bun.zstdDecompress);
  return called(zlib[pack], body, options).then(packed =>
    called(zlib[unpack], packed, { dictionary: options.dictionary }),
  );
}
export function stream(body) {
  const [[pack, unpack, options = {}], chunkSize] = [pick(CODECS), 64 + (body.length >> 6) + length(1 << 21)];
  const create = (name, options) => zlib["create" + name[0].toUpperCase() + name.slice(1)]({ ...options, chunkSize });
  const [first, at] = [create(pack, options), length(body.length)];
  (first.write(body.slice(0, at)), below(2) && first.flush(), first.end(body.slice(at)));
  // It goes while a thread has its buffers.
  if (!below(4)) return (below(2) && first.on("error", ignore).destroy(), turn());
  return gathered(first.pipe(create(unpack, { dictionary: options.dictionary })));
}
export const derive = (password, salt) => called(scrypt, password, salt, 1 + below(99), { N: 2 << below(9) });

export function socket(bodies) {
  const host = "127.0.0.1";
  const connection = below(2)
    ? net.connect({ host, port: peer.tcp })
    : tls.connect({ host, port: peer.tls, ca: peer.ca });
  let [pieces, left] = [[], 0];
  for (const body of [...bodies.splice(0), "end"]) (connection.write(body), (left += Buffer.from(body).length));
  return new Promise((resolve, reject) =>
    connection.on("error", reject).on("data", piece => {
      if ((pieces.push(piece), (left -= piece.length)) <= 0) (connection.destroy(), resolve(Buffer.concat(pieces)));
    }),
  );
}
export function talk(messages) {
  messages.push(Buffer.alloc(pick([126, 65536]) - below(2), "ab"), "last");
  const [scheme, count, replies] = [pick(["ws", "wss", "wss"]), messages.length, []];
  const port = peer[below(3) ? scheme.replace("ws", "http") : scheme];
  const socket = new WebSocket(`${scheme}://127.0.0.1:${port}/talk/${scheme}/${below(1e6)}`, { tls: { ca: peer.ca } });
  socket.onopen = () => messages.splice(0).forEach(message => socket.send(message));
  socket.onmessage = ({ data }) => replies.push(data) === count && socket.close();
  return new Promise(resolve => (socket.onclose = () => resolve(replies)));
}
export function child(body, part) {
  const command = ["sh", "-c", 'printf %s "$0"; cat', part.replaceAll("\0", "").toWellFormed()];
  if (below(2)) return gathered(Bun.spawn(command, { stdin: Buffer.from(body) }).stdout);
  const { stdin, stdout } = spawn(command[0], command.slice(1), { stdio: ["pipe", "pipe", "inherit"] });
  return (stdin.end(body), gathered(stdout));
}
/** The child tells what it was given: its name, arguments, variables, directory, descriptors and signals. */
export async function launch(input, texts) {
  const word = () =>
    pick(texts)
      .slice(0, pick([9, 9, 300, 9000, 131069 + below(5)]))
      .replaceAll("\0", "")
      .toWellFormed();
  const script = `cat /proc/$$/cmdline /proc/$$/environ -; pwd; ls /proc/self/fd; grep Sig[BI] /proc/self/status; printf %s "$1" >&2; ${pick(["", "", "exit 7", "exit 255", "kill $$", "kill -9 $$"])}`;
  const env = {
    PATH: pick(["/usr/bin:/bin", "/nothing::/usr/bin:/bin"]),
    ...Object.fromEntries(times(length(9), n => ["V" + n + word().slice(0, 9), below(9) ? word() : undefined])),
  };
  const [file, args] = [
    below(12) ? pick(["sh", "/bin/sh"]) : pick(["nothing", "/nothing", "/dev/null", "/"]),
    ["-c", script, ...times(length(9), word)],
  ];
  const options = {
    env,
    cwd: below(12) ? pick([undefined, "/", "..", "/usr/./bin/"]) : pick(["/nothing", "/dev/null"]),
    argv0: below(4) ? undefined : "a" + word(),
    detached: !below(4),
  };
  const stdio = ["pipe", "pipe", pick(["pipe", "ignore"]), ...times(below(3), () => pick(["pipe", "ignore"]))];
  try {
    if (!below(3)) {
      const { status, signal, stdout, stderr, error } = spawnSync(file, args, { ...options, input, maxBuffer: 1e9 });
      return [status, signal, stdout, stderr, error?.code];
    }
    if (below(2)) {
      const made = Bun.spawn([file, ...args], { ...options, stdin: Buffer.from(input), stderr: "pipe" });
      return Promise.all([
        gathered(made.stdout),
        gathered(made.stderr),
        made.exited.then(code => [code, made.signalCode]),
      ]);
    }
    const made = spawn(file, args, { ...options, stdio });
    const end = new Promise(resolve =>
      made.on("error", error => resolve(error.code)).on("close", (...how) => resolve(how)),
    );
    return made.pid
      ? (made.stdin.end(input), Promise.all([end, ...made.stdio.slice(1).map(x => x && gathered(x))]))
      : end;
  } catch (error) {
    return error.code;
  }
}
export function body(parts) {
  const response = new Response(below(2) ? parts[0] : new Blob(parts).slice(below(9)));
  return Promise.all([response.clone(), response].map(r => turn().then(pick(READERS).bind(null, r))));
}
export const later = (...values) => new Promise(resolve => setTimeout(resolve, below(9), values));
