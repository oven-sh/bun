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
  made = new WeakMap();
Object.defineProperty(http.OutgoingMessage.prototype, "_events", {
  configurable: true,
  get() {
    let e = made.get(this);
    if (e === undefined) {
      e = { __proto__: null };
      for (const name of ["socket", "prefinish", "finish", "close"]) e[name] = () => log.push(name);
      made.set(this, e);
    }
    return e;
  },
  set(v) {
    made.set(this, v);
  },
});
const server = http.createServer((q, r) => {
  log.push("handler");
  r.end("x");
});
two(
  server,
  "",
  () => log.push("|"),
  () => console.log(log.join()),
);
