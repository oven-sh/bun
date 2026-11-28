// like tunnel.js, but the (unref'd) client only writes after an unref'd 100ms timer:
// in Node the server side of the tunnel holds the loop until it reads EOF.
const http = require("node:http");
const server = http.createServer();
server.on("connect", (req, socket) => {
  socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
  socket.on("data", data => socket.write(data));
  socket.on("end", () => { console.log("server end"); socket.end(); });
  server.close();
});
server.listen(0, () => {
  const req = http.request({ port: server.address().port, method: "CONNECT" });
  req.on("connect", (res, client) => {
    client.unref();
    client.on("data", data => { console.log("client got " + data); client.end(); });
    setTimeout(() => client.write("ping"), 100).unref();
  });
  req.end();
});
