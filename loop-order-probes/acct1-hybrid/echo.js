// loopback echo ping-pong; no timers, no immediates
const net = require("net");
let n = 0;
const server = net.createServer(s => s.on("data", d => s.write(d)));
server.listen(0, () => {
  const c = net.connect(server.address().port);
  c.on("connect", () => c.write("x"));
  c.on("data", d => { if (++n < 200) c.write(d); else { c.destroy(); server.close(); } });
});
