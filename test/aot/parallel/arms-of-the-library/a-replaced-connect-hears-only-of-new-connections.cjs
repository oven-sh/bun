// node:child_process and the constructor of net.Socket open a descriptor without the public connect(), in both texts of node:net.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const { devNull } = require("node:os");
const { connect } = net.Socket.prototype;
const calls = [];
net.Socket.prototype.connect = function (...args) {
  const [options] = Array.isArray(args[0]) ? args[0] : args;
  calls.push(options.fd === undefined ? "a new connection" : "a descriptor");
  return connect.apply(this, args);
};
const read = async stream => {
  let text = "";
  for await (const chunk of stream) text += chunk;
  return text;
};
(async () => {
  const env = { ...process.env, BUN_BE_BUN: "1" };
  const stdio = ["ignore", "inherit", "inherit", "pipe"];
  const child = spawn(process.execPath, ["-e", 'require("node:fs").writeSync(3, "from the child")'], { env, stdio });
  console.log(await read(child.stdio[3]), calls);
  const socket = new net.Socket({ fd: fs.openSync(devNull, "w"), readable: false, writable: true });
  await new Promise(resolve => socket.end("x").on("close", resolve));
  console.log("closed", calls);
  const server = net.createServer(socket => socket.end("served"));
  server.listen(0, "127.0.0.1", async () => {
    console.log(await read(net.connect(server.address().port, "127.0.0.1")), calls);
    server.close();
  });
})();
