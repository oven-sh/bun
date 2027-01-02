// The timers of uWebSockets have steps of four seconds.
import { brief, checkpoint, head, open, serve, show, until } from "./common.js";

async function* emptyChunks() {
  for (;;) yield new Promise(resolve => setTimeout(resolve, 100, ""));
}
const server = serve({
  idleTimeout: 1,
  fetch(request) {
    if (request.url.endsWith("/idle")) return new Response("idle");
    if (request.url.endsWith("/empty")) return new Response(emptyChunks());
    if (request.url.endsWith("/patient")) return (server.timeout(request, 0), others.then(() => new Response("late")));
    return new Promise(resolve => (request.signal.onabort = () => (aborted++, resolve())));
  },
});
let aborted = 0;
const starts = [
  head("GET /empty"),
  "GET / HT",
  head("GET /idle"),
  head("GET /"),
  head("POST /", "Content-Length: 2") + "a",
];
const others = Promise.all(starts.map(start => open(server, start).closed));
const patient = open(server, head("GET /patient", "Connection: close"));
await until(() => server.pendingRequests === 4);
checkpoint();
show(...(await others).map(brief), brief(await patient.closed), aborted);
server.stop();
