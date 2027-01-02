// The headers that a subscriber gives to a request are arrays of static code.
import { subscribe } from "node:diagnostics_channel";

using server = Bun.serve({
  port: 0,
  fetch: ({ headers }) => Response.json([headers.get("x-own"), headers.get("x-added")]),
});
let change;
subscribe("undici:request:create", ({ request }) => change(request));
for (change of [
  request => (request.headers = [...request.headers]),
  request => (request.headers = [...request.headers, "x-added", "a"]),
  request => request.headers.push("x-added", ["a", "b"]),
  request => request.addHeader("x-added", ["a", "b"]),
])
  console.log(await (await fetch(server.url, { headers: { "x-own": "1" } })).text());
