import { once } from "node:events";
import net from "node:net";
import tls from "node:tls";

const psk = Buffer.alloc(16, 1);
const options = { ciphers: "PSK-AES128-CBC-SHA", maxVersion: "TLSv1.2" };
const ignore = () => {};

async function connectedPair() {
  const server = net.createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const client = net.connect(server.address().port, "127.0.0.1").on("error", ignore);
  const [[accepted]] = await Promise.all([once(server, "connection"), once(client, "connect")]);
  server.close();
  return [client, accepted.on("error", ignore)];
}

async function readAtLeast(socket, length) {
  let bytes = Buffer.alloc(0);
  while (bytes.length < length(bytes)) {
    const chunk = socket.read();
    if (chunk) bytes = Buffer.concat([bytes, chunk]);
    else await once(socket, "readable");
  }
  return bytes;
}

const [socket, recorder] = await connectedPair();
const pskCallback = () => ({ psk, identity: "a" });
const recorded = tls.connect({ ...options, socket, ALPNProtocols: ["a"], pskCallback }).on("error", ignore);
const clientHello = await readAtLeast(recorder, bytes => 5 + (bytes.length < 5 ? 0 : bytes.readUInt16BE(3)));
recorded.destroy();
recorder.destroy();
const clientKeyExchange = Buffer.from([22, 3, 3, 0, 7, 16, 0, 0, 3, 0, 1, 97]);
const flights = Buffer.concat([clientHello, clientKeyExchange]);

// Both flights are buffered before the wrap, so the handshake's callbacks run inside the upgrade.
async function upgrade(whileUpgrading) {
  const [client, accepted] = await connectedPair();
  client.resume().write(flights);
  accepted.unshift(await readAtLeast(accepted, () => flights.length));
  const calls = [];
  const secure = new tls.TLSSocket(accepted, {
    ...options,
    isServer: true,
    ALPNCallback: () => (calls.push("alpn"), whileUpgrading(), "a"),
    pskCallback: () => void calls.push("psk"),
  });
  await new Promise(resolve => secure.on("error", resolve).on("close", resolve));
  secure.destroy();
  client.destroy();
  return calls.join();
}

const state = { secondIsInside: false, firstIsDone: false };
const signal = name => (Atomics.store(state, name, true), Atomics.notify(state, name));
const waitFor = name => Atomics.wait(state, name, false);

const alone = await upgrade(ignore);
let thread;
const first = await upgrade(() => {
  thread = new Thread(() => upgrade(() => (signal("secondIsInside"), waitFor("firstIsDone"))));
  waitFor("secondIsInside");
});
signal("firstIsDone");
console.log(JSON.stringify({ alone, first, second: await thread.asyncJoin() }));
