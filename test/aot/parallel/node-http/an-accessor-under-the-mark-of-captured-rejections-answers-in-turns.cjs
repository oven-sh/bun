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
const P = require("node:events").prototype,
  mark = Object.getOwnPropertySymbols(P).find(it => it.description === "kCapture");
let reads = 0,
  seen;
const server = http.createServer((q, r) => {
  seen = Object.hasOwn(q, "emit") + " " + Object.hasOwn(r, "emit");
  r.end("x");
});
two(
  server,
  "",
  () => {
    Object.defineProperty(P, mark, {
      configurable: true,
      get() {
        return reads++ % 2 === 0;
      },
      set() {},
    });
  },
  () => console.log(seen),
);
