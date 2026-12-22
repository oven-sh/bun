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
const log = [];
let seen;
const server = http.createServer((q, r) => {
  seen = log.join();
  const mark = Object.getOwnPropertySymbols(q).find(it => it.description === "kReqShouldKeepAlive"),
    held = new WeakMap();
  if (mark)
    Object.defineProperty(http.IncomingMessage.prototype, mark, {
      configurable: true,
      get() {
        return held.get(this);
      },
      set(v) {
        log.push(String(v));
        held.set(this, v);
      },
    });
  r.end("x");
});
two(
  server,
  "",
  () => {
    log.length = 0;
  },
  () => console.log(seen),
);
