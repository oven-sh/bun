// N connected node:net clients destroyed in one synchronous block; count the GC cells the 'close' emission queues
const net = require("net");
const { heapStats } = require("bun:jsc");
const N = +process.argv[2] || 200;
const clients = [];
const server = net.createServer(s => { s.on("error", () => {}); s.resume(); });
server.listen(0, () => {
  const port = server.address().port;
  let connected = 0;
  for (let i = 0; i < N; i++) {
    const c = net.connect(port);
    clients.push(c);
    c.on("connect", () => {
      if (++connected < N) return;
      setTimeout(() => {
        Bun.gc(true);
        const before = heapStats().objectTypeCounts;
        for (const c of clients) c.destroy();
        const after = heapStats().objectTypeCounts;
        const out = {};
        for (const k of ["Immediate", "Cell Butterfly"]) out[k] = (after[k] || 0) - (before[k] || 0);
        console.log(JSON.stringify({ N, delta: out }));
        let closed = 0;
        for (const c of clients) c.on("close", () => { if (++closed === N) server.close(); });
      }, 50);
    });
  }
});
