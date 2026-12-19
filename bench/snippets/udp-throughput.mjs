// UDP throughput over loopback, with both ends in one process.
//   bun udp-throughput.mjs [scenario,...] [datagram size,...]
import { createSocket } from "node:dgram";
import { once } from "node:events";

const PASSES = 4;
const PASS_MS = 250;
const HOST = "127.0.0.1";

async function dgram(onMessage, { connected = false, echo = false }, send) {
  const server = createSocket("udp4", echo ? (data, from) => server.send(data, from.port, from.address) : onMessage);
  const client = createSocket("udp4", onMessage);
  await once(server.bind(0, HOST), "listening");
  await once(client.bind(0, HOST), "listening");
  const { port } = server.address();
  if (connected) await new Promise(resolve => client.connect(port, HOST, resolve));
  return {
    sockets: [server, client],
    send(count) {
      for (let i = 0; i < count; i++) send(client, port);
    },
  };
}

async function native(data, send) {
  const server = await Bun.udpSocket({ hostname: HOST, socket: { data } });
  const client = await Bun.udpSocket({ hostname: HOST });
  return { sockets: [server, client], send: count => send(client, server.port, count) };
}

const scenarios = {
  send: (received, data) => dgram(received, {}, (client, port) => client.send(data, port, HOST)),
  connected: (received, data) => dgram(received, { connected: true }, client => client.send(data)),
  string(received, data) {
    const text = data.toString();
    return dgram(received, {}, (client, port) => client.send(text, port, HOST));
  },
  echo: (received, data) => dgram(received, { echo: true }, (client, port) => client.send(data, port, HOST)),
  // One datagram in flight.
  pingpong: (received, data) => scenarios.echo(received, data),
};

if (typeof Bun !== "undefined") {
  scenarios["bun-send"] = (received, data) =>
    native(received, (client, port, count) => {
      for (let i = 0; i < count; i++) client.send(data, port, HOST);
    });
  scenarios["bun-sendMany"] = (received, data) =>
    native(received, (client, port, count) => {
      const packets = [];
      for (let i = 0; i < count; i++) packets.push(data, port, HOST);
      client.sendMany(packets);
    });
}

async function pass(name, size) {
  // Few enough for the receive buffer, so that none is dropped.
  const burst = name === "pingpong" ? 1 : Math.min(32, Math.ceil(32768 / size));
  const done = Promise.withResolvers();
  let received = 0;
  function onMessage() {
    if (++received % burst !== 0) return;
    if (performance.now() - start > PASS_MS) done.resolve();
    else send(burst);
  }
  const { sockets, send } = await scenarios[name](onMessage, Buffer.alloc(size, "x"));
  const lost = setTimeout(done.reject, PASS_MS * 20, new Error("A datagram was lost"));
  const start = performance.now();
  send(burst);
  await done.promise;
  const seconds = (performance.now() - start) / 1000;
  clearTimeout(lost);
  for (const socket of sockets) socket.close();
  return received / seconds;
}

const [names = Object.keys(scenarios).join(), sizes = "64,1200,8192"] = process.argv.slice(2);
for (const name of names.split(",")) {
  for (const size of sizes.split(",")) {
    let best = 0;
    for (let i = 0; i < PASSES; i++) best = Math.max(best, await pass(name, Number(size)));
    const rss = (process.memoryUsage.rss() / 2 ** 20).toFixed(0);
    console.log(`${name.padEnd(12)} ${size.padStart(5)} B ${best.toFixed(0).padStart(7)} datagrams/s ${rss} MiB RSS`);
  }
}
