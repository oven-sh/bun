// Each fs.stat callback starts a connect, queues an immediate, and starts the next fs.stat.
// Node v26.3.0 and main c43e176916f: "immediate" always precedes "connect". Counts rounds where it does not.
const net = require("net"); const fs = require("fs");
const server = net.createServer(s => s.end());
server.listen(0, "127.0.0.1", () => {
  let n = 0, flips = 0, done = 0; const N = 300;
  function round() {
    fs.stat(".", () => {
      const order = [];
      const c = net.connect(server.address().port, "127.0.0.1");
      c.on("connect", () => order.push("connect"));
      setImmediate(() => { order.push("immediate"); });
      c.on("close", () => { if (order[0] !== "immediate") flips++; if (++done === N) { console.log("connect-before-immediate:", flips, "of", N); server.close(); } });
      c.resume();
      if (++n < N) round();
    });
  }
  round();
});
