// A server of the given kind, or a client, for crowds.test.ts.
import { readFileSync } from "node:fs";
import http from "node:http";
import http2 from "node:http2";
import net from "node:net";
import tls from "node:tls";
import { peak } from "./peak.mjs";

const [kind, hostname] = [process.argv[2], "127.0.0.1"];
const keys = process.env.KEYS ? JSON.parse(process.env.KEYS) : undefined;
const kept = [];
const megabytes = count => new Uint8Array(count << 20).fill(1);
const size = () => parseInt(readFileSync("/proc/" + process.pid + "/status", "utf8").split("RssAnon:")[1]) >> 10;
let [open, sent, jobs, overlaps] = [0, 0, 0, 0];
/** The bytes that unfinished uploads keep. */
let [held, mostHeld] = [0, 0];
let lastSocket;

function answer(path) {
  const [, name, value] = path.split("/");
  if (name === "bytes") return megabytes(+value);
  if (name === "fill") while (size() < +value) kept.push(megabytes(1));
  if (name === "keep") kept.push(megabytes(+value));
  if (name === "count") return "<" + ++open + ">";
  if (name === "job") ((overlaps += jobs++), queueMicrotask(() => jobs--));
  if (name === "overlaps") return "<" + overlaps + ">";
  if (name === "held") return "<" + mostHeld + ">";
  if (name === "close") lastSocket?.destroy();
  if (name === "drop") kept.length = 0;
  if (name === "work") Bun.sleepSync(+value);
  return "<" + (name === "peak" ? peak() : name === "open" ? open : sent) + ">";
}
/** Answers in the next turn, with the number of requests that were waiting for that when it began. */
const together = (respond, count = ++open) => setImmediate(() => (open--, respond("<" + count + ">")));
const listen = server => server.listen(0, hostname, () => console.log(server.address().port));

if (kind === "serve") {
  const respond = ({ url }) =>
    url.endsWith("/together")
      ? new Promise(resolve => together(text => resolve(new Response(text))))
      : new Response(answer(new URL(url).pathname));
  const fetch = request => (request.method === "GET" ? respond(request) : request.text().then(() => respond(request)));
  console.log(Bun.serve({ port: 0, hostname, http2: true, tls: keys, idleTimeout: 100, fetch }).port);
} else if (kind === "http3") {
  async function fetch(request) {
    if (request.method === "GET") return new Response(answer(new URL(request.url).pathname));
    return (open++, new Response("<" + (await request.blob()).size + ">"));
  }
  console.log(Bun.serve({ port: 0, hostname, http3: true, tls: keys, fetch }).port);
} else if (kind === "tls") {
  let failures = 0;
  // All clients go on with their handshakes while this waits for its standard input.
  const stall = () => (console.log(open), readFileSync(0));
  function accept() {
    if (++open === +process.argv[3]) setTimeout(() => setImmediate(() => setImmediate(() => setImmediate(stall))), 1);
    else if (open > +process.argv[3]) console.log(failures);
  }
  const server = tls.createServer(keys);
  listen(server.on("connection", accept).on("tlsClientError", () => failures++));
} else if (kind === "download") {
  async function download() {
    const body = (await fetch(process.argv[3])).blob();
    await (answer("/fill/320"), Bun.sleep(100));
    (console.error("filled"), answer("/drop"));
    console.log((await body).size >> 20, peak() <= 400);
  }
  download();
} else if (kind === "upload") {
  const createConnection = () => net.connect(JSON.parse(process.argv[3]));
  const session = http2.connect("http://a", { createConnection }).on("error", () => {});
  const [large, small] = [0, 1].map(() => session.request({ ":method": "POST" }).on("error", () => {}));
  large.on("response", headers => console.log(headers[":status"])).resume();
  // The peer answers and closes while this waits for its standard input.
  const goOn = () => (console.error("full"), readFileSync(0), small.write("more"));
  session.on("ping", () => (large.write(megabytes(32)), setTimeout(() => setImmediate(goOn), 1)));
} else if (kind === "http2") {
  function respond(stream, headers) {
    if (headers[":path"] === "/together") return together(text => (stream.respond(), stream.end(text)));
    const body = answer(headers[":path"]);
    const count = body.length >> 20;
    stream.on("error", () => {}).respond();
    (stream.write(body, () => (sent += count)), stream.end());
  }
  function receive(stream, headers) {
    if (headers[":method"] === "GET") respond(stream, headers);
    else stream.resume().on("end", () => respond(stream, headers));
  }
  const server = keys ? http2.createSecureServer(keys) : http2.createServer({ maxSessionMemory: 1000 });
  listen(server.on("connection", socket => (lastSocket = socket)).on("stream", receive));
} else {
  function respond(request, response) {
    if (request.method === "GET") return response.end(answer(request.url));
    let chunks = (open++, []);
    const hold = bytes => (chunks.push(bytes), (mostHeld = Math.max(mostHeld, (held += bytes.length))));
    request.on("data", chunk => request.method === "PUT" || hold(Buffer.concat(Array(8).fill(chunk))));
    function close() {
      for (const bytes of chunks) held -= bytes.length;
      (open--, (chunks = []));
    }
    request.on("error", () => {}).on("close", close);
  }
  // On a busy machine, thousands of others take seconds to connect.
  listen(http.createServer({ keepAliveTimeout: 0 }, respond));
}
