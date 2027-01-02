// Messages of HTTP, and the peers that the suites of the network share.

import { spawn } from "node:child_process";
import { once } from "node:events";
import net from "node:net";
import { chance, damage, hide, int, nothing, pick, pieces, rarely, sleep, widen } from "./kit.js";

widen(420);

export const raw = (...parts) => Buffer.concat(parts.map(x => (typeof x === "string" ? Buffer.from(x, "latin1") : x)));
const TOKENS = ["\r", "\n", "\r\n", " ", "\t", ":", ";", ",", "\0", "\x7f", "\xff", "0", "-", '"', "\r\n\r\n", "\r\n "];
const sizeLine = n =>
  rarely("", "0", "0".repeat(17)) +
  pick(n.toString(16), n.toString(16).toUpperCase()) +
  rarely("", ";a", ";a=b", ';a="b\\"c"', " ", ";", " ;a") +
  "\r\n";
const chunked = body =>
  raw(
    ...pieces(body)
      .filter(b => b.length)
      .flatMap(b => [sizeLine(b.length), b, "\r\n"]),
    sizeLine(0),
    rarely("", "T: 1\r\n", "T: 1\r\nContent-Length: 2\r\n", "bad\r\n"),
    "\r\n",
  );
export function message(first, fields, body, framing = pick("length", "chunked"), spoils = 0.2) {
  const n = body.length;
  if (framing === "length")
    fields.push(
      `Content-Length: ${rarely(n, n + 1, `0${n}`, `+${n}`, `${n}, ${n}`, `${n} `, "", "9".repeat(20), `${n}\r\ncontent-length: ${n + int(2)}`)}`,
    );
  if (framing === "chunked")
    fields.push(
      `Transfer-Encoding: ${rarely("chunked", "Chunked", "gzip, chunked", "chunked, chunked", "identity", "chunked,", "x", "chunked\r\nContent-Length: 3", "identity\r\nTransfer-Encoding: chunked")}`,
    );
  const whole = raw(
    [first, ...fields, "", ""].join(chance(0.02) ? "\n" : "\r\n"),
    framing === "chunked" ? chunked(body) : body,
  );
  return chance(spoils) ? damage(whole, TOKENS) : whole;
}
export const FIELDS = [
  "X-A: 1",
  "x-a:2 ",
  "X-B:",
  "X-C: \xe9\xc3\xa9",
  "Cookie: a=1",
  "Set-Cookie: a=1",
  "Set-Cookie: b",
  "Content-Type: text/plain",
  "Content-Type: A/b; c=D",
  "Connection: close",
  "Connection: keep-alive",
  "Connection: x, Close",
  "Keep-Alive: timeout=9",
  "__proto__: p",
  "1: one",
  "ETag: e",
  "Authorization: z",
];
export async function send(socket, list) {
  for (const [k, b] of list.entries()) (k && (await sleep(1)), socket.writable && socket.write(b));
}
export async function listen(handler, name, options) {
  const server = net
    .createServer({ noDelay: true, ...options }, socket => handler(socket.on("error", nothing)))
    .listen(0, "127.0.0.1");
  await once(server, "listening");
  return (hide(`:${server.address().port}`, `:${name}`), server.address().port);
}
/** The port of a TLS server in plain Bun that leads to this one. */
export async function secured(port) {
  const child = spawn(process.env.PLAIN_BUN, [`${process.env.SUITES}/terminator.js`, port], {
    stdio: ["pipe", "pipe", "ignore"],
  });
  const front = +(await once(child.stdout, "data"))[0].toString();
  return (hide(`:${front}`, ":TLS"), front);
}
/** Until the count has stood still for a while. */
export async function quiet(count, rounds = 4) {
  for (let [last, left] = [count(), rounds]; left--;) if ((await sleep(2), last !== (last = count()))) left = rounds;
}
