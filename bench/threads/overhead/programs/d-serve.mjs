import { Pool } from "./lib/pool.mjs";
import { makeOrders, summarize } from "./lib/work.mjs";
import { createHash } from "node:crypto";
import path from "node:path";
import { EventEmitter } from "node:events";
import querystring from "node:querystring";
import { format } from "node:util";
import { AsyncLocalStorage } from "node:async_hooks";
const pool = new Pool(2),
  events = new EventEmitter(),
  context = new AsyncLocalStorage(),
  log = [],
  sessions = new Map();
events.on("request", entry => {
  log.push(format("%s %s %d", entry.method, entry.path, context.getStore().id));
  if (log.length > 100) log.shift();
});
function report(orders) {
  const rows = orders.map(summarize);
  return { rows, tag: createHash("sha1").update(JSON.stringify(rows)).digest("hex") };
}
const routes = {
  async "/report"(request) {
    return Response.json(await pool.run(report, await request.json()));
  },
  "/session"(request, query) {
    const session = sessions.get(query.user) ?? { user: query.user, visits: 0 };
    session.visits++;
    sessions.set(query.user, session);
    return Response.json({ ...session, rows: [] });
  },
};
let requests = 0;
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: request =>
    context.run({ id: ++requests }, () => {
      const url = new URL(request.url),
        route = path.normalize(url.pathname);
      events.emit("request", { method: request.method, path: route });
      return routes[route](request, querystring.parse(url.search.slice(1)));
    }),
});
const body = JSON.stringify(makeOrders(20));
let sum = 0;
for (let i = 0; i < 4000; i++) {
  const got = await (
    await (i & 3
      ? fetch(server.url + "session?x=1&user=u" + (i % 50))
      : fetch(server.url + "report", { method: "POST", body }))
  ).json();
  sum += got.rows.length + (got.visits ?? got.tag.length);
}
server.stop(true);
pool.close();
console.log(sum, log.length);
