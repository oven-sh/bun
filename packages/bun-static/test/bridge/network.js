// Where the system library meets the engine's servers.
import { once } from "node:events";
import http2 from "node:http2";
import { duplexPair } from "node:stream";
import tls from "node:tls";
import url from "node:url";

for (const host of [
  "\uff41.example.test",
  "\uff41.example.test/.other.test",
  "\uff41%2eexample.test",
  "\uff41.example.test#",
])
  console.log(tls.checkServerIdentity(host, { subjectaltname: "DNS:*.example.test" })?.code);
process.noDeprecation = true;
console.log(url.parse("http://B\u00fccher.test/a").hostname, url.parse("http://\uff11.1/").hostname);
console.log(Bun.file("/etc/passwd").slice(1, 3).size);

// A proxy passes on what fetch has decoded.
const headers = { "content-encoding": "gzip" };
const origin = Bun.serve({ port: 0, fetch: () => new Response(Bun.gzipSync("text"), { headers }) });
for (const hostname of ["127.0.0.1", "localhost"])
  for (const pass of [
    r => r,
    r => r.clone(),
    r => new Response(r.body, r),
    async r => new Response(await r.blob(), r),
  ]) {
    const proxy = Bun.serve({ hostname, port: 0, fetch: () => fetch(origin.url).then(pass) });
    console.log(await (await fetch(proxy.url)).text());
    proxy.stop(true);
  }
origin.stop(true);

// A transport that answers at once keeps the order.
const identity = JSON.parse(process.env.IDENTITY);
const server = tls.createServer(
  identity,
  socket => (socket.write("first "), socket.on("data", () => socket.end("second"))),
);
const [near, far] = duplexPair();
server.emit("connection", far);
const client = tls.connect({ socket: near, rejectUnauthorized: false });
client.write("?");
await once(client, "secureConnect");
console.log((await client.toArray()).join(""));

// The engine's HTTP/2 client knows a static TLSSocket.
const [ours, theirs] = duplexPair();
http2.createSecureServer(identity, (request, response) => response.end("h2")).emit("connection", theirs);
const session = http2.connect("https://localhost", {
  createConnection: () => tls.connect({ socket: ours, rejectUnauthorized: false, ALPNProtocols: ["h2"] }),
});
console.log((await session.request().toArray()).join(""), session.encrypted, session.alpnProtocol);
(session.destroy(), theirs.destroy());
