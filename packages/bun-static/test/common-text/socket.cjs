// A small program has no library, so its sockets are the engine's.
const socket = new (require("node:net").Socket)();
let body = "x".repeat(2 ** 25);
socket.on("piece", piece => (body += piece));
for (let n = 0; n < 200_000; n++) socket.emit("piece", "y");
console.log(body.length);
