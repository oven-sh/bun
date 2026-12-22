// The bridge goes on with the originals of the globals that the program has wrapped or deleted.
import { runInThisContext } from "node:vm";

async function* body() {
  yield "a";
  yield "b";
}
async function main() {
  const [send, url, date, bytes] = [fetch, new URL("http://a/?b"), new Date(5), Buffer.from("c")];
  globalThis.fetch = (...args) => send(...args);
  globalThis.Request = class extends Request {};
  globalThis.Response = class extends Response {};
  using server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async r => new Response(await r.text()) });
  console.log(await (await fetch(server.url.href, { method: "POST", body })).text());
  console.log(await new Request(url.href, { method: "POST", body }).text(), await new Response(body).text());

  globalThis.Date = class extends Date {};
  delete globalThis.fetch;
  delete globalThis.performance;
  delete globalThis.URL;
  console.log(runInThisContext("(...values) => JSON.stringify(values)")(url, date, bytes));
}
setTimeout(main);
