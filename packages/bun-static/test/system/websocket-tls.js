import { spawn } from "node:child_process";
import { crc32 } from "node:zlib";
import { checkpoint, log } from "./common.js";
import { key, leaf, middle, other, root } from "./peers/network.json";

const peer = spawn(process.env.PLAIN_BUN, [`${process.env.PEERS}/secure-websocket.js`], {
  stdio: ["ignore", "pipe", "inherit"],
});
const [scripted, plain, silent, ...echoes] = JSON.parse(
  await new Promise(resolve => peer.stdout.once("data", resolve)),
);
function talk(port, options, start, host = "localhost") {
  const [socket, seen] = [new WebSocket(`wss://${host}:${port}/a?b`, { tls: { ca: root }, ...options }), []];
  socket.onopen = () => (seen.push(socket.extensions), start?.(socket));
  socket.onerror = e => seen.push([e.message.replace(/:\d+/, ""), e.error.code]);
  socket.onmessage = ({ data }) =>
    seen.push(data.length < 99 ? `${data}` : [data.constructor.name, data.length, crc32(data)]);
  return new Promise(resolve => (socket.onclose = e => resolve(log(...seen, e.code, e.reason, e.wasClean))));
}

// None of these may get as far as a request. The server says later how many did.
const headers = { authorization: "secret" };
for (const tls of [
  undefined,
  {},
  { ca: other },
  { ca: other, checkServerIdentity() {} },
  { ca: root, checkServerIdentity: () => new Error("refused") },
  {
    ca: root,
    serverName: "b.test",
    checkServerIdentity: (name, { subjectaltname }) => console.log(name, subjectaltname),
  },
  { ca: root, serverName: "b.test" },
  { ca: root, servername: "c.b.a.test" },
  { ca: root, serverName: "127.0.0.2" },
])
  await talk(scripted, { tls, headers });
await talk(scripted, { headers }, undefined, "a.localhost");
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
await talk(scripted, { tls: { rejectUnauthorized: true }, headers });
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "1";
for (const port of [plain, silent, 1]) await talk(port, { headers });

await talk(scripted, {}, undefined, "127.0.0.1");
await talk(scripted, { tls: { ca: root, serverName: "b.a.test", key, cert: leaf + middle } });
const script = (terms, frames) => talk(scripted, { headers: { "x-terms": terms, "x-frames": frames + "8800" } });
// The examples of RFC 7692.
const [hello, again] = ["c107f248cdc9c90700", "c105f200110000"];
for (const terms of [
  "",
  ";",
  "; a",
  ", a",
  "x",
  " ;client_no_context_takeover; server_no_context_takeover",
  "; client_no_context_takeover=9",
  "; client_max_window_bits",
  '; client_max_window_bits="8"; server_max_window_bits=15',
  "; server_max_window_bits=8",
  "; server_max_window_bits=7",
  "; server_max_window_bits=09",
  "; server_max_window_bits=9; server_max_window_bits=9",
])
  await script("permessage-deflate" + terms, hello + again);
await script("", hello);
for (const frames of [
  "4103f248cd89008004c9c90700",
  "c10b000500faff48656c6c6f00",
  "c108f348cdc9c9070000",
  "c10df24805000000ffffcac9c90700",
  "c10100",
  "c10101",
  "c100",
  "c101ff",
  "c103fa0f00",
  "c900",
  "c300",
  "4101f2c00100",
  "4101f2c10100",
])
  await script("permessage-deflate", frames + hello);

const noise = size => Uint8Array.from({ length: size }, (_, n) => Math.imul(n * n, 2654435761) >>> 24);
const messages = [
  "",
  "é",
  ...[859, 860, 32768, 65536, 300000].flatMap(size => ["a".repeat(size), noise(size), noise(size)]),
  new Blob(["blob"]),
  "end",
];
for (const port of echoes) await talk(port, {}, socket => messages.forEach(x => socket.send(x)));
await talk(echoes[1], {}, socket => socket.send("bomb"));
await talk(echoes[1], {}, socket => socket.close(3000, "done"));
await talk(echoes[1], {}, socket => socket.terminate());
await talk(echoes[2], {}, socket => {
  checkpoint();
  if (process.env.ENGINE_AT) socket.send(new File(["a file"], "name"));
  messages.forEach(x => socket.send(x));
});
peer.kill();
