import dgram from "node:dgram";
import dns from "node:dns";
import { once } from "node:events";
import { checkpoint, log } from "./common.js";

const shown = error => [error.name, error.message.replace(/:\d+/, ""), { ...error, port: 0 }];
async function attempt(f) {
  try {
    log(JSON.stringify(await f(), (_, x) => (x instanceof ArrayBuffer ? [...new Uint8Array(x)] : (x ?? "nothing"))));
  } catch (error) {
    log(shown(error));
  }
}

// Bun.udpSocket

let arrived;
const arrival = () => new Promise(resolve => (arrived = resolve));
for (const binaryType of [undefined, "uint8array", "arraybuffer"]) {
  const server = await Bun.udpSocket({
    hostname: "127.0.0.1",
    binaryType,
    socket: {
      data(socket, data, port, address, flags) {
        log(this === socket, data.constructor.name, data.byteLength, port === client.port, address, flags);
        if (!data.byteLength) throw new Error("empty");
        log(socket.sendMany([data, port, address, "é", port, address]));
      },
      error: error => arrived(error.message),
    },
  });
  const client = await Bun.udpSocket({
    connect: { hostname: "127.0.0.1", port: server.port },
    socket: { data: (_, data) => arrived(data.length), error: error => arrived(shown(error)) },
  });
  log(
    `${server}`,
    server.binaryType,
    client.hostname,
    client.address.family,
    client.remoteAddress.address,
    server.remoteAddress,
  );
  log(client.send(new Uint16Array(30_000)), await arrival(), await arrival(), client.send(""), await arrival());
  if (!binaryType) {
    checkpoint();
    log(Reflect.ownKeys(Object.getPrototypeOf(server)).map(String).sort());
    for (const f of [
      () => client.send("a", 1, "127.0.0.1"),
      () => client.send(Buffer.alloc(70_000)),
      () => client.send(1),
      () => server.send("a", 0, "127.0.0.1"),
      () => server.send("a", 1, "nowhere"),
      () => server.sendMany(["a"]),
      () => server.sendMany("a"),
      () => [server.setTTL(3.5), server.setBroadcast(1), server.setMulticastTTL(2), server.setMulticastLoopback(false)],
      () => [server.setMulticastInterface("nowhere"), server.setMulticastInterface("127.0.0.1")],
      () => [server.addMembership("239.1.2.3", "127.0.0.1"), server.dropMembership("239.1.2.3", "127.0.0.1")],
      () => server.addSourceSpecificMembership("127.0.0.1", "232.1.2.3", "127.0.0.1"),
      () => server.dropSourceSpecificMembership("::1", "232.1.2.3"),
      () => server.dropMembership("239.1.2.3", "127.0.0.1"),
      () => server.addMembership("nowhere"),
      () => server.setTTL(999),
      () => Bun.udpSocket({ hostname: "127.0.0.1", port: server.port }),
    ])
      await attempt(f);
  }
  server.reload({ socket: { data: () => arrived("reloaded") } });
  log(client.send("a"), await arrival(), server.close(), server.closed, server.fd);
  log(client.send("a"), await arrival(), client.close());
  await attempt(() => client.send("a"));
  await attempt(() => client.setTTL(1));
}

// A name server on node:dgram

const [short, long] = [n => [n >> 8, n], n => [0, 0, ...short(n)]];
const text = x => [Buffer.byteLength(x), ...Buffer.from(x)];
const name = x => [...x.split(".").flatMap(text), 0];
const RECORDS = [
  [1, [10, 0, 0, 1]],
  [1, [10, 0, 0, 2]],
  [28, [32, 1, ...Array(13).fill(0), 9]],
  [2, name("ns.test")],
  [6, [name("ns.test"), name("admin.test"), [1, 2, 3, 4, 5].map(long)]],
  [12, name("pointer.test")],
  [15, [short(10), name("mail.test")]],
  [16, [text("café"), text("")]],
  [33, [short(1), short(2), short(443), name("service.test")]],
  [35, [short(1), short(2), text("S"), text("SIP"), text("!é!"), name("other.test")]],
  [52, [3, 1, 1, 7, 8, 9]],
  [257, [128, text("issue"), [...Buffer.from("é.test")]]],
];
const server = dgram.createSocket("udp4", (query, { port, address }) => {
  const end = query.indexOf(0, 12) + 5;
  const asked = query.readUInt16BE(end - 4);
  if (query.includes("silent")) return;
  const code = query.includes("missing") ? 3 : query.includes("broken") ? 2 : 0;
  const records = asked === 5 ? [[5, name("alias.test")]] : RECORDS.filter(([type]) => type === asked || asked === 255);
  const answers = (code || query.includes("empty") ? [] : records).map(([type, data]) => [
    0xc0,
    12,
    short(type),
    short(1),
    long(0),
    short(data.flat(2).length),
    data,
  ]);
  const head = [query[0], query[1], 0x81, 0x80 | code, short(1), short(answers.length), long(0)];
  server.send([Buffer.from(head.flat()), query.subarray(12, end), Buffer.from(answers.flat(4))], port, address);
});
await once(server.bind(0, "127.0.0.1"), "listening");
server.setRecvBufferSize(50_000);
log(server.getRecvBufferSize(), server instanceof dgram.Socket);
const second = dgram.createSocket("udp4");
await attempt(() => once(second.bind(server.address().port, "127.0.0.1"), "listening"));
await new Promise(resolve => second.connect(server.address().port, resolve));
log(second.remoteAddress().address, second.disconnect(), !second.close());

const servers = [`127.0.0.1:${server.address().port}`];
const resolver = new dns.promises.Resolver({ timeout: 250, tries: 1 });
resolver.setServers(["1.2.3.4", "1.2.3.4:54", "[::1]:54", "::2"]);
log(resolver.getServers(), resolver.setServers([]), resolver.getServers());
await attempt(() => resolver.resolve4("a.test"));
(resolver.setServers(servers), dns.setServers(servers));
for (const type of "A AAAA ANY CAA CNAME MX NAPTR NS PTR SOA SRV TLSA TXT".split(" ")) {
  await attempt(() => dns.promises.resolve("a.test", type));
  await attempt(() => Bun.dns.resolve("a.test", type));
}
const waiting = resolver.resolve4("silent.test");
await attempt(() => resolver.setServers([]));
checkpoint();
for (const f of [
  () => waiting,
  () => [resolver.resolveMx("silent.test"), resolver.cancel()][0],
  () => dns.promises.resolve6("bücher.test", { ttl: true }),
  ...["missing.test", "empty.test", "broken.test"].flatMap(name => [
    () => dns.promises.resolveTxt(name),
    () => Bun.dns.resolveMx(name),
  ]),
  () => dns.promises.reverse("10.0.0.1"),
  () => dns.promises.reverse("nowhere"),
  () => dns.promises.lookupService("127.0.0.1", 80),
  () => resolver.setLocalAddress("127.0.0.1", "127.0.0.2"),
  () => resolver.setLocalAddress("nowhere"),
  () => Bun.dns.reverse("10.0.0.1"),
  () => Bun.dns.lookupService("10.0.0.1", 80),
  ...["a.test", "missing.test", "empty.test", "a.localhost", "127.0.0.1"].map(
    name => () => Bun.dns.lookup(name, { family: 4 }),
  ),
  () => Bun.dns.lookup("::1", { family: "IPv4", backend: "libc" }),
  () => Bun.dns.prefetch("localhost"),
  () => Object.entries(Bun.dns).map(([key, x]) => [key, x.name ?? x, x.length]),
  () => `${Bun.dns.getServers()}` === `${servers}`,
])
  await attempt(f);
server.close();
