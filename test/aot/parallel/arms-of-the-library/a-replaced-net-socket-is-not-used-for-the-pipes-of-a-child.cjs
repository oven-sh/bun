// The pipes of a child are sockets of node:net's own class, in both texts of node:net, whatever a program has put in the place of net.Socket.
const { spawn } = require("node:child_process");
const { EventEmitter } = require("node:events");
const net = require("node:net");
const { Duplex } = require("node:stream");
const { Socket } = net;
const read = async stream => {
  let text = "";
  for await (const chunk of stream) text += chunk;
  return text;
};
const replacements = {
  "a subclass": class extends Socket {},
  "an EventEmitter": class extends EventEmitter {},
  "a Duplex": class extends Duplex {},
  "an empty function": function () {},
  "an arrow function": () => ({ on() {}, destroy() {} }),
  "undefined": undefined,
};
(async () => {
  const env = { ...process.env, BUN_BE_BUN: "1" };
  for (const [name, replacement] of Object.entries(replacements)) {
    net.Socket = replacement;
    const stdio = ["ignore", "pipe", "inherit", "pipe"];
    const code = 'require("node:fs").writeSync(3, "three"); console.log("one")';
    const child = spawn(process.execPath, ["-e", code], { env, stdio });
    const [one, three] = await Promise.all([read(child.stdout), read(child.stdio[3])]);
    console.log(name, one.trim(), three, child.stdio[3] instanceof Socket);
  }
})();
