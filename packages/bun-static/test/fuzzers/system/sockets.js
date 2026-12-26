// Both ends of a connection over TCP, a Unix socket or TLS, under any sequence of calls.

import { once } from "node:events";
import net from "node:net";
import tls from "node:tls";
import { other, root } from "../../system/peers/network.json";
import { bytes, chance, cut, encoding, int, junk, log, main, pick, rarely, some, steps, text } from "./kit.js";
import { listen, quiet, secured } from "./wire.js";

let front, onSecured;
main(async seed => {
  front ??= await secured(await listen(socket => onSecured(socket), "A", { allowHalfOpen: true }));
  const kind = pick("tcp", "tcp", "unix", "tls", "wrapped");
  const [ends, seen, got] = [[], [[], []], [[], []]];
  let count = 0;
  const noter =
    (k, label) =>
    (...args) => (count++, seen[k].push([label, ...args.map(x => (x instanceof Error ? x.code : x))]));
  function adopt(k, socket) {
    ends[k] = socket.on("data", b => (count++, got[k].push(Buffer.from(b))));
    for (const event of ["connect", "secureConnect", "end", "finish", "close", "error"])
      socket.on(event, noter(k, event));
  }
  const [ours, theirs] = [
    some({ allowHalfOpen: true, highWaterMark: 9, keepAlive: true }),
    some({ allowHalfOpen: true, pauseOnConnect: chance(0.3) }),
  ];
  const security = some(
    {
      servername: pick("localhost", "wrong", "LOCALHOST."),
      rejectUnauthorized: false,
      ALPNProtocols: pick(["two"], ["nope"]),
      maxVersion: "TLSv1.2",
      minVersion: "TLSv1.3",
      checkServerIdentity: pick(
        () => {},
        () => new Error("refused"),
      ),
    },
    0.15,
  );
  const ca = rarely(root, other, [other, Buffer.from(root)], undefined, "", []);
  const isSecure = kind === "tls" || kind === "wrapped";
  log(">connect", kind, ours, isSecure ? [security, ca === root] : theirs);
  const server = net.createServer({ ...theirs, noDelay: true }, (onSecured = socket => adopt(1, socket)));
  await once(kind === "unix" ? server.listen(`s${seed}`) : server.listen(0, "127.0.0.1"), "listening");
  const place = {
    ...ours,
    noDelay: true,
    ...(kind === "unix"
      ? { path: `s${seed}` }
      : { host: pick("127.0.0.1", "localhost"), family: 4, port: isSecure ? front : server.address().port }),
  };
  adopt(
    0,
    !isSecure
      ? net.connect(place)
      : tls.connect({
          ...place,
          ...security,
          ca,
          ...(kind === "wrapped" && { socket: net.connect(place).on("error", () => {}) }),
        }),
  );
  const started = new Promise(resolve =>
    ends[0].once(isSecure ? "secureConnect" : "connect", resolve).once("close", resolve),
  );
  async function report() {
    await started;
    await quiet(() => count, isSecure ? 6 : 3);
    for (const k of [0, 1]) {
      // Behind TLS, the other end only shows what the terminator makes of it.
      for (const [label, ...args] of seen[k].splice(0))
        if (!k || !isSecure) log(`${isSecure ? "tls" : kind} ${label} ${args}`, k);
      if (got[k].length) log("data", k, Buffer.concat(got[k].splice(0)));
    }
  }
  if (chance(0.7)) await report();
  for (const _ of steps(7)) {
    const k = int(2);
    const [key, ...args] = pick(
      ["write", junk(bytes(int(3000))), noter(k, "written")],
      ["write", text(int(99)), encoding()],
      ["write", bytes()],
      ["end", ...cut(0, "bye")],
      [pick("pause", "resume")],
      [pick("cork", "uncork", "ref")],
      [pick("destroy", "destroySoon", kind === "tcp" ? "resetAndDestroy" : "end")],
      ["state"],
    );
    const s = ends[k];
    if (!s) continue;
    log(`>${key}`, k, ...args);
    try {
      if (key !== "state") s[key](...args);
      else if (!k || !isSecure)
        log(
          "state",
          s.readyState,
          s.pending,
          s.bytesWritten,
          s.remoteAddress,
          s.remoteFamily,
          s.localAddress,
          s.authorized,
          s.authorizationError,
          s.alpnProtocol,
          s.getProtocol?.(),
          s.getCipher?.(),
          s.getPeerCertificate?.()?.fingerprint,
        );
    } catch (error) {
      log(`${key} throws`, error);
    }
    if (isSecure || chance(0.7)) await report();
  }
  await report();
  onSecured = socket => socket.destroy();
  for (const s of ends) s.destroy();
  await new Promise(resolve => server.close(resolve));
});
