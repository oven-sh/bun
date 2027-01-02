// A reload keeps the options as they were read, even if it moves the server to the engine.
import { rmSync, writeFileSync } from "node:fs";
import { key, leaf } from "../system/peers/network.json";
import { attempt, serve, show } from "./common.js";

/** Only the engine takes routes with a prototype. */
const routes = { "/new": () => new Response("new") };
if (process.env.ENGINE_AT) Object.setPrototypeOf(routes, {});
{
  const perMessageDeflate = { compress: true, decompress: true };
  const websocket = { perMessageDeflate, maxPayloadLength: 20, message: peer => peer.send("first") };
  using server = serve({ websocket, fetch: (request, server) => void server.upgrade(request) });
  Object.assign(websocket, { maxPayloadLength: 100, message: peer => peer.send("second") });
  Object.assign(perMessageDeflate, { compress: false, decompress: false });
  server.reload({ routes });
  for (const size of [1, 50]) {
    const client = new WebSocket(server.url.href);
    client.onopen = () => (show(client.extensions), client.send(Buffer.alloc(size)));
    const event = await new Promise(resolve => (client.onmessage = client.onclose = resolve));
    (show(event.type, event.data), client.close());
  }
}
const [paths, blobs] = [
  () => ({ keyFile: "key", certFile: "leaf" }),
  () => ({ key: Bun.file("key"), cert: [Bun.file("leaf")] }),
];
for (const tls of [paths(), blobs(), [blobs(), { ...paths(), serverName: "other" }]]) {
  (writeFileSync("key", key), writeFileSync("leaf", leaf));
  using server = serve({ tls, fetch: () => new Response("old") });
  (rmSync("key"), writeFileSync("leaf", "changed"));
  show(attempt(() => !!server.reload({ routes })));
  show(await (await fetch(server.url + "new", { tls: { rejectUnauthorized: false } })).text());
}
