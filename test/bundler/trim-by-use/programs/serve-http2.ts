// An HTTP/2 server without fetch and without HTTP/3, whose request type it shares
import http2 from "node:http2";

const key = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgsQw5C2LT40FXa7TR
A8GG8SBy2jpXwp1/1C/e0LJ+4C2hRANCAAS8unCZfee7/NWNozJWd8egIu9xCFKa
uXanGlc2FWwpK+uz7JKnKQa2pZ/wEFq7wXG50L5JJfBisYZnn8pSF3rZ
-----END PRIVATE KEY-----
`;

const cert = `-----BEGIN CERTIFICATE-----
MIIBPjCB5aADAgECAgkAswvxD+a9HdwwCgYIKoZIzj0EAwIwFDESMBAGA1UEAwwJ
bG9jYWxob3N0MCAXDTI2MTAxNzE5MzAyOFoYDzIxMjYwOTIzMTkzMDI4WjAUMRIw
EAYDVQQDDAlsb2NhbGhvc3QwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAS8unCZ
fee7/NWNozJWd8egIu9xCFKauXanGlc2FWwpK+uz7JKnKQa2pZ/wEFq7wXG50L5J
JfBisYZnn8pSF3rZox4wHDAaBgNVHREEEzARgglsb2NhbGhvc3SHBH8AAAEwCgYI
KoZIzj0EAwIDSAAwRQIhAJgYLk7C/yTba2rAlGW6Xv4JCRb5DeQ2NdmN78N7kj6q
AiAO7OnjTNLRBP1TU0RvKDr2CO+zKxDWkvVLzGAxkCy1yw==
-----END CERTIFICATE-----
`;

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  tls: { key, cert },
  http2: true,
  routes: { "/route/:name": request => new Response(`route ${request.params.name}`) },
  fetch(request) {
    return new Response(`${request.method} ${new URL(request.url).pathname} ${request.headers.get("x-sent")}`);
  },
});
const session = http2.connect(`https://127.0.0.1:${server.port}`, { ca: cert });
for (const path of ["/fallback", "/route/a"]) {
  const stream = session.request({ ":path": path, "x-sent": "header" });
  let text = "";
  stream.setEncoding("utf8").on("data", piece => (text += piece));
  await new Promise<void>(resolve => stream.on("end", resolve));
  console.log(text);
}
session.close();
await server.stop(true);
