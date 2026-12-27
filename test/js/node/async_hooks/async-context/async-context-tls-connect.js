process.exitCode = 1;
const { AsyncLocalStorage } = require("async_hooks");
const fs = require("fs");
const path = require("path");
const tls = require("tls");

const asyncLocalStorage = new AsyncLocalStorage();
const keys = path.join(__dirname, "../../test/fixtures/keys");
const [key, cert, ca] = ["agent1-key", "agent1-cert", "ca1-cert"].map(name =>
  fs.readFileSync(path.join(keys, name + ".pem")),
);

const server = tls.createServer({ key, cert });
server.listen(0, "127.0.0.1", () => {
  asyncLocalStorage.run({ test: "tls.connect" }, () => {
    const socket = tls.connect(
      server.address().port,
      "127.0.0.1",
      {
        rejectUnauthorized: true,
        servername: "agent1",
        ca,
      },
      () => {
        if (asyncLocalStorage.getStore()?.test !== "tls.connect") {
          console.error("FAIL: tls.connect callback lost context");
          socket.destroy();
          process.exit(1);
        }
        socket.destroy();
        process.exit(0);
      },
    );
  });
});
