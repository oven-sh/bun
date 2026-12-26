import { writeFile } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import { peak } from "./peak.mjs";

const kept = [];
const megabytes = count => new Uint8Array(count << 20).fill(1);
const { promise: haveAllCome, resolve } = Promise.withResolvers();
let [arrivals, text] = [0, ""];
const meet = count => (++arrivals === count && resolve(), haveAllCome);

async function answer(path, read) {
  const [, name, value] = path.split("/");
  if (name === "peak") return peak();
  if (name === "upload") return await read();
  if (name === "creep") return (++arrivals % 2500 || kept.push(megabytes(1)), "ok");
  if (name === "meet") return (await meet(+value), "ok");
  if (name === "fill") {
    while (peak() < +value) kept.push(megabytes(1));
    return "ok";
  }
  if (name === "work" || name === "share") {
    const bytes = megabytes(name === "work" ? 4 : 1);
    await (name === "work" ? Bun.sleep(+value) : meet(+value));
    return bytes.at(-1) ? "ok" : "wrong";
  }
  if (name === "keep") {
    const size = await read(kept);
    return (await meet(+value), size);
  }
  if (name === "json") return (await read(undefined, true)).length;
  text ||= Buffer.alloc(4e6, "abc").toString();
  const post = async () => (await fetch("http://127.0.0.1:" + value, { method: "POST", body: text })).text();
  const results = await Promise.all(
    Array.from({ length: 60 }, (_, n) => (name === "post" ? post() : writeFile(n ? "/dev/null" : "written", text))),
  );
  return results.every(x => !x || x === "ok") ? "ok" : "wrong";
}

const kind = process.argv[2];
if (kind === "serve") {
  async function fetch(request) {
    async function read(list, isJSON) {
      if (isJSON) return request.json();
      const bytes = await request.bytes();
      return (list?.push(bytes), bytes.length);
    }
    return new Response("" + (await answer(new URL(request.url).pathname, read).catch(() => "failed")));
  }
  console.log(Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 100, fetch }).port);
} else {
  async function respond(request, response) {
    const read = async () => Buffer.concat(await request.toArray()).length;
    response.end("" + (await answer(request.url, read).catch(() => "failed")));
  }
  function accept(socket) {
    const reply = async head => socket.end("HTTP/1.0 200 OK\r\n\r\n" + (await answer(String(head).split(" ")[1])));
    socket.on("error", () => {}).once("data", reply);
  }
  const server = kind === "http" ? http.createServer(respond) : net.createServer(accept);
  server.listen(0, "127.0.0.1", () => console.log(server.address().port));
}
