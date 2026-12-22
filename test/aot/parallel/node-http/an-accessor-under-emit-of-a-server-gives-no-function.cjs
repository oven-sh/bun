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
let reads = 0,
  off = false;
const server = http.createServer((q, r) => {
  r.end("x");
});
const own = server.emit;
Object.defineProperty(server, "emit", {
  configurable: true,
  get() {
    if (!off) return own;
    reads++;
    return undefined;
  },
});
process.on("uncaughtException", e => {
  console.log(e.constructor.name, reads);
  process.exit(0);
});
server.listen(0, () =>
  ask(
    server,
    GET,
    () => {
      off = true;
    },
    () => {
      console.log("no throw", reads);
      process.exit(0);
    },
  ),
);
