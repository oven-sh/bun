const http = require("node:http"),
  net = require("node:net");
const GET = "GET / HTTP/1.1\r\nHost: a\r\n\r\n";
const two = (server, between, done) =>
  server.listen(0, "127.0.0.1", () => {
    const s = net.connect(server.address().port, "127.0.0.1");
    let n = 0;
    s.on("data", () => {
      if (n++) return;
      setTimeout(() => {
        between();
        s.write(GET);
        setTimeout(() => {
          done();
          process.exit(0);
        }, 50);
      }, 30);
    });
    s.write(GET);
  });
let log = [],
  on = false;
const out = [],
  server = new (class Mine extends http.Server {})((q, r) => {
    Object.defineProperty(q, "_consuming", {
      configurable: true,
      get() {
        if (on) log.push("consuming");
        return false;
      },
      set() {},
    });
    r.end("x");
    on = true;
  });
let kept = server.keepAliveTimeout;
Object.defineProperty(server, "keepAliveTimeout", {
  configurable: true,
  get() {
    if (on) log.push("keep");
    return kept;
  },
  set(v) {
    kept = v;
  },
});
const take = () => {
  out.push(log.slice(0, 2).join());
  log = [];
  on = false;
};
two(server, take, () => {
  take();
  console.log(out.join(" "));
});
