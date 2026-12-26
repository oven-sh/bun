// Headers, Request, Response and Blob.

import { bytes, chunk, fields, nothing, pick, record, repeat, source, text } from "./common.js";

function answer(request) {
  const n = +request.url.split("=")[1];
  request.headers.get("accept");
  if (request.method !== "GET") return request[pick(["json", "text", "arrayBuffer"], n)]().then(() => Response.json(n));
  return pick(
    [
      () => new Response(text(n)),
      () => Response.json(record(n), { status: 201, headers: fields(n) }),
      async () => new Response(bytes(n), { headers: new Headers(fields(n)) }),
      () => new Response(null, { status: 204 }),
      () => new Response(source(4, bytes)),
      async () => new Response(text(n), { status: 404, headers: fields(n) }),
      () => new Response(Bun.gzipSync(text(n)), { headers: { "content-encoding": "gzip" } }),
    ],
    n,
  )();
}
await repeat(8000, async n => {
  const headers = new Headers(n % 2 ? fields(n) : Object.entries(fields(n)));
  (headers.set("X-Count", n), headers.append("Vary", "a"), headers.has("etag") && headers.delete("ETag"));
  n % 2 ? Object.fromEntries(headers) : headers.forEach(nothing);
  const init = n % 5 ? { headers } : { method: "POST", body: "[]" };
  const response = await answer(new Request("http://example.com/?n=" + n, init));
  await (n % 4 ? response : new Response(response.clone().body, response)).text();
  await new Blob([chunk(n)]).text();
});
