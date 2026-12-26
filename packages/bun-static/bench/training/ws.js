// Rooms over "ws".

import { once } from "node:events";
import { WebSocket, WebSocketServer } from "ws";

async function main() {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  server.on("connection", socket =>
    socket.on("message", (data, binary) => server.clients.forEach(other => other.send(binary ? data : `${data}`))),
  );
  await once(server, "listening");
  for (let round = 0; round < 100; round++) {
    const clients = [1, 2, 3].map(n => new WebSocket(`ws://127.0.0.1:${server.address().port}/room?user=${n}`));
    const all = event => Promise.all(clients.map(client => once(client, event)));
    await all("open");
    for (let n = 0; n < 40; n++) {
      clients[n % 3].send(n % 4 ? JSON.stringify({ round, n }) : Buffer.alloc(n * 20));
      if (n % 20 === 0) clients[0].ping();
      await all("message");
    }
    for (const client of clients) client.close(1000, "done");
    await all("close");
  }
  server.close();
}
await main();
