// fetch() hands a dispatcher of undici to the library, which calls the lookup of the program.
// Env: NO_PROXY=*
// @ts-ignore
import vercelFetch from "@vercel/fetch";
import { Agent, Pool, ProxyAgent, request, setGlobalDispatcher } from "undici";

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: request => new Response(new URL(request.url).hostname),
});

function lookup(hostname: string, options: { all?: boolean }, callback: Function) {
  console.log("lookup", hostname, options.all);
  if (hostname === "allowed.test") callback(null, [{ address: "127.0.0.1", family: 4 }]);
  else callback(new RangeError("refused"));
}

const show = (response: Promise<Response>) =>
  response
    .then(it => it.text())
    .catch(error => `${error.message}: ${error.cause.message}`)
    .then(console.log);

const dispatcher = new Agent({ connect: { lookup } as any });
await show(fetch(`http://allowed.test:${server.port}`, { dispatcher } as any));
await show(fetch(`http://localhost:${server.port}`, { dispatcher } as any));
await show(fetch(new Request(`http://localhost:${server.port}`, { dispatcher } as any).clone()));
console.log(await request(`http://localhost:${server.port}`, { dispatcher }).catch(error => error.name));
await show(fetch("http://proxied.test", { dispatcher: new ProxyAgent(server.url.href) } as any));
await show(fetch(server.url, { dispatcher: new Agent({ connect() {} }) } as any));
await show(fetch(server.url, { dispatcher: new Pool("http://other.test") } as any));
const headers = { "proxy-authorization": "secret" };
await show(fetch(server.url, { dispatcher: new ProxyAgent(server.url.href), headers } as any));

setGlobalDispatcher(dispatcher);
await show(fetch(`http://localhost:${server.port}`));
await show(vercelFetch()(server.url.href));

process.removeAllListeners("warning");
process.on("warning", warning => console.log((warning as any).code));
await show(fetch(server.url, { dispatcher: { dispatch() {} } } as any));
server.stop(true);
