// As data.mjs, for the engine, files, codecs and streams. Then a server has more output waiting than the heap has room for.
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import { promisify } from "node:util";
import vm from "node:vm";
import zlib from "node:zlib";
import { digest, leave, MB, refused, release, report } from "./room.mjs";

const bytes = Buffer.alloc(48 * MB, "abc");
const [gzip, query] = [zlib.gzipSync(bytes), Buffer.alloc(3 * MB, "a=b&").toString()];
const engine = vm.runInThisContext(`({ now: n => "ab".repeat(n), later: async n => "ab".repeat(await n) })`);
const body = () => new Response(ReadableStream.from(Array(48).fill(bytes.subarray(0, MB))));
fs.writeFileSync("large", bytes);
const actions = [
  () => engine.now(24 * MB),
  () => engine.later(24 * MB),
  () => fs.readFileSync("large"),
  () => fs.promises.readFile("large", "utf8"),
  () => Bun.file("large").bytes(),
  () => Bun.spawn(["cat", "large"]).stdout.text(),
  () => zlib.gunzipSync(gzip),
  () => promisify(zlib.gunzip)(gzip),
  () => body().bytes(),
  () => body().text(),
  () => [new URLSearchParams(query).size],
];
const perform = async action => digest(await action());

async function serveCrowd(count) {
  const server = http.createServer((request, response) => response.end(Buffer.alloc(4 * MB, request.url)));
  await once(server.listen(0, "127.0.0.1"), "listening");
  const responses = [];
  for (let n = 0; n < count; n++)
    responses.push((await once(http.get(`http://127.0.0.1:${server.address().port}/${n}`), "response"))[0]);
  for (const response of responses) {
    let sum = 0;
    for await (const chunk of response) sum = zlib.crc32(chunk, sum);
    console.log(sum);
  }
  server.close();
}

leave(32);
const firsts = [];
for (const action of actions) firsts.push(await perform(action).catch(refused));
await serveCrowd(24);
release();
for (const [n, action] of actions.entries()) report(n, firsts[n], await perform(action));
