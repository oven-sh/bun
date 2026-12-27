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
  const many = n => Array.from({ length: n }, (_, i) => `X-Number-${i}: ${i}`);
  const usual = ["Host: a", "Accept: */*", "X-Id: 1", "User-Agent: u"];

  for (let i = 0; i < 3; i++) await ask([`Host: h${i}`, "Accept: */*", `X-Id: ${i}`, `Cookie: a=${i}`]);

  // The names in another order, in another case, fewer of them and more of them.
  for (let i = 0; i < 2; i++) {
    await ask(["X-Id: 1", "Host: a"]);
    await ask(["Host: a", "X-Id: 1"]);
    await ask(["HOST: a", "x-id: 1"]);
    await ask(["Host: a"]);
    await ask(["Host: a", ...many(7)]);
    await ask(["Host: a", ...many(70)]);
  }

  // Names that come twice, are an index or stand on Object.prototype.
  for (let i = 0; i < 2; i++) {
    await ask(["Host: a", "X-Id: 1", "X-Id: 2"]);
    await ask(["Host: a", "X-Id: 1", "x-ID: 2"]);
    await ask(["Host: a", "Accept: b", "Accept: c"]);
    await ask(["Host: a", "Set-Cookie: b", "Set-Cookie: c"]);
    await ask(["Host: a", "7: b", "3: c"]);
    await ask(["Host: a", "constructor: b", "toString: c", "__proto__: d"]);
  }

  // What is done to one object is not seen in the next.
  await ask(usual);
  act = headers => {
    delete headers.accept;
    headers["x-more"] = "y";
    Object.defineProperty(headers, "host", { enumerable: false, writable: false });
    Object.freeze(headers);
  };
  for (let i = 0; i < 2; i++) await ask(usual);
  act = headers => Object.setPrototypeOf(headers, { inherited: 1 });
  await ask(usual);
  act = () => {};
  for (let i = 0; i < 2; i++) await ask(usual);

  // rawHeaders in front of headers.
  act = (headers, said, req) => {
    said.distinct = req.headersDistinct;
  };
  for (let i = 0; i < 2; i++) await ask(usual);
  act = () => {};

  globalThis.Bun?.gc(true);
  for (let i = 0; i < 2; i++) await ask(usual);
  console.log(JSON.stringify(first));
  server.close();
});
