import { readAll } from "./burst.mjs";

const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async () => (await readAll(), new Response()) });
await fetch(server.url);
server.stop(true);
