// A server with a block list closes a peer that the list names, and takes a peer that it does not name.
import net from "node:net";
import { once } from "node:events";

async function ask(host, blocked, family) {
  const blockList = new net.BlockList();
  blockList.addAddress(blocked, family);
  const events = [];
  const server = net.createServer({ blockList }, socket => {
    events.push(`connection ${socket.remoteAddress} ${socket.remoteFamily} ${typeof socket.remotePort}`);
    socket.end();
  });
  server.on("drop", () => events.push("drop"));
  server.listen(0, host);
  try {
    await once(server, "listening");
  } catch (error) {
    return `${host}: ${error.code}`;
  }
  const client = net.connect(server.address().port, host).resume();
  client.on("error", error => events.push("client " + error.code));
  await once(client, "close");
  server.close();
  await once(server, "close");
  return `${host} with ${blocked} blocked: ${events.join() || "nothing"}`;
}
console.log(await ask("127.0.0.1", "127.0.0.1", "ipv4"));
console.log(await ask("127.0.0.1", "127.0.0.2", "ipv4"));
console.log(await ask("::1", "::1", "ipv6"));
console.log(await ask("::1", "::2", "ipv6"));
