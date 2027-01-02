// What a handler sees of a request, also of one that is malformed, too large or given up.
import { AsyncLocalStorage } from "node:async_hooks";
import { brief, checkpoint, describe, head, open, pattern, serve, show, until } from "./common.js";

const storage = new AsyncLocalStorage();
let waiting;
async function fetch(request, server) {
  const { method, url, headers } = request;
  if (url.endsWith("/unread")) return new Response("unread");
  if (url.endsWith("/wait")) return new Promise(resolve => (waiting = { request, resolve }));
  const text = await request.text();
  const { address, family } = server.requestIP(request);
  return Response.json([
    method,
    url,
    headers.get("x-a"),
    [...headers],
    text.length,
    text.slice(0, 9),
    address,
    family,
    storage.getStore(),
    this === server,
  ]);
}
using server = storage.run("outer", () => serve({ fetch, maxRequestBodySize: 2e7 }));

const LAST = "Connection: close";
const CHUNKED = "Transfer-Encoding: chunked";
for (const text of [
  head("GET /a/../b?c=%zz é", "X-A: 1", "x-a: 2", "Cookie: a=1", "Cookie: b=2", "X-Latin: \xe9", LAST),
  head("GET http://other/path", "X-A:  spaced ", LAST),
  head("OPTIONS *", LAST),
  head("PROPFIND /", LAST),
  head("UNKNOWN /", LAST),
  "GET /old HTTP/1.0\r\n\r\n",
  "GET / HTTP/1.1\r\n\r\n",
  "GET / HTTP/1.1\r\nHost: EXAMPLE:80\r\nConnection: close\r\n\r\n",
  "GET / HTTP/1.1\r\nHost: a/b\r\nConnection: close\r\n\r\n",
  "GET / HTTP/2.5\r\n\r\n",
  head("GET /", "Content-Length: 3", LAST) + "abc",
  head("POST /", "Content-Length: 3", "Expect: 100-continue", LAST) + "abc",
  head("POST /", CHUNKED, LAST) + "2;x=y\r\nab\r\n1\r\nc\r\n0\r\nTrailer: 1\r\n\r\n",
  head("POST /", CHUNKED, LAST) + "z\r\n",
  head("POST /", CHUNKED, "Content-Length: 5") + "0\r\n\r\n",
  head("POST /", "Content-Length: 1", "Content-Length: 2") + "ab",
  head("POST /", "Content-Length: -1"),
  head("POST /", "Content-Length: 20000001"),
  head("GET /", "Bad Name: 1"),
  head("GET /", "X-A: 1\n2"),
  head("GET /", `X-A: ${"a".repeat(20000)}`),
  head("POST /unread", "Content-Length: 3") + "abc" + head("GET /2") + head("GET /unread") + head("GET /4", LAST),
  head("POST /", "Content-Length: 3000000", LAST) + pattern(3e6),
])
  show(brief(text.slice(0, 200)), brief(await open(server, text).closed));

async function wait(...fields) {
  const client = open(server, head("POST /wait", ...fields));
  await until(() => waiting);
  const { request, resolve } = waiting;
  waiting = undefined;
  return { client, request, resolve };
}
{
  const { client, request, resolve } = await wait("Content-Length: 9");
  request.signal.onabort = () => show("abort", describe(request.signal.reason));
  show(server.pendingRequests, request.signal.aborted);
  client.socket.destroy();
  show(await request.text().catch(describe), server.requestIP(request));
  resolve(new Response(new ReadableStream({ cancel: () => show("not needed") })));
  await until(() => !server.pendingRequests);
}
{
  const { client, request, resolve } = await wait("Content-Length: 9", LAST);
  const text = request.text().catch(describe);
  checkpoint();
  resolve(new Response("early"));
  show(await text, brief(await client.closed), request.signal.aborted, request.url, [...request.headers]);
}
{
  const { client, request } = await wait(CHUNKED);
  client.send(`${(21e6).toString(16)}\r\n${pattern(21e6)}`);
  show(await request.text().catch(describe), describe(request.signal.reason), brief(await client.closed));
}
{
  // The server stops reading a body that nothing takes.
  const { client, request, resolve } = await wait("Content-Length: 20000000", LAST);
  client.socket.write(pattern(2e7));
  await new Promise(resolve => setTimeout(resolve, 100));
  show("waits", client.socket.writableLength > 0);
  let size = 0;
  for await (const chunk of request.body) size += chunk.length;
  resolve(new Response(`${size}`));
  show(brief(await client.closed));
}
{
  const { client, request, resolve } = await wait("Content-Length: 5000000", LAST);
  resolve(new Response(request.body));
  client.socket.write(pattern(5e6));
  show(brief(await client.closed));
}
