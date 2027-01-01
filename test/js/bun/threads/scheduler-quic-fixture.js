// An endpoint offers a packet that it cannot match to its siblings, and lets them handle their events.
import { createPrivateKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { connect, listen } from "node:quic";

const read = name => readFileSync(new URL(`../../node/test/fixtures/keys/agent1-${name}.pem`, import.meta.url));
const serve = () =>
  listen(session => session.closed.catch(() => {}), {
    sni: { "*": { keys: [createPrivateKey(read("key"))], certs: [read("cert")] } },
    alpn: ["test"],
  });

async function receiveStrayPacket() {
  const endpoint = await serve();
  const socket = await Bun.udpSocket({ hostname: "127.0.0.1" });
  socket.send(Buffer.alloc(100, 0x41), endpoint.address.port, "127.0.0.1");
  for (const deadline = Date.now() + 4000; !endpoint.stats.packetsReceived; await Bun.sleep(1)) {
    if (Date.now() > deadline) throw new Error("The packet did not arrive");
  }
  socket.close();
  endpoint.destroy();
}

await new Thread(async () => {
  const server = await serve();
  const client = await connect(server.address, { alpn: "test", verifyPeer: "manual" });
  await client.opened;
  await new Promise(setImmediate);
  const closed = client.close();
  new Thread(receiveStrayPacket).join();
  console.log("closed while blocked:", client.destroyed);
  await closed;
  server.destroy();
}).asyncJoin();
