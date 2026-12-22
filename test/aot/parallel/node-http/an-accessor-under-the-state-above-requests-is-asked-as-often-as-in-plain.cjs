const http = require("node:http"),
  net = require("node:net");
const get = more => "GET / HTTP/1.1\r\nHost: a\r\n" + more + "\r\n";
const two = (server, more, between, done) =>
  server.listen(0, "127.0.0.1", () => {
    const s = net.connect(server.address().port, "127.0.0.1");
    let n = 0;
    s.on("data", () => {
      if (n++) return;
      setTimeout(() => {
        between();
        s.write(get(more));
        setTimeout(() => {
          done();
          process.exit(0);
        }, 50);
      }, 30);
    });
    s.write(get(""));
  });
process.on("uncaughtException", e => {
  console.log("uncaught", e.constructor.name);
  process.exit(0);
});
const log = [],
  held = new WeakMap();
let seen;
Object.defineProperty(http.IncomingMessage.prototype, "_readableState", {
  configurable: true,
  get() {
    log.push("get");
    return held.get(this);
  },
  set(v) {
    log.push("=");
    held.set(this, v);
  },
});
const server = http.createServer((q, r) => {
  seen = log.join();
  r.end("x");
});
two(
  server,
  "Connection: close\r\n",
  () => {
    log.length = 0;
  },
  () => console.log(seen),
);
