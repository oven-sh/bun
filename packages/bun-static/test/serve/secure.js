import { utimesSync, writeFileSync } from "node:fs";
import { connect } from "node:tls";
import { key, leaf, middle, other, root } from "../system/peers/network.json";
import { brief, checkpoint, head, open, pattern, serve, show } from "./common.js";

const cert = leaf + middle;
async function ask({ port }, start, options) {
  let text = "";
  const socket = connect({ host: "127.0.0.1", port, rejectUnauthorized: false, ...options });
  socket.on("data", bytes => (text += bytes.toString("latin1"))).on("error", () => {});
  socket.write(head(start, "Connection: close").replace("example", options?.servername ?? "example"));
  await new Promise(resolve => socket.on("close", resolve));
  show(start, Object.keys(options ?? {}), brief(text));
}
writeFileSync("large", pattern(3e6));
utimesSync("large", 1e9, 1e9);
const routes = {
  "/": request => new Response(request.url),
  "/bytes": () => new Response(pattern(3e6)),
  "/file": () => new Response(Bun.file("large")),
  "/fixed": new Response("fixed"),
  "/fixed/file": Bun.file("large"),
  "/stream": () => new Response(ReadableStream.from([pattern(2e6), pattern(1e6)])),
};
{
  using server = serve({ tls: { key, cert }, routes });
  show(server.protocol, server.url.protocol, `${server}`);
  for (const path in routes) await ask(server, `GET ${path}`, { ca: root, rejectUnauthorized: true });
  show(brief(await open(server, head("GET /")).closed));
}
checkpoint();
for (const more of [{ ca: root }, { ca: other }, { ca: other, rejectUnauthorized: false }, {}]) {
  using server = serve({ tls: { key, cert, requestCert: true, ...more }, routes });
  await ask(server, "GET /");
  await ask(server, "GET /", { key, cert });
}
{
  const strict = { key, cert, serverName: "strict.example", requestCert: true, ca: root };
  using server = serve({ tls: [{ key, cert }, strict], routes });
  for (const servername of ["other.example", "strict.example"]) {
    await ask(server, "GET /", { servername });
    await ask(server, "GET /", { servername, key, cert });
  }
}
{
  async function visit({ port }, session) {
    const socket = connect({ host: "127.0.0.1", port, rejectUnauthorized: false, maxVersion: "TLSv1.2", session });
    await new Promise(resolve => socket.on("secureConnect", resolve));
    show("resumed", socket.isSessionReused());
    session = socket.getSession();
    socket.resume().write(head("GET /", "Connection: close"));
    await new Promise(resolve => socket.on("close", resolve));
    return session;
  }
  const start = () => serve({ tls: { key, cert }, routes });
  const [first, second] = [start(), start()];
  const session = await visit(first);
  await visit(second, session);
  await Promise.all([first.stop(true), second.stop(true)]);
  using third = start();
  await visit(third, session);
}
if (process.env.ENGINE_AT) {
  // A server that moves to the engine keeps the options that it was made with.
  const tls = { key: [Buffer.from(key)], cert, ca: [root], requestCert: true };
  const options = { hostname: "127.0.0.1", port: 0, tls, routes };
  using server = Bun.serve(options);
  tls.key[0].fill(0);
  [tls.ca[0], tls.requestCert, options.tls] = [other, false, undefined];
  server.reload({ routes: { __proto__: {}, "/": routes["/"] } });
  await ask(server, "GET /");
  await ask(server, "GET /", { key, cert });
  show(brief(await open(server, head("GET /", "Connection: close")).closed));
}
if (process.env.ENGINE_AT) {
  // An option counts even if it is not listed.
  const plain = { key, cert, ca: root };
  for (const tls of [
    Object.defineProperty({ ...plain }, "requestCert", { value: true }),
    new Proxy({ ...plain, requestCert: true }, { ownKeys: () => Object.keys(plain) }),
  ]) {
    using server = serve({ tls, routes });
    await ask(server, "GET /");
    await ask(server, "GET /", { key, cert });
  }
}
