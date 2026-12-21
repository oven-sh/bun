// Bun.serve(), node:http and WebSocket servers, each with a client in the same process.
import { createServer } from "node:http";

const hostname = "127.0.0.1";
const rounds = 2000;

async function fetchFrom(port) {
  for (let i = 0; i < rounds; i++) await (await fetch(`http://${hostname}:${port}/${i}`)).text();
}

const web = Bun.serve({ port: 0, hostname, fetch: request => new Response(`${request.method} ${request.url}`) });
await fetchFrom(web.port);
web.stop(true);

const node = createServer((request, response) => {
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify({ url: request.url, agent: request.headers["user-agent"] }));
});
await new Promise(resolve => node.listen(0, hostname, resolve));
await fetchFrom(node.address().port);
node.closeAllConnections();
node.close();

const sockets = Bun.serve({
  port: 0,
  hostname,
  fetch: (request, server) => (server.upgrade(request) ? undefined : new Response("expected a WebSocket")),
  websocket: { message: (socket, text) => void socket.send(text) },
});
const client = new WebSocket(`ws://${hostname}:${sockets.port}`);
await new Promise((resolve, reject) => {
  let left = rounds;
  client.onopen = () => client.send("hello");
  client.onmessage = () => (--left ? client.send("hello") : resolve());
  client.onerror = () => reject(new Error("the WebSocket failed"));
});
client.close();
sockets.stop(true);
