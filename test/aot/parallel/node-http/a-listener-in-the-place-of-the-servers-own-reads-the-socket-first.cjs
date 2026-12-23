// A server whose 'connection' listener a program replaced parses a connection from where the saved listener is called with its socket, as without compilation.
const http = require("node:http");
const net = require("node:net");

// The native parser's stand-in has no execute().
const server = http.createServer((req, res) => res.end(`${req.url} by ${typeof req.socket.parser.execute}`));
const saved = server.listeners("connection");
server.removeAllListeners("connection");
const hand = socket => saved.forEach(listener => listener.call(server, socket));
let handsAtOnce = false;
server.on("connection", socket => {
  if (handsAtOnce) return hand(socket);
  socket.once("data", chunk => {
    if (!chunk.toString("latin1").startsWith("PREFIX\r\n")) return socket.destroy();
    socket.pause();
    socket.unshift(chunk.subarray(8));
    hand(socket);
    socket.resume();
  });
});

function ask(head) {
  return new Promise(resolve => {
    const client = net.connect(server.address().port, "127.0.0.1", () => {
      client.write(head + "GET /x HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n");
    });
    let received = "";
    client.on("data", chunk => (received += chunk));
    client.on("error", () => {});
    client.on("close", () => resolve(received ? received.split("\r\n")[0] + ", " + received.split("\r\n\r\n")[1] : "nothing"));
  });
}

server.listen(0, "127.0.0.1", async () => {
  console.log("behind a prefix:", await ask("PREFIX\r\n"));
  console.log("without it:", await ask(""));
  handsAtOnce = true;
  console.log("handed over at once:", await ask(""));
  server.close();
});
