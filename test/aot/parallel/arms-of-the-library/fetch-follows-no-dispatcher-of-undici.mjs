import { EnvHttpProxyAgent, ProxyAgent, getGlobalDispatcher, setGlobalDispatcher } from "undici";
using server = Bun.serve({ port: 0, fetch: () => new Response("straight") });
using proxy = Bun.serve({ port: 0, fetch: () => new Response("through the proxy") });
console.log(new ProxyAgent() instanceof ProxyAgent);
for (const dispatcher of [new ProxyAgent(proxy.url.href), new EnvHttpProxyAgent({ httpProxy: proxy.url.href })]) {
  setGlobalDispatcher(dispatcher);
  console.log(getGlobalDispatcher() === dispatcher, await (await fetch(server.url)).text());
}
