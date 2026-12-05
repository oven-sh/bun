// Each callback of the queries that cancel() ends runs in the async context of its own call.
import { AsyncLocalStorage } from "node:async_hooks";
import { Resolver } from "node:dns";

const storage = new AsyncLocalStorage<number>();
const silent = await Bun.udpSocket({ hostname: "127.0.0.1", port: 0 });
const resolver = new Resolver();
resolver.setServers([`127.0.0.1:${silent.port}`]);
for (const i of [1, 2, 3]) {
  resolver.resolve4("a.test", err => {
    if (storage.getStore() !== undefined) process.exitCode = 1;
    storage.enterWith(i);
    console.log(i, err?.code);
  });
}
resolver.cancel();
silent.close();
