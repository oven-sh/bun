import { finish, same, sleep, together } from "../lib.mjs";
import { LRUCache } from "lru-cache";

async function work(id) {
  const cache = new LRUCache({ max: 500, ttl: 100, ttlAutopurge: true });
  together();
  // The constructor sets and checks a static flag, Stack.#constructing.
  for (let i = 0; i < 10000; i++) same("value", new LRUCache({ max: 4 }).set(i, id).get(i), id);
  for (let i = 0; i < 20000; i++) {
    cache.set(i, `${id} ${i}`);
    same("value", cache.get(i) ?? `${id} ${i}`, `${id} ${i}`);
    if (i % 500 === 0) await sleep(2);
  }
  for (let i = 0; i < 100 && cache.size; i++) await sleep(30);
  same("entries left", cache.size, 0);
}

await finish(id => new Thread(work, id));
