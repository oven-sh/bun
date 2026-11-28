const { AsyncLocalStorage } = require("async_hooks");
const net = require("net");
const als = new AsyncLocalStorage();
const server = net.createServer(s => s.on("data", () => {}));
server.listen(0, () => {
  let client;
  als.run({ at: "connect" }, () => {
    client = net.connect(server.address().port);
    client.on("close", () => {
      console.log("close sees", als.getStore()?.at);
      server.close();
    });
  });
  client.on("connect", () => {
    als.run({ at: "destroy" }, () => client.destroy());
  });
});
