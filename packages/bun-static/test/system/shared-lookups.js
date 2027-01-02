// Equal lookups that are under way share an answer.

import { AsyncLocalStorage } from "node:async_hooks";
import dns from "node:dns";

const storage = new AsyncLocalStorage();
process.on("uncaughtException", error => console.log(error.message));
for (let round = 0; round < 20; round++) {
  const { promise, resolve } = Promise.withResolvers();
  for (let n = 0; n < 3; n++)
    storage.run(n, dns.lookup, "localhost", { all: true }, (error, list) => {
      console.log(n, storage.getStore(), error, typeof list.pop().address, Bun.peek.status(shared));
      if (n === round) throw new Error("thrown");
      if (n) setTimeout(resolve, 1);
    });
  const shared = Bun.dns.lookup("localhost", { backend: "system" });
  await promise;
}
