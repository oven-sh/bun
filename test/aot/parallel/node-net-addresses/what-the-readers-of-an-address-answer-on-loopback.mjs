// The address readers of node:http, node:net and node:dgram on loopback: whether a second call answers with a new object, what follows a second listen(), a path for a server on a path, nothing for a socket with no address.
import http from "node:http";
import net from "node:net";
import dgram from "node:dgram";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";

const shown = value => JSON.stringify(value)?.replace(/"port":\d+/g, '"port":<port>');
{
  const server = http.createServer((req, res) => res.end("ok"));
  console.log("http before listen:", shown(server.address()));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const first = server.address();
  const second = server.address();
  console.log("http:", shown(first), first !== second);
  first.address = "changed";
  console.log("http after a store:", shown(server.address()));
  server.close();
  await once(server, "close");
  console.log("http closed:", shown(server.address()));
  server.listen(0, "0.0.0.0");
  await once(server, "listening");
  console.log("http listening again:", shown(server.address()), server.address() !== first);
  server.close();
  await once(server, "close");
}
{
  const folder = mkdtempSync(join(tmpdir(), "addresses-"));
  const path = join(folder, "s.sock");
  const server = http.createServer((req, res) => {
    const { remoteAddress = null, remoteFamily = null, remotePort = null, localAddress = null } = req.socket;
    res.end(JSON.stringify([remoteAddress, remoteFamily, remotePort, localAddress]));
  });
  server.listen(path);
  await once(server, "listening");
  console.log("http on a path:", typeof server.address(), server.address() === path);
  const answer = await new Promise((resolve, reject) =>
    http
      .get({ socketPath: path, path: "/" }, res => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", chunk => (text += chunk));
        res.on("end", () => resolve(text));
      })
      .on("error", reject),
  );
  console.log("http on a path, the peer:", answer);
  server.close();
  await once(server, "close");
  rmSync(folder, { recursive: true, force: true });
}
{
  const server = net.createServer(socket => socket.end());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const first = server.address();
  const second = server.address();
  console.log("net:", shown(first), first !== second);
  const client = net.connect(first.port, "127.0.0.1");
  console.log("net dialing:", shown([client.remoteAddress ?? null, client.localAddress ?? null]));
  await once(client, "connect");
  const connected = [client.remoteAddress, client.remoteFamily, client.remotePort === first.port, client.localAddress];
  console.log("net connected:", ...connected, typeof client.localPort, shown(client.address()));
  client.resume();
  await once(client, "close");
  console.log("net closed:", client.remoteAddress, client.remoteFamily, client.remotePort === first.port);
  server.close();
  await once(server, "close");
}
{
  const socket = dgram.createSocket("udp4");
  socket.bind(0, "127.0.0.1");
  await once(socket, "listening");
  const first = socket.address();
  const second = socket.address();
  console.log("dgram:", shown(first), first !== second);
  try {
    socket.remoteAddress();
  } catch (error) {
    console.log("dgram without a peer:", error.code);
  }
  socket.close();
}
