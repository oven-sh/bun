// An HTTP handler in TypeScript. The parser and the filters are native.
import { BadImage, Picture } from "./image.ts";

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    try {
      const picture = Picture.parse(await request.bytes()), radius = Number(new URL(request.url).searchParams.get("blur"));
      const small = picture.blurred(radius).halved();
      return new Response(small.file(), { headers: { "x-size": `${small.width}x${small.height}` } });
    } catch (e) {
      return new Response(e instanceof BadImage ? e.message : "Cannot do that", { status: e instanceof BadImage ? 400 : 422 });
    }
  },
});

const sample = new Picture(1024, 768);
for (let i = 0; i < sample.pixels.length; i++) sample.pixels[i] = (i * 7) ^ (i >> 9);
const file = sample.file(), post = (body: Uint8Array | string, blur: number) => fetch(`${server.url}?blur=${blur}`, { method: "POST", body });

const start = performance.now();
let sum = 0;
for (let i = 0; i < Number(process.argv[2] ?? 100); i++) {
  const reply = await post(file, 1 + (i % 8));
  sum ^= Bun.hash.crc32(await reply.bytes());
  if (i === 0) console.log(reply.status, reply.headers.get("x-size"));
}
console.error(`${(performance.now() - start).toFixed(0)} ms`);
console.log(sum);
for (const bad of ["GIF89a", "P5 0 0 255 ", "P5 9 9 255 abc"]) console.log(await (await post(bad, 1)).text());
server.stop();
