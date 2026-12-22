const http = require("node:http"),
  net = require("node:net");
const ask = (server, text, between, done) => {
  const s = net.connect(server.address().port, "127.0.0.1");
  let n = 0;
  s.on("data", () => {
    if (n++) return;
    setTimeout(() => {
      between();
      s.write(text);
      setTimeout(() => {
        done();
        s.destroy();
        server.close(() => process.exit(0));
        server.closeAllConnections();
      }, 60);
    }, 40);
  });
  s.write(text);
};
const GET = "GET / HTTP/1.1\r\nHost: a\r\n\r\n";
let log = [];
const out = [];
Object.defineProperty(http.IncomingMessage.prototype, "method", {
  configurable: true,
  get() {
    log.push("method");
    return "GET";
  },
  set() {},
});
const server = http.createServer((q, r) => {
  out.push(log.join());
  r.end("x");
});
let kept = server.keepAliveTimeout;
Object.defineProperty(server, "keepAliveTimeout", {
  configurable: true,
  get() {
    log.push("keep");
    return kept;
  },
  set(v) {
    kept = v;
  },
});
server.listen(0, () =>
  ask(
    server,
    GET,
    () => {
      log = [];
    },
    () => console.log(out.join(" ")),
  ),
);
