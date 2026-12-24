// A server of the given kind for crowds.test.ts.
import { readFileSync } from "node:fs";
import http from "node:http";
import http2 from "node:http2";
import { peak } from "./peak.mjs";

const [kind, hostname] = [process.argv[2], "127.0.0.1"];
const kept = [];
const megabytes = count => new Uint8Array(count << 20).fill(1);
const size = () => parseInt(readFileSync("/proc/" + process.pid + "/status", "utf8").split("RssAnon:")[1]) >> 10;
let [open, sent] = [0, 0];

function answer(path) {
  const [, name, value] = path.split("/");
  if (name === "bytes") return megabytes(+value);
  if (name === "fill") while (size() < +value) kept.push(megabytes(1));
  if (name === "work") Bun.sleepSync(+value);
  return "<" + (name === "peak" ? peak() : name === "open" ? open : sent) + ">";
}
const listen = server => server.listen(0, hostname, () => console.log(server.address().port));

if (kind === "serve") {
  const fetch = request => new Response(answer(new URL(request.url).pathname));
  console.log(Bun.serve({ port: 0, hostname, http2: true, idleTimeout: 100, fetch }).port);
} else if (kind === "http2") {
  function respond(stream, headers) {
    const body = answer(headers[":path"]);
    const count = body.length >> 20;
    stream.on("error", () => {}).respond();
    (stream.write(body, () => (sent += count)), stream.end());
  }
  listen(http2.createServer({ maxSessionMemory: 1000 }).on("stream", respond));
} else {
  function respond(request, response) {
    if (request.method === "GET") return response.end(answer(request.url));
    let chunks = (open++, []);
    request.on("data", chunk => chunks.push(Buffer.concat(Array(8).fill(chunk))));
    request.on("error", () => {}).on("close", () => (open--, (chunks = [])));
  }
  listen(http.createServer(respond));
}
