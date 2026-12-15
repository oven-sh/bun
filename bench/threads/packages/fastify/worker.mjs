import Fastify from "fastify";
export const url = await Fastify()
  .post("/", async r => r.body.length)
  .listen({ port: 0, host: "127.0.0.1" });
if (!Bun.isMainThread) postMessage(url);
