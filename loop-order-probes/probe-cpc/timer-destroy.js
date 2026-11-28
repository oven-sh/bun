const { getEventLoopStats } = require("bun:internal-for-testing");
const net = require("net");
const N = +process.argv[2] || 200;
const it = () => getEventLoopStats().iteration;
const server = net.createServer(s => { s.on("error", () => {}); s.on("end", () => s.end()); s.resume(); });
server.listen(0, "127.0.0.1", () => {
  const port = server.address().port;
  // keep one long-lived connection; each cycle: timer(1) -> destroy a pre-connected socket -> 'close' -> next
  const socks = []; let connected = 0;
  for (let i = 0; i < N; i++) { const c = net.connect(port, "127.0.0.1", () => { if (++connected === N) setTimeout(start, 20); }); socks.push(c); }
  function start() {
    const s0 = it(); let n = 0;
    const go = () => setTimeout(() => { const c = socks[n]; c.once("close", () => { if (++n < N) go(); else { console.log(String(it() - s0).padStart(6), "polls /", N, "  timer(1) -> socket.destroy() -> 'close' -> next timer"); server.close(); } }); c.destroy(); }, 1);
    go();
  }
});
