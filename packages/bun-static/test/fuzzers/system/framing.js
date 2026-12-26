// Request smuggling: a server must not take any request or body that Bun's does not, from messages whose bodies look like requests.

import { once } from "node:events";
import http from "node:http";
import net from "node:net";
import { chance, damage, int, log, main, nothing, pick, pieces, rarely, steps, times, turn } from "./kit.js";
import { quiet, raw } from "./wire.js";

const INNER = "GET /inner HTTP/1.1\r\nHost: h\r\n\r\n";
const SPACES = [" ", "\t", "\v", "\f", "\r", "\n", "\0", "\xa0", "\x85", "\r\n ", "\r\n\t", ",", ";"];
const seldom = (usual, ...others) => (chance(0.03) ? pick(...others) : usual);
const gap = (usual = "") => seldom(usual, "", ...SPACES);
const end = () => seldom("\r\n", "\n", "\r", "\r\r\n", "\n\r", " \r\n", "");
const field = (name, value) =>
  gap() + rarely(name, name.toUpperCase(), name.replace("-", "_")) + gap() + ":" + gap(" ") + value + gap() + end();
const number = text =>
  rarely(
    text,
    ...["0", "+", "-", "0x", "0".repeat(20), "1" + "0".repeat(14), text + ","].map(x => x + text),
    "",
    text + ".0",
  );
const sizeLine = n =>
  gap() + number(n.toString(16)) + gap() + rarely("", ";a", ';a="\r\n"', ";a\nb", ';"', ";a=b c") + end();
// prettier-ignore
const CODINGS = ["CHUNKED", "identity", "gzip, chunked", "chunked, gzip", "chunked, chunked", "identity, chunked", "xchunked", '"chunked"', "chunked;q=1", ""];
// prettier-ignore
const OTHERS = ["Connection: close", "Connection: keep-alive", "Connection: keep-alive, close", "Proxy-Connection: close", "Proxy-Connection: keep-alive", "Connection: content-length", "Connection: upgrade\r\nUpgrade: websocket", "Upgrade: h2c", "Expect: 100-continue", "Expect: x", "Host: b", ": a", "a", "Content-Length: 200000000", ...[99, 199, 1001, 2001].map(n => "a:\r\n".repeat(n).trim())];
function request(k) {
  const isChunked = chance(0.5);
  const content = pick(INNER, INNER, "0\r\n\r\n" + INNER, "ab", "");
  const trailer = rarely("", field("T", 1), field("Content-Length", 2), field("Transfer-Encoding", "chunked"), INNER);
  const body = isChunked
    ? (content && sizeLine(content.length) + content + end()) + sizeLine(0) + trailer + end()
    : content;
  const coding = () => field("Transfer-Encoding", rarely("chunked", ...CODINGS));
  const length = () => field("Content-Length", number("" + rarely(body.length, 0, 4)));
  const fields = [
    seldom("Host: h\r\n", "", "Host:\r\n", "Host: a b\r\n", "Host: a/b\r\n"),
    isChunked ? coding() : length(),
  ];
  for (const more of times(pick(0, 0, 1, 1, 2), () => (chance(0.3) ? pick(coding, length)() : pick(...OTHERS) + end())))
    fields.splice(int(fields.length + 1), 0, more);
  const method = rarely(
    pick("POST", "POST", "GET", "HEAD", "DELETE"),
    "OPTIONS",
    "TRACE",
    "CONNECT",
    "PRI",
    "post",
    "X",
  );
  const target = rarely("/" + k, "*", "http://x/y", "ftp://x/y", "x:1", "/a b", "/a\tb", "");
  const version = rarely(
    pick("HTTP/1.1", "HTTP/1.1", "HTTP/1.1", "HTTP/1.0"),
    "HTTP/0.9",
    "HTTP/2.0",
    "HTTP/1.10",
    "RTSP/1.0",
    "ICE/1.0",
    "http/1.1",
    "",
  );
  const whole = raw(
    rarely("", "\r\n", "\n", "\r"),
    method,
    gap(" "),
    target,
    gap(" "),
    version,
    end(),
    ...fields,
    end(),
    body,
  );
  return chance(0.05) ? damage(whole, SPACES) : whole;
}
main(async () => {
  const [side, manner, seen] = [pick("node", "bun", "bun"), pick("reads", "reads", "answers", "waits"), []];
  // Whether a handler is called before a fault of the body is found is free. So one that does not read only counts what follows.
  async function handle(method, url, read) {
    const entry = [method, url.replace(/^http:\/\/[^/]*/, "")];
    const at = seen.push(undefined) - 1;
    if (manner === "waits") await turn();
    if (manner !== "reads" || !/POST|DELETE/.test(method)) seen[at] = /inner|last/.test(url) && entry;
    else await read().then(body => (seen[at] = [...entry, body]), nothing);
  }
  const server =
    side === "bun"
      ? Bun.serve({
          port: 0,
          hostname: "127.0.0.1",
          fetch(req) {
            const done = handle(req.method, req.url, () => req.text());
            return manner === "answers" ? new Response("a") : done.then(() => new Response("a"));
          },
        })
      : http.createServer((req, res) => {
          const done = handle(req.method, req.url, async () => (await Array.fromAsync(req)).join(""));
          manner === "answers" ? res.end("a") : done.then(() => res.end("a"));
        });
  if (side === "node") await once(server.listen(0, "127.0.0.1"), "listening");
  const socket = net.connect({
    port: server.port ?? server.address().port,
    host: "127.0.0.1",
    noDelay: true,
    allowHalfOpen: true,
  });
  await once(socket.on("error", nothing).resume(), "connect");
  const messages = [...Array.from(steps(1 + int(2)), request), raw(INNER.replace("inner", "last"))];
  const list = chance(0.3) ? messages : pieces(raw(...messages), int(3));
  log(
    ">" + side,
    manner,
    ...list.map(b => b.toString("latin1").replace(/(a:\r\n){9,}/g, all => "<" + all.length / 4 + " fields>")),
  );
  for (const b of list) (socket.write(b), await quiet(() => socket.bytesRead + seen.length, 2));
  for (const entry of seen) if (entry) log(side, ...entry);
  // A port in TIME_WAIT would be lost for a minute.
  socket.destroyed || socket.resetAndDestroy();
  side === "bun"
    ? await server.stop(true)
    : (server.closeAllConnections(), await new Promise(resolve => server.close(resolve)));
});
