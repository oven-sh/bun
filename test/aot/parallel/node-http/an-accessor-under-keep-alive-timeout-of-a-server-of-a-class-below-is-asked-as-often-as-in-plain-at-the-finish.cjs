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
let reads = 0;
const out = [],
  server = new (class Mine extends http.Server {})((q, r) => {
    r.prependListener("finish", () => {});
    r.end("x");
    reads = 0;
  });
let kept = server.keepAliveTimeout;
Object.defineProperty(server, "keepAliveTimeout", {
  configurable: true,
  get() {
    reads++;
    return kept;
  },
  set(v) {
    kept = v;
  },
});
two(
  server,
  () => out.push(reads),
  () => {
    out.push(reads);
    console.log(out.join());
  },
);
