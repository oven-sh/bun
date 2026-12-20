import { once } from "node:events";
import http2 from "node:http2";
import https from "node:https";
import { crc32 } from "node:zlib";
import { checkpoint, log } from "./common.js";
import { key, leaf, middle, root } from "./peers/network.json";

const LONG = Buffer.alloc(1_500_000, "long text é ");
const withoutDate = ({ date, ...headers }) => headers;
function respond(request, response) {
  const { url, stream } = request;
  if (url === "/echo") return request.pipe(response);
  if (url === "/reset") return stream.on("error", () => {}).close(http2.constants.NGHTTP2_INTERNAL_ERROR);
  if (url === "/silent") return;
  if (url === "/push") response.createPushResponse({ ":path": "/pushed" }, (_, pushed) => pushed.end("pushed"));
  if (url === "/trailers") response.addTrailers({ "grpc-status": 0 });
  if (url === "/hints") response.writeEarlyHints({ link: "</a.css>; rel=preload" });
  response.setHeader("set-cookie", ["a=1", "b=2"]);
  response.end(
    `${request.httpVersion} ${request.method} ${request.headers.cookie} ${request.headers[http2.sensitiveHeaders]}`,
  );
}
function ask(session, headers, body, options) {
  const [stream, seen, parts] = [session.request(headers, options), [], []];
  for (const name of ["headers", "response", "trailers"])
    stream.on(name, (x, flags) => seen.push(name, withoutDate(x), flags));
  stream.on("data", part => parts.push(part)).on("error", error => seen.push(error.code, error.message));
  if (body) stream.end(body);
  return new Promise(resolve => stream.on("close", resolve)).then(() => {
    const all = Buffer.concat(parts);
    return [...seen, all.length > 99 ? crc32(all) : `${all}`, stream.rstCode];
  });
}

for (const [scheme, server] of [
  ["http", http2.createServer({ settings: { maxConcurrentStreams: 50 } }, respond)],
  [
    "https",
    http2.createSecureServer({ key, cert: leaf + middle, allowHTTP1: true, origins: ["https://a.test"] }, respond),
  ],
]) {
  await once(server.listen(0, "127.0.0.1"), "listening");
  const url = `${scheme}://127.0.0.1:${server.address().port}`;
  const session = http2.connect(url, { ca: root });
  session.on("origin", log);
  log(await once(session, "remoteSettings"), session.alpnProtocol);
  log(await ask(session, { "cookie": ["a=1", "b=2"], "x-secret": "1", [http2.sensitiveHeaders]: ["x-secret"] }));
  const echoes = [LONG, "short", LONG].map(body => ask(session, { ":path": "/echo", ":method": "POST" }, body));
  await echoes[1];
  if (scheme === "http") checkpoint();
  log(await Promise.all(echoes));
  for (const path of ["/trailers", "/hints", "/reset"]) log(await ask(session, { ":path": path }));
  log(new Set((await Promise.all(Array.from({ length: 200 }, () => ask(session, {})))).map(String)).size);

  const pushed = once(session, "stream").then(async ([stream, headers]) => [
    headers[":path"],
    `${await stream.toArray()}`,
  ]);
  log(await ask(session, { ":path": "/push" }), await pushed);
  log(await ask(session, { ":path": "/silent" }, undefined, { signal: AbortSignal.timeout(5) }));
  log(
    await new Promise(resolve =>
      session.ping(Buffer.from("12345678"), (error, _, payload) => resolve([error, `${payload}`])),
    ),
  );
  session.settings({ initialWindowSize: 1e6 });
  log(await once(session, "localSettings"), session.state.nextStreamID);
  if (scheme === "https") {
    const [response] = await once(https.get(url, { ca: root, agent: false }), "response");
    log(`${await response.toArray()}`);
  }
  server.close();
  await Promise.all([once(server, "close"), once(session, "goaway").then(log), once(session, "close")]);
}
log(http2.getUnpackedSettings(http2.getPackedSettings(http2.getDefaultSettings())));
