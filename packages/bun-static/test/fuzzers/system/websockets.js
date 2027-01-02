// The WebSocket client, against a server that sends any handshake and any frames.

import { createHash } from "node:crypto";
import {
  bytes,
  call,
  chance,
  cut,
  damage,
  data,
  int,
  junk,
  log,
  main,
  odd,
  one,
  pick,
  pieces,
  rarely,
  steps,
  text,
  times,
} from "./kit.js";
import { listen, quiet, raw, send } from "./wire.js";

function frame(code, payload, isLast = true) {
  const [n, head] = [payload.length, Buffer.alloc(10)];
  const width = n > 65535 ? 8 : n > 125 ? 2 : chance(0.03) ? pick(2, 8) : 0;
  [head[0], head[1]] = [
    (isLast << 7) | code | (chance(0.05) ? pick(16, 32, 64) : 0),
    width === 8 ? 127 : width ? 126 : n,
  ];
  width === 8 ? head.writeUInt32BE(n, 6) : head.writeUInt16BE(n, 2);
  return raw(head.subarray(0, 2 + width), payload);
}
const frames = () =>
  one([
    () => frame(1, rarely(Buffer.from(text()), bytes())),
    () => frame(2, bytes()),
    (code = 1 + int(2)) =>
      raw(
        ...pieces(Buffer.from(text())).map((b, k, all) =>
          raw(frame(k ? rarely(0, 1) : code, b, k === all.length - 1), rarely("", frame(9, raw("p")))),
        ),
      ),
    () => frame(rarely(pick(9, 10), 0, 3, 11), bytes(rarely(int(9), 126)), !chance(0.05)),
    (code = pick(1000, 1001, 1005, 1006, 1011, 1014, 1015, 999, 2999, 3000, 4999, 5000)) =>
      frame(8, rarely(raw(Buffer.from([code >> 8, code]), rarely("why", "", "\xff")), raw(), raw("x"))),
  ]);
let port, accept;
main(async () => {
  port ??= await listen(socket => accept(socket), "A");
  const seen = [];
  let [peer, wire, count] = [undefined, raw(), 0];
  const protocols = rarely(undefined, "a", ["a", "b"], []);
  const fields = [
    rarely("Upgrade: websocket", "upgrade:  WebSocket ", "Upgrade: x", "X: y"),
    rarely("Connection: Upgrade", "Connection: keep-alive, upgrade", "Connection: close"),
    rarely("Sec-WebSocket-Accept: @", "Sec-WebSocket-Accept: x", "Sec-WebSocket-Accept: @\r\nSec-WebSocket-Accept: x"),
    protocols?.length
      ? rarely("Sec-WebSocket-Protocol: a", "X: y", "Sec-WebSocket-Protocol: a, b")
      : rarely("X: y", "Sec-WebSocket-Protocol: a", "Sec-WebSocket-Version: 8", "Sec-WebSocket-Extensions: x"),
  ];
  const head = raw(
    `HTTP/1.${chance(0.03) ? pick("0 101 S", "1 200 OK", "1 101") : "1 101 S"}\r\n${fields.join("\r\n")}\r\n\r\n`,
  );
  const [answer, early] = [
    (chance(0.08) ? damage(head, ["\n", " ", "\0", ":"]) : head).toString("latin1"),
    chance(0.2) ? frames() : raw(),
  ];
  log(">handshake", protocols, answer, early);
  const { promise, resolve } = Promise.withResolvers();
  accept = socket =>
    (peer = socket)
      .on("end", () => count++)
      .once("data", b => {
        const key = createHash("sha1")
          .update(/Key: (.*)/i.exec(b)[1] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
          .digest("base64");
        socket.on("data", b => (count++, (wire = raw(wire, b)))).write(raw(answer.replaceAll("@", key), early));
        resolve(
          log(
            "request",
            `${b}`
              .replace(/Sec-WebSocket-(Key|Extensions).*\r\n/gi, "")
              .toLowerCase()
              .split("\r\n")
              .sort()
              .join("|"),
          ),
        );
      });
  const ws = new WebSocket(
    `ws://${odd("", "u:p@")}127.0.0.1:${port}${rarely("", "/a b?é")}`,
    rarely(protocols, { protocols, headers: { "X-A": " 1", "Origin": "h" } }),
  );
  for (const type of ["open", "message", "error", "close", "ping", "pong"])
    ws.addEventListener(
      type,
      e => (count++, seen.push([`${type} ${e.reason ?? ""}`, ws.readyState, ws.protocol, e.data, e.code, e.wasClean])),
    );
  async function report() {
    await quiet(() => count, 3);
    for (const entry of seen.splice(0)) log(...entry);
    while (wire.length >= 6) {
      const short = wire[1] & 127;
      const [n, at] =
        short === 127 ? [wire.readUInt32BE(6), 14] : short === 126 ? [wire.readUInt16BE(2), 8] : [short, 6];
      log(
        "sent",
        wire[0],
        wire[1],
        wire.subarray(at, at + n).map((x, k) => x ^ wire[at - 4 + (k & 3)]),
      );
      wire = wire.subarray(at + n);
    }
  }
  await promise;
  await report();
  const receive = (b = raw(...times(1 + int(2), frames)), list = pieces(rarely(b, damage(b)))) => (
    log(">frames", ...list),
    send(peer, list)
  );
  for (const _ of steps(5)) {
    if (ws.readyState === 3 && chance(0.8)) continue;
    await one([
      receive,
      receive,
      receive,
      () => call("send", x => ws.send(x), junk(rarely(data(), new Blob(["b"]), new ArrayBuffer(2)))),
      (key = pick("ping", "pong")) => call(key, (...a) => ws[key](...a), ...cut(0, pick("p", bytes(odd(3, 200))))),
      () =>
        call("binaryType", t => ((ws.binaryType = t), ws.binaryType), junk(pick("arraybuffer", "nodebuffer", "blob"))),
      () =>
        chance(0.5) &&
        call(
          "close",
          (...a) => (ws.close(...a), ws.readyState),
          ...cut(0, odd(pick(1000, 3000, 1001), 1005, 5000), odd("é", "x".repeat(124))),
        ),
      () =>
        chance(0.4) &&
        (chance(0.5) ? call("terminate", () => (ws.terminate(), ws.readyState)) : (log(">end"), void peer.end())),
    ]);
    await report();
  }
  (ws.terminate(), peer.destroy());
});
