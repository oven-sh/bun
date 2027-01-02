import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { checkpoint, log } from "./common.js";

const LONG = Buffer.alloc(24_000_000, "long");
const directory = mkdtempSync(tmpdir() + "/endpoints-");
const store = new AsyncLocalStorage();
const shown = x => (x instanceof Error ? [x.message.replace(directory, ""), x.code, x.syscall, x.errno] : x);
const later = () => new Promise(resolve => setTimeout(resolve, 30));

/** Each side notes its events. The amount of input only shows when it closes. */
function side({ allowHalfOpen, pauseOnConnect, ...own }) {
  const [events, { promise, resolve }] = [[], Promise.withResolvers()];
  const socket = { ...own };
  let size = 0;
  for (const name of ["open", "close", "error", "data", ...(own.end ? ["end"] : [])])
    socket[name] = function (socket, x) {
      if (name === "data") size += x.byteLength;
      else
        events.push([
          name,
          this === socket,
          socket.readyState,
          socket.data,
          !!socket.listener,
          store.getStore(),
          shown(x),
        ]);
      if (name === "close") (events.push(size, socket.bytesWritten, socket.write("a"), socket.end()), resolve(events));
      const result = own[name]?.(socket, x);
      if (result !== undefined && !result.then) events.push(result);
    };
  return [{ socket, allowHalfOpen, pauseOnConnect, data: "data" }, promise];
}
async function converse(place, ofServer, ofClient) {
  const [[serving, served], [asking, asked]] = [side(ofServer), side(ofClient)];
  using listener = store.run("server", () => Bun.listen({ ...place, ...serving }));
  await store.run("client", () => Bun.connect({ ...place, port: listener.port, ...asking }));
  log(await served, await asked);
}

for (const place of [{ hostname: "127.0.0.1", port: 0 }, { unix: directory + "/socket" }]) {
  const ask = { open: s => s.write("question") };
  for (const [server, client] of [
    [{ data: (s, x) => s.end(x) }, ask],
    [
      { binaryType: "arraybuffer", data: (s, x) => [`${x}`, s.end(x, 1, 2)] },
      { ...ask, end() {} },
    ],
    [
      {},
      {
        open: s => [
          s.write("é"),
          s.write("6162", "hex"),
          s.write("abc", 1),
          s.write(new Int32Array(2)),
          s.write(),
          s.end(""),
        ],
      },
    ],
    [{ data: s => s.terminate() }, ask],
    [{ data: s => s.listener.stop(true) }, ask],
    [{ open: () => JSON.parse("{") }, {}],
    [{ data: () => JSON.parse("{"), error: s => s.close() }, ask],
    [{ allowHalfOpen: true, end: s => later().then(() => s.end("late")) }, { open: s => [s.shutdown(), s.write("a")] }],
    [{ end: s => s.write("last") }, { open: s => s.shutdown() }],
    [
      { open: s => [s.end(LONG), s.write("a"), s.writeQueueSize > 0] },
      { pauseOnConnect: true, open: s => later().then(() => s.resume()) },
    ],
    [{ open: s => s.end("short") }, { open: s => (s.pause(), later().then(() => s.resume())) }],
    [
      {
        open: s => void s.write(LONG),
        drain: s => (s.write(LONG, s.bytesWritten), s.bytesWritten === LONG.length && s.end()),
      },
      {},
    ],
    [
      { open: s => (checkpoint(), (s.data = "changed")), data: s => s.end() },
      { open: s => later().then(() => s.write("a")) },
    ],
  ])
    await converse(place, server, client);
  log(existsSync(directory + "/socket"));
}

const listener = Bun.listen({ hostname: "localhost", port: "0", data: 1, socket: { data: s => s.write("old") } });
const { port } = listener;
const answer = Promise.withResolvers();
const socket = await Bun.connect({ host: "localhost", port, socket: { data() {} } });
listener.reload({ socket: { data: s => s.write("new") } });
socket.reload({ socket: { binaryType: "uint8array", data: (_, x) => answer.resolve(`${x}`) } });
log(socket.write("a"), await answer.promise, listener.hostname, listener.unix, socket.remotePort === port);
log(socket.localAddress === socket.remoteAddress, socket.localFamily === socket.remoteFamily, socket.localPort > 0);
log(
  socket.setNoDelay(),
  socket.setKeepAlive(true, 5000),
  socket.setTypeOfService(16),
  socket.getTypeOfService(),
  socket.getCipher(),
);
for (const x of [listener, socket]) {
  const members = Object.entries(Object.getOwnPropertyDescriptors(Object.getPrototypeOf(x)));
  log(`${x}`, ...members.map(([key, { value, set, enumerable }]) => [key, value?.length, !!set, enumerable].join()));
}
const own = { hostname: socket.remoteAddress, port };
for (const place of [own, { unix: directory + "/missing/socket" }])
  await Promise.try(Bun.listen, { ...place, socket: { data() {} } }).catch(error =>
    log(shown(error), Object.keys(error)),
  );
log(listener.stop(), listener.data, listener.stop(true), listener.data, listener.fd, listener.port === port);

// If the listener had ::1, another process may have the same port at 127.0.0.1. The kernel never hands out port 1.
const unused = ["127.0.0.1", "localhost"].map(hostname => ({ hostname, port: 1 }));
for (const place of [own, ...unused, { unix: directory + "/socket" }])
  for (const connectError of [undefined, (s, error) => log(s.readyState, s.data, shown(error)), () => JSON.parse("{")])
    await Bun.connect({ ...place, data: 2, socket: { data() {}, connectError } }).catch(error => log(shown(error)));
rmSync(directory, { recursive: true });
