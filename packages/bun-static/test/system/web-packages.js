// Bun's own versions of node-fetch, isomorphic-fetch, abort-controller and undici.

import AbortController from "abort-controller";
import isomorphic from "isomorphic-fetch";
import nodeFetch, { AbortError, FetchError, FormData, Headers, Request, Response } from "node-fetch";
import http from "node:http";
import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import undici, { request } from "undici";

const show = (...all) => console.log(JSON.stringify(all));
async function main() {
  const server = http.createServer(async (request, response) => {
    const { url, method, headers } = request;
    if (url === "/never") return;
    if (url === "/moved") return response.writeHead(302, { location: "/" }).end();
    if (url === "/none") return response.writeHead(204).end();
    if (url === "/gzip") return response.writeHead(200, { "content-encoding": "gzip" }).end(gzipSync("a".repeat(99)));
    const size = Buffer.concat(await Array.fromAsync(request)).length;
    response.sendDate = false;
    response.setHeader("set-cookie", ["a=1", "b=2"]).end(JSON.stringify([method, size, Object.keys(headers)]));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;

  const response = await nodeFetch(url, { headers: new Headers({ a: "b" }) });
  show(response instanceof Response, response instanceof globalThis.Response, response.type, response.headers.raw());
  show(await response.clone().json(), `${await response.clone().buffer()}`, response.body instanceof Readable);
  show(`${await response.body.toArray()}`, response.bodyUsed);
  const form = new FormData();
  form.append("a", "b");
  for (const body of ["text", Buffer.alloc(3), form, new URLSearchParams("a=b"), Readable.from(["a", "b"])])
    show(await (await nodeFetch(url, { method: "POST", body, agent: new http.Agent(), compress: true })).json());
  show(await (await nodeFetch(new Request(url, { method: "PUT", body: "a" }))).json(), new Request("/a").url);
  for (const compress of [true, false]) show((await (await nodeFetch(url + "gzip", { compress })).buffer())[0]);
  show(await (await nodeFetch(url + "none")).body.toArray(), (await nodeFetch(url + "moved")).redirected);
  show(await new Response(Readable.from([Buffer.from("a")])).text(), Response.json(1).headers.raw());
  const fail = e => show(e.name, e.type, e.code, e instanceof FetchError, e instanceof AbortError);
  await nodeFetch(url + "moved", { redirect: "error" }).catch(fail);
  await nodeFetch("http://127.0.0.1:2").catch(fail);
  const aborter = new AbortController();
  setTimeout(() => aborter.abort(), 5);
  await nodeFetch(url + "never", { signal: aborter.signal }).catch(fail);

  const namespace = await import("node-fetch");
  show(Object.keys(namespace), namespace.default === nodeFetch, require("node-fetch") === nodeFetch);
  show(typeof process.getBuiltinModule("node-fetch"), process.getBuiltinModule("undici") === undici);
  show(await (await isomorphic(url)).json(), isomorphic.default === isomorphic);

  const { statusCode, headers, body } = await request(url, { body: "abc", query: { a: 1 } });
  show(statusCode, headers, await body.json(), `${await (await request(url)).body.toArray()}`);
  show(Object.keys(undici), undici.fetch === fetch, undici.Headers === globalThis.Headers, undici.URL === URL);
  show(await (await undici.fetch(url, { dispatcher: new undici.Agent() })).json());
  (server.close(), server.closeAllConnections());
}
main();
