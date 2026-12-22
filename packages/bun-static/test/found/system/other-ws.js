// The engine's ws on a static server.
const { key, leaf: cert } = require("../../system/peers/network.json");

const CASES = {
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
