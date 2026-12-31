process.exitCode = 1;
const { AsyncLocalStorage } = require("async_hooks");
const fs = require("fs");
const https = require("https");
const path = require("path");

const asyncLocalStorage = new AsyncLocalStorage();
const keys = path.join(__dirname, "../../test/fixtures/keys");
const [key, cert, ca] = ["agent1-key", "agent1-cert", "ca1-cert"].map(name =>
  fs.readFileSync(path.join(keys, name + ".pem")),
);

const server = https.createServer({ key, cert }, (req, res) => res.end("ok"));
server.listen(0, "127.0.0.1", () => {
  asyncLocalStorage.run({ test: "https.request" }, () => {
    const req = https.request({ host: "127.0.0.1", port: server.address().port, servername: "agent1", ca }, res => {
      if (asyncLocalStorage.getStore()?.test !== "https.request") {
        console.error("FAIL: https.request response callback lost context");
        process.exit(1);
      }

      res.on("data", () => {});
      res.on("end", () => {
        process.exit(0);
      });
    });

    req.end();
  });
});
