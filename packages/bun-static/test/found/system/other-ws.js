// The engine's ws on a static server.
const { key, leaf: cert } = require("../../system/peers/network.json");

const behindProxy = o => new Proxy(o, { get: (target, key) => target[key] });
const CASES = {
  serverBehindProxy(wrap = socket => socket) {
    const { WebSocket, WebSocketServer } = require((process.env.WS ??= atob("d3M=")));
    const server = require("node:http").createServer(request => {
      request.socket.server = behindProxy(server);
      request.socket = wrap(request.socket);
      new WebSocketServer({ noServer: true }).handleUpgrade(request, request.socket, Buffer.alloc(0), socket =>
        socket.on("message", data => socket.send(data)),
      );
    });
    server.listen(0, "127.0.0.1", () => {
      const client = new WebSocket("ws://127.0.0.1:" + server.address().port);
      client.on("open", () => client.send("text"));
      client.on("message", data => (console.log(`${data}`), client.close(1000)));
      client.on("error", error => console.log(error.message));
      client.on("close", code => (console.log(code), server.close()));
    });
  },
  socketBehindProxy: () => CASES.serverBehindProxy(behindProxy),
  throwingCallback() {
    const { WebSocket, WebSocketServer } = require((process.env.WS ??= atob("d3M=")));
    const server = require("node:https").createServer({ key, cert });
    const events = [];
    process.on("uncaughtException", error => events.push(error.message));
    new WebSocketServer({ server }).on("connection", socket => {
      socket.on("close", () => (console.log(events.sort()), server.close()));
      socket.send("first", () => {
        throw new Error("thrown");
      });
      socket.send("second", error => events.push(error ? "failed" : "sent"));
    });
    server.listen(0, "127.0.0.1", () => {
      const client = new WebSocket("wss://127.0.0.1:" + server.address().port, { rejectUnauthorized: false });
      client.on("message", data => `${data}` === "second" && client.close());
    });
  },
};
process.argv[2] ? CASES[process.argv[2]]() : console.log(Object.keys(CASES).join());
