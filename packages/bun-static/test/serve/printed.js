import { inspect } from "node:util";
import { ask, checkpoint, head, open, serve, show } from "./common.js";

function print(...values) {
  for (const x of values)
    for (const text of [Bun.inspect(x), Bun.inspect([x], { colors: true, compact: true }), inspect(x)])
      show(text.replaceAll(server.port, "PORT"));
}
using server = serve({
  routes: {
    "/socket": request => void server.upgrade(request, { data: { user: 1 } }),
    "/:name": request => (print(request.params, request.cookies), show(Bun.inspect(request)), new Response()),
  },
  websocket: { open: ws => (ws.subscribe("all"), print(ws), ws.terminate(), print(ws)), message() {} },
});
checkpoint();
print(server, new Bun.Cookie("a", "b", { expires: 1e9 }), new Bun.CookieMap());
await ask(server, "GET /a", "Cookie: a=b; c=d");
const upgrade = ["Upgrade: websocket", "Connection: Upgrade", "Sec-WebSocket-Version: 13"];
await open(server, head("GET /socket", ...upgrade, "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==")).closed;
