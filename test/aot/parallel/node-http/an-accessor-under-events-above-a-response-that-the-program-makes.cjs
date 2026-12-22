const http = require("node:http"),
  net = require("node:net");
const GET = "GET / HTTP/1.1\r\nHost: a\r\n\r\n";
const log = [],
  made = new WeakMap();
const lay = (P, name, setter) =>
  Object.defineProperty(P, "_events", {
    configurable: true,
    get() {
      let e = made.get(this);
      if (e === undefined) made.set(this, (e = { __proto__: null, [name]: () => log.push(name) }));
      return e;
    },
    ...(setter && {
      set(v) {
        made.set(this, v);
      },
    }),
  });
process.on("uncaughtException", e => {
  console.log("uncaught", e.constructor.name, log.join());
  process.exit(0);
});
const run = () => {
  const server = http.createServer((q, r) => r.end("x"));
  server.listen(0, "127.0.0.1", () => {
    const s = net.connect(server.address().port, "127.0.0.1");
    let n = 0;
    s.on("data", () => setTimeout(() => (++n < 2 ? s.write(GET) : (console.log(log.join()), process.exit(0))), 40));
    s.write(GET);
  });
};
lay(http.OutgoingMessage.prototype, "x", false);
try {
  const r = new http.ServerResponse({ method: "GET" });
  r.on("a", () => log.push("heard"));
  r.emit("a");
  console.log(log.join(), "x" in r._events);
} catch (e) {
  console.log(e.constructor.name);
}
