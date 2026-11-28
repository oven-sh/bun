// N sequential loopback connections; the client's 'connect' callback destroys it; the next starts from its 'close'
const net = require("net");
const N = +process.argv[2] || 100;
let n = 0;
const server = net.createServer(s => { s.on("error", () => {}); s.resume(); });
server.listen(0, () => {
  const port = server.address().port;
  function go() {
    const c = net.connect(port);
    c.on("connect", () => c.destroy());
    c.on("close", () => { if (++n < N) go(); else server.close(); });
  }
  go();
});
