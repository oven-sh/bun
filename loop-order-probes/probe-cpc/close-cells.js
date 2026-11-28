const { heapStats } = require("bun:jsc");
const net = require("net");
const N = +process.argv[2] || 1000;
function diff(a, b) { const out = {}; for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = (b[k] || 0) - (a[k] || 0); if (Math.abs(d) >= N / 2) out[k] = d; } return out; }
const clients = [];
let connected = 0, closed = 0;
const server = net.createServer(s => { s.on("error", () => {}); s.resume(); });
server.listen(0, "127.0.0.1", () => {
  const port = server.address().port;
  for (let i = 0; i < N; i++) {
    const c = net.connect(port, "127.0.0.1", () => {
      if (++connected === N) setTimeout(go, 50);
    });
    c.on("close", () => { if (++closed === N) { console.log("all closed"); server.close(); } });
    clients.push(c);
  }
});
function go() {
  const before = heapStats().objectTypeCounts;
  const pb = heapStats().protectedObjectTypeCounts;
  for (const c of clients) c.destroy();
  const after = heapStats().objectTypeCounts;
  const pa = heapStats().protectedObjectTypeCounts;
  console.log("destroyed", N, "sockets; pending cells delta:", JSON.stringify(diff(before, after)), "protected delta:", JSON.stringify(diff(pb, pa)));
}
