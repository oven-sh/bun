// Large bodies while there is little room. Plain Bun has no such limit, so only a wrong outcome is printed.
import { head, open, serve, show } from "./common.js";

const isStatic = !!process.env.BUN_STATIC_STATS;
async function upload(read, framing, bytes) {
  let result;
  const fetch = async request => ((result = await read(request).catch(error => error)), new Response());
  using server = serve({ fetch, idleTimeout: 0 });
  const client = open(server, head("PUT /", framing, "Connection: close"));
  client.socket.write(bytes);
  return (await client.closed, result);
}

{
  const bytes = Buffer.concat([Buffer.alloc(6e5, "1\r\na\r\n1\r\nb\r\n"), Buffer.from("0\r\n\r\n")]);
  const chunks = await upload(request => Array.fromAsync(request.body), "Transfer-Encoding: chunked", bytes);
  show("tiny chunks", Buffer.concat(chunks).equals(Buffer.alloc(1e5, "ab")), !isStatic || chunks.length < 1e4);
}
if (isStatic && !process.env.IS_ASAN && !process.env.ENGINE_AT) {
  const [bytes, ballast] = [Buffer.alloc(1e6), []];
  try {
    while (ballast.length < 400) ballast.push(new Uint8Array(1e7));
  } catch {}
  ballast.length -= 5;
  for (const how of ["bytes", "text", "blob"]) {
    const result = await new Response(ReadableStream.from(Array(100).fill(bytes)))[how]().catch(error => error);
    if (!(result instanceof RangeError)) show("had room", how, ballast.length);
  }
}
