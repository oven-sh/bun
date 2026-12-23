import { checkpoint, log } from "./common.js";

const attempt = f => {
  try {
    return `${f()}`;
  } catch (error) {
    return error.code ?? error.name;
  }
};
for (const enumerable of [true, false]) {
  const record = { a: { toString: () => (Object.defineProperty(record, "b", { enumerable }), 1) }, b: 2 };
  log(`${new URLSearchParams(Object.defineProperty(record, "b", { enumerable: !enumerable }))}`);
}
log(`${new URLSearchParams({ "\ud800": 1, "a": 2, "\ud801": 3 })}`);
log(attempt(() => new URLSearchParams({ [Symbol()]: 1 })));
for (const C of [Response, Headers, Blob, FormData, ReadableStream, class extends WritableStream {}])
  log(...[function () {}.bind(), Object].map(target => `${Reflect.construct(C, [], target)}`));
for (const prepare of [() => {}, body => body.clone(), body => body.body]) {
  const body = new Response("\ud800");
  log((prepare(body), await body.text()));
}
checkpoint();

const response = new Response(Buffer.from("\ufeffa", "utf16le"));
log(response.body.locked, await response.text(), await new Response(Buffer.from("\ufeffa", "utf16le")).body.text());
log(attempt(() => new Response(Bun.file("/").stream()).clone()));

// The server removes a header that no longer describes the body, in the middle of an iteration.
{
  const headers = { "accept": "a", "content-encoding": "gzip", "content-type": "t/t", "x": "y" };
  using origin = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response(Bun.gzipSync("a"), { headers }),
  });
  const decoded = new Response(await (await fetch(origin.url)).blob(), { headers });
  const keys = decoded.headers.keys();
  log(keys.next(), keys.next());
  using proxy = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => decoded });
  log(await (await fetch(proxy.url)).text(), [...keys]);
}

TextDecoder.prototype.decode = () => "replaced";
log(await Array.fromAsync(new Blob(["a"]).stream().pipeThrough(new TextDecoderStream())));

// A WebSocket normalizes the values of its headers again, and fetch does not.
{
  const heads = [];
  const data = (socket, bytes) => (heads.push(/x-a:.*/.exec(bytes)?.[0]), socket.end());
  using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data } });
  const [url, headers] = [`http://127.0.0.1:${server.port}`, new Headers({ "x-a": "1" })];
  headers.append("x-a", "");
  for (const options of [{ headers }, { proxy: { url, headers } }]) {
    await new Promise(resolve => (new WebSocket(url, options).onclose = resolve));
    await fetch(url, options).catch(() => {});
  }
  log(heads);
}

for (const first of ["\ufffd", "\ud800"]) {
  const record = Object.fromEntries(Array.from({ length: 3e5 }, (_, n) => [first + n, "a"]));
  const query = new URLSearchParams({ ...record, "\udc001": "b" });
  log(query.size, query.get("\ufffd1"));
}
