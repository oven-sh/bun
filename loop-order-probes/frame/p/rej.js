const { pair } = require('./pair'); const order = [];
process.on("unhandledRejection", error => order.push("unhandled: " + error.message));
process.on("exit", () => console.log(order.join(",")));
let rejected;
pair((client, server, serverSocket) => {
  serverSocket.on("data", () => { order.push("data"); rejected.catch(() => {}); client.destroy(); server.close(); });
  setTimeout(() => { client.write("x"); rejected = Promise.reject(new Error("rejected in a timer")); }, 1);
});
