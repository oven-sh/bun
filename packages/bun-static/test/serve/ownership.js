// The bytes of a long body are freed once they are sent or decoded. Whatever else has them keeps its own.
import { brief, checkpoint, describe, head, open, pattern, serve, show } from "./common.js";

const json = size => new TextEncoder().encode(JSON.stringify({ text: `${pattern(size)}`, other: "é" }));
const sum = value => Bun.hash.crc32(typeof value === "string" || value.byteLength ? value : JSON.stringify(value));
let respond;
using server = serve({ fetch: request => respond(request) });
const post = body => fetch(server.url, { method: "POST", body });
for (const size of [9000, 3e5, 7e6]) {
  const [bytes, kept] = [json(size), []];
  const keep = value => (kept.push(value), value);
  for (respond of [
    () => new Response(bytes),
    () => new Response(bytes.buffer),
    () => keep(new Response(bytes)).clone(),
    async () => new Response(keep(await new Response(bytes).blob())),
    async request => new Response(keep(await request.bytes())),
    async request => new Response(keep(await request.arrayBuffer())),
    async request => new Response(keep(await request.text())),
    async request => Response.json(keep(await request.json())),
    async request => new Response(await keep(request).clone().text()),
    async request => new Response(new Blob(await Array.fromAsync(request.body))),
  ])
    for (const how of ["text", "json", "bytes"]) keep(await (await post(bytes))[how]());
  const sums = [sum(bytes)];
  for (const value of kept) sums.push(sum(value.bytes ? await value.bytes() : value));
  show(size, sums.length, [...new Set(sums)]);
  checkpoint();
}

respond = async request => {
  const { value } = await request.body.getReader().read();
  return Response.json([value.constructor.name, value.byteOffset, value.buffer.byteLength]);
};
show(await (await post("chunk")).text());
respond = async request => new Response(await request.json().catch(describe));
show(await (await post("\ufeff")).text());
for (const body of [new Response("\ufeff"), new Blob(["\ufeff"])]) show(await body.json().catch(describe));

// The server remembers the latest host.
respond = request => new Response(request.url);
for (const host of ["a.test", "a.test", "A.test", "a.test:80", "", "a/b", "a.test", "b.test:81", "b.test:81"])
  for (const target of ["/", "/a/../{b}"])
    show(brief(await open(server, head(`GET ${target}`, "Connection: close").replace("example", host)).closed));
