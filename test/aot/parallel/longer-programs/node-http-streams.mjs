// A program that runs for a while: node:http with transforms and gzip on both sides.
import http from "node:http";
import { Transform, pipeline } from "node:stream";
import { createGzip, gunzipSync } from "node:zlib";
let seen = 0;
const server = http.createServer((req, res) => {
  seen++;
  const upper = new Transform({
    transform(chunk, _, done) {
      done(null, chunk.toString().toUpperCase());
    },
  });
  res.setHeader("x-n", seen);
  if (req.url.startsWith("/zip")) {
    res.setHeader("content-encoding", "identity");
    pipeline(req, upper, createGzip(), res, () => {});
  } else if (req.url === "/fail") {
    res.statusCode = 500;
    res.end("failed");
  } else pipeline(req, upper, res, () => {});
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
const { port } = server.address();
const agent = new http.Agent({ keepAlive: true, maxSockets: 10 });
const send = (path, body) =>
  new Promise((done, fail) => {
    const req = http.request({ port, host: "127.0.0.1", path, method: "POST", agent }, res => {
      const parts = [];
      res.on("data", c => parts.push(c));
      res.on("end", () => done({ status: res.statusCode, body: Buffer.concat(parts), n: res.headers["x-n"] }));
    });
    req.on("error", fail);
    for (let i = 0; i < body.length; i += 50) req.write(body.slice(i, i + 50));
    req.end();
  });
let total = 0,
  codes = {};
for (let i = 0; i < 100; i++) {
  const all = await Promise.all(
    Array.from({ length: 10 }, (_, k) =>
      send(k === 9 ? "/fail" : k % 3 ? "/x" : "/zip", ("text " + i + "-" + k + " ").repeat(1 + ((k * 7) % 20))),
    ),
  );
  all.forEach((r, k) => {
    codes[r.status] = (codes[r.status] ?? 0) + 1;
    const text = k === 9 ? r.body : k % 3 ? r.body : gunzipSync(r.body);
    total += text.length + text[text.length - 2];
  });
}
console.log(total, JSON.stringify(codes), seen);
agent.destroy();
server.close();
