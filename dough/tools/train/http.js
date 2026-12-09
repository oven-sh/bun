// What servers and clients usually do with node:http and node:https
const http = require("node:http"), https = require("node:https"), { Readable, pipeline } = require("node:stream");
const { listening, rounds, tls } = require("./common.js");

const large = Buffer.alloc(100_000, "x"), text = "Hello, World!";
const collect = (message, done) => {
  const all = [];
  message.on("data", part => all.push(part)).on("end", () => done(Buffer.concat(all)));
};
const handlers = {
  "/text": (req, res) => res.end(text),
  "/head": (req, res) => res.writeHead(200, { "Content-Type": "text/plain", "Content-Length": text.length }).end(text),
  "/json": (req, res) => {
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("X-Host", req.headers.host);
    res.end(JSON.stringify({ url: req.url, method: req.method, agent: req.headers["user-agent"], from: req.socket.remoteAddress }));
  },
  "/buffer": (req, res) => {
    const body = Buffer.from(text);
    res.setHeader("Content-Length", body.length);
    if (!res.getHeader("ETag") && !res.hasHeader("Vary")) res.setHeader("ETag", 'W/"d"');
    res.setHeader("Set-Cookie", ["a=1", "b=2"]);
    res.removeHeader("X-None");
    res.end(body, "utf8");
  },
  "/echo": (req, res) => collect(req, body => res.end(body)),
  "/pipe": (req, res) => req.pipe(res),
  "/large": (req, res) => res.end(large),
  "/chunks": (req, res) => (res.write("a"), res.write(large), res.end("b")),
  "/stream": (req, res) => pipeline(Readable.from([large, text, large]), res, () => {}),
  "/later": async (req, res) => {
    res.once("finish", () => {}).once("close", () => {});
    req.once("close", () => {});
    await null;
    setImmediate(() => res.writeHead(201, "Created", ["X-A", "1"]).end());
  },
  "/iterate": async (req, res) => {
    let size = 0;
    req.setEncoding("utf8");
    for await (const part of req) size += part.length;
    res.end(String(size));
  },
  "/none": (req, res) => res.writeHead(req.method === "HEAD" ? 200 : 204).end(),
};

/** Frameworks add properties and change prototypes, each in its way. */
function dressed(k) {
  const [request, response] = [http.IncomingMessage, http.ServerResponse].map(kind => Object.create(Object.create(kind.prototype)));
  return (req, res) => {
    req["res" + k] = res;
    res["locals" + k] = {};
    if (k & 1) Object.setPrototypeOf(req, request), Object.setPrototypeOf(res, response);
    req["params" + k] = {};
  };
}
const dresses = [() => {}, ...Array.from({ length: 6 }, (_, k) => dressed(k))];
let served = 0;
const serve = (req, res) => (dresses[served++ & 1 ? 0 : (served >> 1) % dresses.length](req, res), handlers[req.url](req, res));

async function exercise(kind, options) {
  const server = kind.createServer(options, serve), port = await listening(server);
  const agents = [new kind.Agent({ keepAlive: true, maxSockets: 8 }), new kind.Agent({ keepAlive: true }), false];
  const ask = (path, i) =>
    new Promise((done, fail) => {
      const sends = ["/echo", "/pipe", "/iterate"].includes(path), method = sends ? "POST" : path === "/none" && i & 1 ? "HEAD" : "GET";
      const headers = sends ? { "Content-Type": "application/json" } : { Accept: "*/*", "User-Agent": "train" };
      const agent = agents[i % 7 === 0 ? 2 : i & 1];
      const req = kind.request({ host: "127.0.0.1", port, path, method, headers, agent, rejectUnauthorized: false }, res => collect(res, done));
      req.on("error", fail);
      if (sends && i & 2) req.write(large);
      req.end(sends ? '{"a":1}' : undefined);
    });
  await rounds(120, i => Promise.all(Object.keys(handlers).map(path => ask(path, i))));
  for (const agent of agents) if (agent) agent.destroy();
  server.closeAllConnections();
  server.close();
}

exercise(http, {}).then(() => exercise(https, tls));
