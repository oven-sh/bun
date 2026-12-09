// node:http2, by streams and by requests and responses
const http2 = require("node:http2");
const { listening, rounds, tls } = require("./common.js");

const large = Buffer.alloc(100_000, "x");
const byStream = {
  "/text": stream => (stream.respond({ ":status": 200, "content-type": "text/plain" }), stream.end("Hello")),
  "/large": stream => (stream.respond({ ":status": 200 }), stream.end(large)),
  "/echo": stream => (stream.respond({ ":status": 200 }), stream.pipe(stream)),
  "/trailers": stream => {
    stream.respond({ ":status": 200, "content-type": "application/grpc" }, { waitForTrailers: true });
    stream.on("wantTrailers", () => stream.sendTrailers({ "grpc-status": "0" })).on("data", part => stream.write(part)).on("end", () => stream.end());
  },
};
const byRequest = {
  "/text": (req, res) => (res.setHeader("content-type", "text/plain"), res.end("Hello")),
  "/large": (req, res) => res.writeHead(200, { "x-method": req.method }).end(large),
  "/echo": (req, res) => req.pipe(res),
  "/trailers": (req, res) => req.on("data", part => res.write(part)).on("end", () => (res.addTrailers({ "x-end": req.headers[":path"] }), res.end())),
};

async function exercise(server, scheme) {
  const port = await listening(server);
  await rounds(6, async () => {
    const session = http2.connect(`${scheme}://127.0.0.1:${port}`, { rejectUnauthorized: false });
    const ask = (path, i) =>
      new Promise(done => {
        const sends = path === "/echo" || path === "/trailers";
        const stream = session.request({ ":path": path, ":method": sends ? "POST" : "GET", accept: "*/*" });
        stream.on("response", () => {}).on("trailers", () => {}).on("data", () => {}).on("end", done).end(sends ? (i & 1 ? large : "small") : undefined);
      });
    await rounds(60, i => Promise.all(Object.keys(byStream).map(path => ask(path, i))));
    await new Promise(done => session.close(done));
  });
  server.close();
}

const streams = server => server.on("stream", (stream, headers) => byStream[headers[":path"]](stream));
const requests = (req, res) => byRequest[req.url](req, res);
exercise(streams(http2.createServer()), "http")
  .then(() => exercise(streams(http2.createSecureServer(tls)), "https"))
  .then(() => exercise(http2.createServer(requests), "http"))
  .then(() => exercise(http2.createSecureServer(tls, requests), "https"));
