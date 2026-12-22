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
const P = http.ServerResponse.prototype,
  own = P.detachSocket;
let reads = 0;
const out = [];
Object.defineProperty(P, "detachSocket", {
  configurable: true,
  get() {
    reads++;
    return function (...a) {
      return own.apply(this, a);
    };
  },
});
const server = http.createServer((q, r) => {
  r.end("x");
});
server.listen(0, () =>
  ask(
    server,
    GET,
    () => {
      out.push(reads);
      reads = 0;
    },
    () => {
      out.push(reads);
      console.log(out.join());
    },
  ),
);
