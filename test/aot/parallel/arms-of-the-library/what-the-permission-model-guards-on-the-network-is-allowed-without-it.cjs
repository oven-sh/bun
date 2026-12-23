const dns = require("node:dns");
const http = require("node:http");
const net = require("node:net");
const util = require("node:util");
const { once } = require("node:events");

const answer = ask => new Promise(resolve => ask((error, value) => resolve(error ? error.code : typeof value)));

(async () => {
  console.log("lookup", await answer(done => dns.lookup("localhost", done)));
  console.log("lookupService", (await answer(done => dns.lookupService("127.0.0.1", 22, done))) !== "ERR_ACCESS_DENIED");
  const resolver = new dns.Resolver();
  resolver.setServers(["127.0.0.1:1"]);
  const resolved = answer(done => resolver.resolve4("example.test", done));
  resolver.cancel();
  console.log("resolve4", await resolved);

  const server = net.createServer(socket => socket.end("hello"));
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port } = server.address();
  console.log("connect", String((await once(net.connect(port, "127.0.0.1"), "data"))[0]));
  for (const second of [net.createServer(), http.createServer()]) {
    const [error] = await once(second.listen(port, "127.0.0.1"), "error");
    console.log("listen", error.code, error.syscall);
  }
  server.close();

  const { errno } = util._errnoException(-require("node:os").constants.errno.EINVAL, "call");
  console.log(util._exceptionWithHostPort(errno, "call", "127.0.0.1", 80).message);
})();
