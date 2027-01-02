// The engine gathers each body in a buffer that grows.
import { peak } from "./peak.mjs";

async function answer(request) {
  const bytes = await request.bytes();
  return new Response(String(bytes.length ? Bun.hash.crc32(bytes) : peak()));
}
console.log(Bun.serve({ port: 0, hostname: "127.0.0.1", maxRequestBodySize: 1e9, fetch: answer }).port);
