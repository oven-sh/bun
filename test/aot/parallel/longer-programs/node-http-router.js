// A program that runs for a while: a router with middleware on node:http.
const http = require("node:http");
const { URL } = require("node:url");
function App() {
  const routes = [];
  const app = (req, res) => {
    const url = new URL(req.url, "http://x");
    let i = 0;
    const next = err => {
      if (err) {
        res.statusCode = err.status || 500;
        return res.end("error " + err.message);
      }
      while (i < routes.length) {
        const [method, re, keys, fn] = routes[i++];
        if (method !== "*" && method !== req.method) continue;
        const m = re.exec(url.pathname);
        if (!m) continue;
        req.params = {};
        for (let k = 1; k < m.length; k++) if (m[k] !== undefined) req.params[keys[k - 1]] = decodeURIComponent(m[k]);
        req.query = Object.fromEntries(url.searchParams);
        try {
          return fn(req, res, next);
        } catch (e) {
          return next(e);
        }
      }
      res.statusCode = 404;
      res.end("nothing at " + url.pathname);
    };
    next();
  };
  const add = (method, path, fn) => {
    const keys = [];
    routes.push([
      method,
      new RegExp("^" + path.replace(/:(\w+)(\?)?/g, (_, k, opt) => (keys.push(k), opt ? "([^/]*)" : "([^/]+)")) + "$"),
      keys,
      fn,
    ]);
    return app;
  };
  app.use = fn => (routes.push(["*", /^/, [], fn]), app);
  app.get = (p, f) => add("GET", p, f);
  app.post = (p, f) => add("POST", p, f);
  return app;
}
const store = {};
let logged = 0;
const app = App()
  .use((req, res, next) => {
    logged++;
    res.json = v => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(v));
    };
    next();
  })
  .get("/items/:id/:part?", (req, res) =>
    res.json({ ...req.params, value: store[req.params.id] ?? null, q: req.query }),
  )
  .post("/items/:id", (req, res, next) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", c => (body += c));
    req.on("end", () => {
      try {
        store[req.params.id] = JSON.parse(body);
        res.json(Object.keys(store).length);
      } catch (e) {
        next(Object.assign(e, { status: 400, message: "bad json" }));
      }
    });
  })
  .get("/boom", () => {
    throw new TypeError("boom");
  });
const server = http.createServer(app).listen(0, "127.0.0.1", async () => {
  const base = "http://127.0.0.1:" + server.address().port;
  const out = [];
  let sum = 0;
  for (let i = 0; i < 1500; i++) {
    const r =
      i % 5 === 0
        ? await fetch(base + "/items/k" + (i % 35), {
            method: "POST",
            body: i % 45 === 0 ? "{" : JSON.stringify({ i }),
          })
        : i % 50 === 1
          ? await fetch(base + "/boom")
          : i % 50 === 2
            ? await fetch(base + "/none/" + i)
            : await fetch(base + `/items/k${i % 35}/${i % 2 ? "p%20q" : ""}?n=${i}`);
    const t = await r.text();
    sum += r.status + t.length;
    if (i % 211 === 0) out.push(i + " " + r.status + " " + t);
  }
  console.log(out.join("\n"));
  console.log(sum, logged, Object.keys(store).join());
  server.close();
  server.closeAllConnections?.();
});
