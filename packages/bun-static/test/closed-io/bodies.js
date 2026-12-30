// Random bodies, most of them nearly JSON, that arrive in one piece or in several. Takes a seed and a count.
let seed = +process.argv[2];
const random = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
const pick = list => list[random(list.length)];
const count = +process.argv[3];

/** With the number of jobs that have run since it was asked for, unless it had to wait for the socket. */
async function outcome(promise) {
  let [jobs, isDone] = [0, false];
  const step = () => !isDone && ++jobs < 9 && queueMicrotask(step);
  queueMicrotask(step);
  try {
    const value = await promise;
    isDone = true;
    if (value instanceof ArrayBuffer) return { jobs, text: "buffer " + digest(new Uint8Array(value)) };
    if (value instanceof Uint8Array) return { jobs, text: Buffer.isBuffer(value) + " bytes " + digest(value) };
    return { jobs, text: JSON.stringify(value) + Object.is(value, -0) };
  } catch (error) {
    return { jobs, text: [error instanceof SyntaxError, error.name, error.code, error.message].join() };
  }
}
function digest(bytes) {
  let hash = 0;
  for (const byte of bytes) hash = (Math.imul(hash, 31) + byte) | 0;
  return [bytes.length, bytes.byteOffset, bytes.buffer.byteLength, hash].join();
}
const read = (request, how) => (how === "j" ? request.json() : how === "b" ? request.bytes() : request.arrayBuffer());

let [onRequest, onAnswer] = [() => {}, text => text];
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const [first, second, when] = request.url.slice(-3);
    onRequest();
    if (when === "l") await Bun.sleep(1);
    const { jobs, text } = await outcome(read(request, first));
    const again = await outcome(read(request, second));
    onAnswer([text, when === "n" && jobs, request.bodyUsed, again.text].join(" "));
    return new Response("");
  },
});

const WORDS = [
  "a",
  "",
  "0",
  "10",
  "é",
  "あ",
  "😀",
  "\\ud800",
  "\\n",
  "\\u0041",
  "then",
  "toJSON",
  "__pro" + process.argv[4],
];
const LEAVES = ["0", "-0", "1.5", "1e400", "-1e-7", "9007199254740993", "null", "true", "false"];
const word = () => '"' + pick(WORDS).repeat(random(40) ? 1 : 1 + random(20000)) + '"';
function text(depth) {
  const kind = random(depth > 3 ? 2 : 4);
  if (kind < 2) return kind ? word() : pick(LEAVES);
  const items = Array.from({ length: random(5) }, () => (kind === 2 ? "" : word() + ":") + text(depth + 1));
  return kind === 2 ? "[" + items.join(pick([",", " ,\n"])) + "]" : "{" + items + "}";
}
const FAULTS = [
  [0xef, 0xbb, 0xbf],
  [0xff, 0xfe],
  [0],
  [0x80],
  [0xc0, 0x80],
  [0xe3, 0x81],
  [0xed, 0xa0, 0x80],
  [0xf4, 0x90, 0x80, 0x80],
  [32],
  [44],
  [34],
];
function body() {
  let bytes = Buffer.from(random(12) ? text(0) : "");
  if (!random(50)) bytes = Buffer.from("[" + "1234567,".repeat(random(500000)) + "0]");
  while (!random(3)) {
    const at = random(2) * random(bytes.length + 1);
    bytes = Buffer.concat([bytes.subarray(0, at), Buffer.from(pick(FAULTS)), bytes.subarray(at + random(2))]);
  }
  return bytes;
}
const net = require("node:net");
async function main() {
  for (let n = 0; n < count; n++) {
    const [bytes, way] = [body(), pick(["whole", "whole", "split", "chunks", "cut", "none"])];
    const when = way === "cut" ? "w" : !random(4) ? "l" : way === "none" ? "n" : "w";
    const head =
      (way === "none" ? "GET /" : "POST /") + pick("jjjba") + pick("jba") + when + " HTTP/1.1\r\nHost: a\r\n";
    const [half, socket] = [bytes.length >> 1, net.connect(server.port, "127.0.0.1").on("error", () => {})];
    const requested = new Promise(resolve => (onRequest = () => resolve()));
    const answered = new Promise(resolve => (onAnswer = resolve));
    const chunk = part => (socket.write(part.length.toString(16) + "\r\n"), socket.write(part), socket.write("\r\n"));
    socket.setNoDelay(true);
    if (way === "none") socket.write(head + "\r\n");
    else if (way === "chunks") socket.write(head + "Transfer-Encoding: chunked\r\n\r\n");
    else {
      const start = Buffer.from(head + "Content-Length: " + bytes.length + "\r\n\r\n");
      socket.write(Buffer.concat([start, way === "whole" ? bytes : bytes.subarray(0, half)]));
    }
    await requested;
    if (way === "split") socket.write(bytes.subarray(half));
    if (way === "cut") socket.destroy();
    if (way === "chunks") {
      for (const part of [bytes.subarray(0, half), bytes.subarray(half)]) if (part.length) chunk(part);
      socket.write("0\r\n\r\n");
    }
    const answer = await answered;
    console.log(n, way, answer.length < 300 ? answer : Bun.hash(answer).toString(16));
    socket.destroy();
  }
  server.stop(true);
}
main();
