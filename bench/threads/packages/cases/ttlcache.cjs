const { finish, same, sleep, together } = require("../lib.mjs");
const { TTLCache } = require("@isaacs/ttlcache");

async function work(id) {
  const cache = new TTLCache({ ttl: 100 });
  together();
  for (let i = 0; i < 20000; i++) {
    cache.set(i, `${id} ${i}`);
    same("value", cache.get(i), `${id} ${i}`);
    if (i % 500 === 0) await sleep(2);
  }
  for (let i = 0; i < 100 && cache.size; i++) await sleep(30);
  same("entries left", cache.size, 0);
}

finish(id => new Thread(work, id));
