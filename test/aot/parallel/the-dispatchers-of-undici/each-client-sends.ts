// Bun's client, undici's client with its parser in WebAssembly, and what sits on top of them.
import { Agent, MockAgent, Pool, RetryAgent, interceptors, request, setGlobalDispatcher } from "undici";
import { once } from "node:events";
import { createServer } from "node:http";

await using server = createServer((req, res) => res.end(req.rawHeaders.includes("Host") ? "bun" : "undici"));
await once(server.listen(0, "127.0.0.1"), "listening");
const origin = "http://127.0.0.1:" + (server.address() as any).port;

for (const dispatcher of [
  new Agent({ headersTimeout: 60_000, keepAliveTimeout: 1 }),
  new Agent({ connections: 1 }),
  new Pool(origin),
  new RetryAgent(new Agent().compose(interceptors.redirect({ maxRedirections: 1 }))),
]) {
  const fetched = await (await fetch(origin, { dispatcher } as object)).text();
  console.log(dispatcher.constructor.name, fetched, await (await request(origin, { dispatcher })).body.text());
  await dispatcher.close();
}

const mock = new MockAgent();
mock.get(origin).intercept({ path: "/" }).reply(200, "mock");
setGlobalDispatcher(mock);
console.log(await (await request(origin)).body.text());
server.closeAllConnections();

/* Output:
Agent bun bun
Agent undici undici
Pool undici undici
RetryAgent bun bun
mock
*/
