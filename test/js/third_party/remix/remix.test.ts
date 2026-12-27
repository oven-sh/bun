import { expect, test } from "bun:test";
test("remix works", async () => {
  process.env.PORT = "0";
  process.exitCode = 1;
  process.env.NODE_ENV = "production";
  process.env.HOST = "localhost";
  process.argv = [process.argv[0], ".", require("path").join(__dirname, "remix-build", "server", "index.js")];
  const http = require("node:http");
  const originalListen = http.Server.prototype.listen;
  let { promise, resolve, reject } = Promise.withResolvers<any>();
  http.Server.prototype.listen = function listen(...args) {
    this.once("listening", () => resolve(this.address())).once("error", reject);
    return originalListen.apply(this, args);
  };

  require("@remix-run/serve/dist/cli.js");

  // Not the name: the server has one of its addresses, and a request gives it 250 ms before it turns to the other.
  const { address: host, port } = await promise;

  ({ promise, resolve, reject } = Promise.withResolvers());
  let chunks: Buffer[] = [];
  const req = http
    .request({ host, port }, res => {
      res
        .on("data", data => {
          chunks.push(data);
        })
        .on("end", () => {
          resolve();
        })
        .on("error", reject);
    })
    .on("error", reject)
    .end();

  await promise;
  const data = Buffer.concat(chunks).toString();
  expect(data).toContain("Remix Docs");
  process.exitCode = 0;
});
