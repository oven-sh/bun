import { peak } from "./peak.mjs";

const kept = [];
let pages = 0;
const routes = {
  "/peak": peak,
  "/spread": async request => (pages = [...(await request.text())].lastIndexOf("a")),
  "/size": () => process.memoryUsage.rss() >> 20,
  "/fill"() {
    for (let n = 0; n < 140; n++) kept.push(Buffer.alloc(8e6, n + ",").toString());
  },
  "/page": () => kept[pages++],
  "/form": async request => (await request.formData()).has("a"),
  async "/slowForm"(request) {
    const form = await request.formData();
    return (await Bun.sleep(20), form.has("a"));
  },
  "/json": async request => typeof (await request.json()),
  "/bytes": async request => JSON.stringify(Buffer.from(await request.arrayBuffer())).length,
};
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  // This needs the engine.
  ...(process.argv[2] === "engine" && { http2: true }),
  fetch: async request => new Response(String(await routes[new URL(request.url).pathname](request))),
});
console.log(server.port);
