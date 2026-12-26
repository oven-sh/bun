// Bun.SQL and Bun.RedisClient against a server whose TLS goes wrong.
import { RedisClient, SQL } from "bun";
import { AsyncLocalStorage } from "node:async_hooks";
import { once } from "node:events";
import { connect, createServer } from "node:net";
import { createServer as createSecureServer } from "node:tls";
import { root as ca, key, leaf, middle } from "../system/peers/network.json";

const cert = leaf + middle;
const hex = text => Buffer.from(text.replaceAll(" ", ""), "hex");
const packet = (sequence, bytes) => Buffer.concat([Buffer.of(bytes.length, 0, 0, sequence), bytes]);
const GREETING = Buffer.from(
  `\n8.0.0\0\x01\0\0\0abcdefgh\0\xff\xff!\x02\0\x0f\0\x15${"\0".repeat(10)}abcdefghijkl\0mysql_native_password\0`,
  "latin1",
);
const BAD_RECORD = hex("17 0303 0020" + "00".repeat(32));
const READY = "5a 00000005 49";
const MESSAGE = ">3\r\n+message\r\n+channel\r\n+text\r\n";
const ANSWERS = {
  postgres: (bytes, isLogin) => hex((isLogin ? "52 00000008 00000000" : "43 00000007 4f4b00") + READY),
  mysql: bytes => packet(bytes[3] + 1, hex("00 00 00 0200 0000")),
  redis: bytes =>
    bytes.includes("SUBSCRIBE") ? ">3\r\n+subscribe\r\n+channel\r\n:1\r\n" + MESSAGE + MESSAGE : "+OK\r\n",
};

let attempt;
const listen = async server => (await once(server.listen(0, "127.0.0.1"), "listening"), server.address().port);
function answer(socket) {
  const own = attempt;
  socket.on("error", () => {});
  socket.on("data", bytes => {
    const isLogin = !own.hasLogin;
    own.hasLogin = true;
    if (own.fault === (isLogin ? "bad record at login" : "bad record later")) own.socket.write(BAD_RECORD);
    else socket.write(ANSWERS[own.kind](bytes, isLogin));
  });
}
const usual = await listen(createSecureServer({ cert, key }, answer));
const demanding = await listen(createSecureServer({ ca, cert, key, requestCert: true }, answer));
const port = await listen(
  createServer(socket => {
    const { kind, fault } = attempt;
    attempt.socket = socket.on("error", () => {});
    // So much comes before the handshake.
    let [left, inner] = [{ postgres: 8, mysql: 36, redis: 0 }[kind]];
    if (kind === "mysql") socket.write(packet(0, GREETING));
    socket.on("data", bytes => {
      if (left && kind === "postgres") socket.write("S");
      [bytes, left] = [bytes.subarray(left), Math.max(left - bytes.length, 0)];
      if (!bytes.length) return;
      if (fault === "reset") return socket.resetAndDestroy();
      if (fault === "end") return socket.end();
      if (!inner) {
        inner = connect(fault === "wants a certificate" ? demanding : usual, "127.0.0.1").on("error", () => {});
        attempt.closed = new Promise(resolve => inner.on("close", resolve));
        inner.on("data", bytes => socket.write(bytes));
        socket.on("close", () => inner.end());
      }
      inner.write(bytes);
    });
  }),
);

const trusting = { ca, serverName: "localhost" };
const redisWith = tls => new RedisClient(`rediss://u:p@127.0.0.1:${port}`, { tls, maxRetries: 0 });
for (const kind of Object.keys(ANSWERS))
  for (const [fault, tls = trusting] of [
    ["none"],
    ["not trusted", { serverName: "localhost" }],
    ["another name", { ca, serverName: "wrong.invalid" }],
    ["refused by the program", { ...trusting, checkServerIdentity: () => new Error("no") }],
    ["reset"],
    ["end"],
    ["wants a certificate"],
    ["bad record at login"],
    ["bad record later"],
  ]) {
    attempt = { kind, fault, hasLogin: false };
    const url = `${kind}://u:p@127.0.0.1:${port}/d?sslmode=verify-full`;
    const client = kind === "redis" ? redisWith(tls) : new SQL(url, { tls, max: 1, connectionTimeout: 0 });
    const outcome = await (kind === "redis" ? client.get("a") : client.unsafe("a")).then(
      () => "answered",
      error => `${error.code} ${error.message}`,
    );
    await client.close({ timeout: 0 });
    await attempt.closed;
    console.log(kind, fault, outcome, attempt.hasLogin);
    if (tls !== trusting && attempt.hasLogin) throw new Error("the login was sent");
  }

attempt = { kind: "redis" };
const [storage, seen] = [new AsyncLocalStorage(), []];
await new Promise(resolve =>
  redisWith(trusting).subscribe("channel", () => {
    if (seen.push(storage.getStore()) === 2) resolve();
    storage.enterWith("of an earlier message");
  }),
);
console.log(seen);
process.exit();
