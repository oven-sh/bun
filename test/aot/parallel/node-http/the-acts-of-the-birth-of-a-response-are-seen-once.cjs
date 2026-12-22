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
        server.close();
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
    log.push("m");
    return "HEAD";
  },
  set() {},
});
Object.defineProperty(http.ServerResponse.prototype, "_hasBody", {
  configurable: true,
  get() {
    return this.hb;
  },
  set(v) {
    log.push("h:" + v);
    this.hb = v;
  },
});
const server = http.createServer((q, r) => {
  out.push(log.join());
  r.end();
});
server.listen(0, () =>
  ask(
    server,
    "HEAD / HTTP/1.1\r\nHost: a\r\n\r\n",
    () => {
      log = [];
    },
    () => console.log(out.join(" ")),
  ),
);
