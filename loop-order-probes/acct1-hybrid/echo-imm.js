// loopback echo; the 'data' callback answers from a setImmediate; N round trips
const net = require("net");
const N = +process.argv[2] || 100;
let n = 0;
const server = net.createServer(s => s.on("data", d => s.write(d)));
server.listen(0, () => {
  const c = net.connect(server.address().port);
  c.on("connect", () => c.write("x"));
  c.on("data", d => setImmediate(() => { if (++n < N) c.write(d); else { c.destroy(); server.close(); } }));
});
