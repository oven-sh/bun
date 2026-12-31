import { AsyncLocalStorage } from "node:async_hooks";
const als = new AsyncLocalStorage();
const seen = [];
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const id = new URL(request.url).pathname;
    seen.push(String(als.getStore()));
    als.enterWith(id);
    await Bun.sleep(5);
    return new Response(als.getStore() === id ? "own" : "another's");
  },
});
als.enterWith("body");
const answers = await Promise.all(["a", "b", "c", "d"].map(async id => (await fetch(server.url + id)).text()));
console.log(seen.join(), answers.join(), als.getStore());
server.stop();
