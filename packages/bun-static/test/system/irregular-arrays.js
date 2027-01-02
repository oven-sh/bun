// An element of Array.prototype makes every array irregular, also those that the library gives to natives that call back.

import { once } from "node:events";
import tls from "node:tls";
import { key, leaf } from "./peers/network.json";

const web = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("served") });
const secure = tls.createServer({ key, cert: leaf }, socket => socket.end("secured"));
await once(secure.listen(0, "127.0.0.1"), "listening");
Array.prototype[1000] = "inherited";

console.log(await (await fetch(web.url)).text());
const socket = tls.connect({ host: "127.0.0.1", port: secure.address().port, rejectUnauthorized: false });
console.log(`${await once(socket, "data")}`);
secure.close();
await web.stop(true);
