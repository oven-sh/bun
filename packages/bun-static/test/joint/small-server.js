// A small server. The engine's own collections make the objects of its requests old while they have handles.
import { readFileSync } from "node:fs";

const own = () => +/RssAnon:\s*(\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1];
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/size") return new Response(String(own()));
    return new Response(
      await Promise.resolve(url.pathname + url.searchParams.get("n") + request.headers.get("cookie")),
    );
  },
});
console.log(server.port);
