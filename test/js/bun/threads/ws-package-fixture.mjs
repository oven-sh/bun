import { once } from "node:events";
import { WebSocket, WebSocketServer } from "ws";

const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
await once(server, "listening");
const client = new WebSocket(`ws://127.0.0.1:${server.address().port}`);
const [[socket]] = await Promise.all([once(server, "connection"), once(client, "open")]);

for (const thread of [socket, socket, client].map(ws => new Thread(() => ws.send("refused")))) {
  try {
    thread.join();
  } catch (error) {
    console.log(error.name);
  }
}

socket.send("sent");
console.log(String((await once(client, "message"))[0]));
client.close();
server.close();
