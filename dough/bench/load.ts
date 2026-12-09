"use dough";
// usage: load <port> [connections=64] [seconds=5] [pipeline=1] [path=/] [body bytes=0] [ws | fan | raw | h2 | udp] [tls] [close] [idle] [browser] [json=body] [first=message]
// With a body it posts. With `ws` it sends messages of that size and counts the echoes, with `fan` only the first connection sends, with `raw` there is
// no protocol, with `h2` the pipeline is so many streams. With `close` each request has a new connection. With `idle` each connection asks once.
// With `browser` a request has the fields that browsers send. With `first` that is sent before all others, and two messages do not count, as it is with Socket.IO.
import { ascii } from "../bun/http/bytes.ts";
import { Chunks } from "../bun/http/chunks.ts";
import { Flaw, ResponseHead } from "../bun/http/response-head.ts";
import { lookUp } from "../bun/net/address.ts";
import { DatagramSocket, Receiver } from "../bun/net/datagram.ts";
import { wait } from "../bun/net/poller.ts";
import { Queue } from "../bun/net/queue.ts";
import { Peer, Socket } from "../bun/net/socket.ts";
import { Failure, FINAL, Frames, Opcode, writeFrameHead } from "../bun/websocket/frames.ts";
import { Tls, TlsContext, TlsOptions } from "../bun/crypto/tls.ts";

const args = process.argv.slice(2);
const numberAt = (i: int, otherwise: i32): i32 => (i < args.length ? Number(args[i]) | 0 : otherwise);
const port = numberAt(0, 0);
const depth = numberAt(3, 1);
const path = args.at(4) ?? "/";
const json = args.find(a => a.startsWith("json="))?.slice(5) ?? "";
const first = args.find(a => a.startsWith("first="))?.slice(6) ?? "";
const size = json.length || numberAt(5, 0);
const OF_BROWSERS = [
  "Connection: keep-alive",
  'sec-ch-ua: "Chromium";v="130", "Not?A_Brand";v="99"',
  "sec-ch-ua-mobile: ?0",
  'sec-ch-ua-platform: "Linux"',
  "Upgrade-Insecure-Requests: 1",
  "User-Agent: Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  "Accept: text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Sec-Fetch-Site: same-origin",
  "Sec-Fetch-Mode: navigate",
  "Sec-Fetch-Dest: document",
  "Referer: http://localhost/before",
  "Accept-Encoding: gzip, deflate, br, zstd",
  "Accept-Language: en-GB,en;q=0.9",
  "Cookie: theme=dark; session=0123456789abcdef0123456789abcdef",
  "",
].join("\r\n");
const isFan = args.includes("fan");
const isWebSocket = isFan || args.includes("ws");
const isUdp = args.includes("udp");
const isRaw = isUdp || args.includes("raw");
const isHttp2 = args.includes("h2");
const closes = args.includes("close");
const isIdle = args.includes("idle");
const trusting = new TlsOptions();
trusting.rejectUnauthorized = false;
if (isHttp2) trusting.alpn = ["h2"];
const context = args.includes("tls") ? new TlsContext(trusting) : null;
/** By microseconds */
const waited = new Int32Array(200000);

function message(): Uint8Array {
  const out = new Queue();
  if (isWebSocket) {
    writeFrameHead(out, FINAL | Opcode.Text, size, true);
    out.addLatin1(json === "" ? "    " + "X".repeat(size) : "\0\0\0\0" + json);
  } else if (isRaw) {
    out.addLatin1("x".repeat(size));
  } else {
    const fields = "Host: localhost:" + port + "\r\n" + (args.includes("browser") ? OF_BROWSERS : "User-Agent: load\r\nAccept: */*\r\n");
    out.addLatin1(
      (size > 0 ? "POST " : "GET ") +
        path +
        " HTTP/1.1\r\n" +
        fields +
        (json === "" ? "" : "Content-Type: application/json\r\n") +
        (size > 0 ? "Content-Length: " + size + "\r\n" : "") +
        "\r\n" +
        (json || "x".repeat(size)),
    );
  }
  return out.take();
}
const one = message();
const greeting = new Uint8Array([FINAL | Opcode.Text, 128 | (first.length & 127), 0, 0, 0, 0, ...ascii(first)]);
const body = "x".repeat(isHttp2 ? size : 0);
const UPGRADE = ascii(
  "GET " +
    path +
    " HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
);
let done = 0;
let failed = 0;

function note(asked: number): void {
  waited[Math.min(((performance.now() - asked) * 1000) >>> 0, waited.length - 1)]++;
}

function word(n: u32): string {
  return String.fromCharCode(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
}

function frame(kind: u8, flags: u8, id: u32, payload: string): string {
  return word(((payload.length << 8) | kind) >>> 0) + String.fromCharCode(flags) + word(id) + payload;
}

/** What it posts has to stay well within the windows. */
class Streams extends Peer {
  private readonly head = new Queue();
  private readonly out = new Queue();
  private left: usize = 0;
  private ends = false;
  private id: u32 = 1;
  private used = 0;
  private askedAt: number = 0;

  constructor(private readonly socket: Socket) {
    super();
  }

  private ask(times: int): void {
    for (let i = 0; i < times; i++, this.id += 2) {
      const fields = this.id === 1 ? "\x41\x09localhost\x7a\x04load\x53\x03*/*" : "\xc0\xbf\xbe";
      this.out.addLatin1(frame(1, size > 0 ? 4 : 5, this.id, (size > 0 ? "\x83" : "\x82") + "\x86\x84" + fields));
      if (size > 0) this.out.addLatin1(frame(0, 1, this.id, body));
    }
    this.askedAt = performance.now();
    using cork = this.socket.cork();
    cork.add(this.out.waiting());
    this.out.clear();
  }

  opened(): void {
    if (context !== null) this.socket.secure(Tls.client(context, "localhost"), one.subarray(0, 0));
    else this.begin();
  }

  secured(tls: Tls): void {
    this.begin();
  }

  private begin(): void {
    this.out.addLatin1("PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n" + frame(4, 0, 0, "\0\x04" + word(1 << 30)) + frame(8, 0, 0, word(1 << 30)));
    this.ask(depth);
  }

  received(bytes: Uint8Array): void {
    const before = done;
    for (let at = 0; at < bytes.length;) {
      const count = Math.min(this.left > 0 ? this.left : 9 - this.head.length, bytes.length - at);
      if (this.left > 0) this.left -= count;
      else this.head.add(bytes.subarray(at, at + count));
      at += count;
      if (this.head.length === 9) {
        const head = this.head.take();
        this.left = (head[0] << 16) | (head[1] << 8) | head[2];
        this.ends = head[3] < 2 && (head[4] & 1) !== 0;
        if (head[3] === 0) this.used += this.left;
        if (head[3] === 4 && head[4] === 0) this.out.addLatin1(frame(4, 1, 0, ""));
        if (head[3] === 3 || head[3] === 7) failed++;
      }
      if (this.left > 0 || !this.ends) continue;
      this.ends = false;
      done++;
    }
    if (this.used > 1 << 28) this.out.addLatin1(frame(8, 0, 0, word(this.used >>> 0)));
    if (this.used > 1 << 28) this.used = 0;
    if (done > before) note(this.askedAt);
    if (done > before || this.out.length > 0) this.ask(isIdle ? 0 : done - before);
  }

  closed(error: int): void {
    failed++;
  }
}

class Echoes extends Receiver {
  private socket: DatagramSocket | null = null;
  private askedAt: number = 0;

  begin(): void {
    const socket = DatagramSocket.bound(lookUp("127.0.0.1", 0)[0], 0, this);
    if (typeof socket === "number") return;
    this.socket = socket;
    socket.connect(lookUp("127.0.0.1", port));
    for (let i = 0; i < depth; i++) this.ask();
  }

  private ask(): void {
    this.askedAt = performance.now();
    this.socket?.send(one, one.subarray(0, 0));
  }

  received(payload: Uint8Array, sender: Uint8Array): void {
    done++;
    note(this.askedAt);
    this.ask();
  }

  drained(): void {}

  failed(error: int, isAboutWhatWasSent: boolean): void {
    failed++;
  }
}

class Client extends Peer {
  private readonly partial = new Queue();
  private readonly chunks = new Chunks(false);
  private readonly frames = new Frames(false, false);
  private isUpgraded = false;
  private isChunked = false;
  private left: usize = 0;
  private ignores: int = first === "" ? 0 : 2;
  private askedAt: number = performance.now();

  constructor(
    private readonly socket: Socket,
    private readonly asks: boolean,
  ) {
    super();
  }

  private ask(times: int): void {
    if (!this.asks) return;
    using cork = this.socket.cork();
    if (!closes) this.askedAt = performance.now();
    for (let i = 0; i < times; i++) cork.add(one);
  }

  opened(): void {
    if (context !== null) this.socket.secure(Tls.client(context, "localhost"), one.subarray(0, 0));
    else this.begin();
  }

  secured(tls: Tls): void {
    this.begin();
  }

  private begin(): void {
    if (isWebSocket) this.socket.send(UPGRADE);
    else this.ask(depth);
  }

  private head(bytes: Uint8Array, at: usize): usize {
    const known = this.partial.length;
    const head = new ResponseHead();
    if (known > 0) this.partial.add(bytes.subarray(at));
    const flaw = head.parse(known > 0 ? this.partial.waiting() : bytes.subarray(at));
    if (flaw === Flaw.Short && known === 0) this.partial.add(bytes.subarray(at));
    if (flaw > Flaw.Short || (flaw === Flaw.None && (isWebSocket ? head.status !== 101 : head.status >= 500))) this.socket.close();
    if (flaw !== Flaw.None) return bytes.length;
    this.partial.clear();
    this.isUpgraded = isWebSocket;
    this.isChunked = head.isChunked;
    this.left = Math.max(head.contentLength, 0);
    this.chunks.reset();
    if (this.ignores > 0) this.socket.send(greeting);
    else if (isWebSocket) this.ask(depth);
    else if (!this.isChunked && this.left === 0) done++;
    return at + head.length - known;
  }

  received(bytes: Uint8Array): void {
    const before = done;
    for (let at = 0; at < bytes.length && !this.socket.isClosed;) {
      if (isRaw) {
        for (this.left += bytes.length; this.left >= size; this.left -= size) done++;
        at = bytes.length;
      } else if (this.isUpgraded) {
        at = this.frames.next(bytes, at, 4294967295);
        if (this.frames.failure !== Failure.None) this.socket.close();
        if (this.frames.isComplete && this.ignores === 0) done++;
        else if (this.frames.isComplete && --this.ignores === 0) this.ask(depth);
      } else if (this.isChunked) {
        at = this.chunks.next(bytes, at);
        if (this.chunks.hasFailed) this.socket.close();
        this.isChunked = !this.chunks.isDone;
        if (!this.isChunked) done++;
      } else if (this.left > 0) {
        const count = Math.min(this.left, bytes.length - at);
        this.left -= count;
        at += count;
        if (this.left === 0) done++;
      } else {
        at = this.head(bytes, at);
      }
    }
    if (done === before) return;
    if (this.asks) note(this.askedAt);
    if (closes) this.socket.reset();
    else if (!isIdle) this.ask(done - before);
  }

  closed(error: int): void {
    if (error !== 0 || !closes) failed++;
    if (closes) connect(true);
  }
}

function connect(asks: boolean): void {
  if (isUdp) return new Echoes().begin();
  const socket = Socket.connect(lookUp("127.0.0.1", port), null);
  if (typeof socket === "number") failed++;
  else socket.peer = isHttp2 ? new Streams(socket) : new Client(socket, asks);
}

function percentile(part: number): int {
  let all = 0;
  let seen = 0;
  for (const n of waited) all += n;
  return waited.findIndex(n => (seen += n) >= all * part);
}

for (let i = numberAt(1, 64); i > 0; i--) {
  connect(!isFan || i === 1);
  if (i % 256 === 0) wait(5);
}
const started = performance.now();
const ms = Number(args.at(2) ?? "5") * 1000;
while (performance.now() - started < ms) wait(50);
console.log(
  JSON.stringify({
    done,
    perSecond: Math.round((done * 1000) / (performance.now() - started)),
    failed,
    p50: percentile(0.5),
    p99: percentile(0.99),
    p999: percentile(0.999),
  }),
);
