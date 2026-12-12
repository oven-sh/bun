// Where the host has a link-local address, each reader of node:net, node:http and node:dgram prints it with its zone. The program stops at a reader that does not.
import assert from "node:assert";
import dgram from "node:dgram";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import { once } from "node:events";

function findLinkLocal() {
  for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
    for (const { address, family, scopeid } of addresses ?? []) {
      if (family !== "IPv6" || !address.startsWith("fe80:")) continue;
      return `${address}%${process.platform === "win32" ? scopeid : name}`;
    }
  }
}
function bound(host) {
  return new Promise(resolve => {
    const socket = dgram.createSocket("udp6");
    socket.once("error", () => socket.close(() => resolve(undefined)));
    socket.bind(0, host, () => resolve(socket));
  });
}

const host = findLinkLocal();
const udp = host && (await bound(host));
if (!udp) {
  console.log("no link-local address to bind");
} else {
  assert.strictEqual(udp.address().address, host);
  udp.close();

  const server = net.createServer();
  server.listen(0, host);
  await once(server, "listening");
  assert.strictEqual(server.address().address, host);
  const connection = once(server, "connection");
  const client = net.connect(server.address().port, host);
  await once(client, "connect");
  const [accepted] = await connection;
  assert.deepStrictEqual(
    [client.remoteAddress, client.localAddress, accepted.remoteAddress, accepted.localAddress],
    [host, host, host, host],
  );
  client.destroy();
  accepted.destroy();
  server.close();

  const web = http.createServer((req, res) => res.end(req.socket.remoteAddress));
  web.listen(0, host);
  await once(web, "listening");
  assert.strictEqual(web.address().address, host);
  const [response] = await once(http.get({ host, port: web.address().port, agent: false }), "response");
  let peer = "";
  for await (const chunk of response) peer += chunk;
  assert.strictEqual(peer, host);
  web.close();
  console.log("every reader prints the zone");
}
