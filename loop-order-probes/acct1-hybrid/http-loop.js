// node:http server + N sequential keep-alive requests in one process; no setImmediate in user code
const http = require("http");
const N = +process.argv[2] || 200;
const agent = new http.Agent({ keepAlive: true });
const server = http.createServer((req, res) => res.end("ok"));
server.listen(0, () => {
  let n = 0;
  const go = () => http.get({ port: server.address().port, agent }, res => { res.resume(); res.on("end", () => { if (++n < N) go(); else { agent.destroy(); server.close(); } }); });
  go();
});
