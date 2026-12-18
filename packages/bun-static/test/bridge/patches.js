// Changes to host APIs reach the engine.
import fs from "node:fs";
import http from "node:http";
import stream from "node:stream";

// During the build
{
  const { open } = fs,
    { emit } = http.Server.prototype;
  fs.open = function (...a) {
    console.log("open");
    return open.apply(this, a);
  };
  http.Server.prototype.emit = function (n, ...a) {
    console.log(n);
    return emit.call(this, n, ...a);
  };
  http.STATUS_CODES[299] = "Mine";
  stream.Readable.prototype.mine = () => 1;
}
// At run time
{
  Promise.resolve().then(() => console.log("job"));
  process.nextTick(() => console.log("tick"));
  const s = fs.createReadStream("/dev/null");
  console.log(s.mine(), new http.ServerResponse({}).writeHead(299).statusMessage);
  s.resume().on("close", () => {
    const server = http.createServer().listen(0, () => server.close());
  });
}

// A namespace keeps the original.
import os, * as originals from "node:os";
os.endianness = () => `<${originals.endianness()}>`;
console.log(os.endianness());
