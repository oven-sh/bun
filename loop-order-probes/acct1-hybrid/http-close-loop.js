// node:http server + N sequential requests, each on a fresh connection (no keep-alive); no setImmediate or timers in user code
const http = require("http");
const N = +process.argv[2] || 100;
const server = http.createServer((req, res) => res.end("ok"));
server.listen(0, () => {
  let n = 0;
  const go = () => http.get({ port: server.address().port, agent: false }, res => { res.resume(); res.on("close", () => { if (++n < N) go(); else server.close(); }); });
  go();
});
