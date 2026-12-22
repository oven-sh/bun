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
  E = require("node:events").prototype,
  P = http.ServerResponse.prototype,
  O = http.OutgoingMessage.prototype;
const H = (q, r) => {
  log.push("handler");
  r.end("x");
};
const shared = { __proto__: null, socket: () => log.push("socket") };
Object.defineProperty(O, "_events", {
  configurable: true,
  get() {
    return this === O ? undefined : shared;
  },
  set() {},
});
const server = http.createServer(H);
two(
  server,
  "",
  () => {},
  () => console.log(log.join()),
);
