const http = require("node:http");
const net = require("node:net");

let act = () => {};
let first;
const server = http.createServer((req, res) => {
  const headers = req.headers;
  const said = {
    entries: Object.entries(headers),
    plain: Object.getPrototypeOf(headers) === Object.prototype,
    descriptor: Object.getOwnPropertyDescriptor(headers, Object.keys(headers)[0]),
    same: req.headers === headers,
    raw: req.rawHeaders,
  };
  act(headers, said, req);
  first ??= headers;
  console.log(JSON.stringify(said));
  res.end("x");
});

const ask = lines =>
  new Promise((resolve, reject) => {
    const socket = net.connect(server.address().port, "127.0.0.1");
    socket.on("error", reject);
    socket.on("data", () => {});
    socket.on("close", resolve);
    socket.write(["GET / HTTP/1.1", ...lines, "Connection: close", "", ""].join("\r\n"));
  });

server.listen(0, "127.0.0.1", async () => {
  const usual = ["Host: a", "Accept: */*", "X-Id: 1", "User-Agent: u"];

  // Object.prototype gets and loses a property, plain and with a setter.
  for (const property of [
    { value: "p", writable: true },
    { get: () => "g", set: () => console.log("set") },
  ]) {
    for (let i = 0; i < 2; i++) await ask(usual);
    Object.defineProperty(Object.prototype, "x-id", { ...property, configurable: true });
    for (let i = 0; i < 2; i++) await ask(usual);
    delete Object.prototype["x-id"];
    for (let i = 0; i < 2; i++) await ask(usual);
  }
  Object.prototype["x-other"] = "o";
  for (let i = 0; i < 2; i++) await ask(usual);
  delete Object.prototype["x-other"];
  server.close();
});
