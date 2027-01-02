import { ask, checkpoint, serve, show } from "./common.js";

const server = serve({
  fetch(request) {
    if (request.url.endsWith("/exit")) process.exit();
    return new Response("alive");
  },
});
process.on("exit", () => show(server.pendingRequests, server.stop(true), server.pendingRequests));
await ask(server, "GET /");
// The engine says what is wrong, and the server goes on.
if (process.env.ENGINE_AT) {
  try {
    server.reload({ routes: { "/": 1 } });
  } catch (error) {
    show(error.code);
  }
  await ask(server, "GET /");
}
checkpoint();
await ask(server, "GET /exit");
