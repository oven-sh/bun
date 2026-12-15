// HTTP/3 servers and clients, and node:quic, on threads.
import { createPrivateKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { counter, fails, me, N, on, runInTurn, together, until } from "./lib/scenarios.mjs";
import { eq, range } from "./lib/shared.ts";

const tls = { key: readFileSync("key.pem", "utf8"), cert: readFileSync("cert.pem", "utf8") };
const binds = counter();
const bindsUntilReuse = 15_000;
const portIsRecentUntil = new Int32Array(65536);

/** On a port that no recent server has had, so that each gets a new connection. */
function serve(fetch, options) {
  for (;;) {
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", tls, http3: true, http1: false, fetch, ...options });
    if (options?.port) return server;
    const bind = binds.add();
    if (bind >= Atomics.load(portIsRecentUntil, server.port)) {
      Atomics.store(portIsRecentUntil, server.port, bind + bindsUntilReuse);
      return server;
    }
    server.stop(true);
  }
}

/** With SO_REUSEPORT, the port that the kernel picks can be that of another run. */
async function serveFirstOfPort(fetch) {
  for (let tries = 1; ; tries++) {
    const finder = serve(fetch);
    const { port } = finder;
    await finder.stop(true);
    try {
      return serve(fetch, { port, reusePort: true });
    } catch (error) {
      if (tries === 3) throw error;
    }
  }
}

const get = (u, o) => fetch(u, { protocol: "http3", tls: { rejectUnauthorized: false }, ...o });
const echo = async request =>
  new Response(await request.bytes(), { headers: { "x-id": request.headers.get("x-id"), "x-by": "" + me() } });
const check = async (u, v, n = 1) => {
  const body = v.repeat(n),
    r = await get(u, { method: "POST", body, headers: { "x-id": v } });
  eq(r.headers.get("x-id"), v);
  eq(await r.text(), body);
  return r.headers.get("x-by");
};
const endless = c =>
  new Response(
    new ReadableStream({
      async pull(s) {
        await Bun.sleep(2);
        try {
          s.enqueue(new Uint8Array(2000));
        } catch {}
      },
      cancel() {
        c?.add();
      },
    }),
  );

async function quic(i, hasClientThread) {
  const { listen, connect } = require("node:quic");
  const key = createPrivateKey(tls.key),
    id = me(),
    no = () => {};
  const ep = await listen(
      s => {
        s.onstream = t => void t.closed.catch(no);
        s.closed.catch(no);
      },
      {
        sni: { "*": { keys: [key], certs: [Buffer.from(tls.cert)] } },
        onheaders(h) {
          eq(me(), id);
          this.sendHeaders({ ":status": "200" });
          this.writer.writeSync(Buffer.from(h[":path"]));
          this.writer.endSync();
        },
      },
    ),
    addr = "127.0.0.1:" + ep.address.port;
  const client = async () => {
    const c = await connect(addr, { servername: "localhost", verifyPeer: "manual" });
    await c.opened;
    for (let k = 0; k < 5; k++) {
      let t = "";
      for await (const b of await c.createBidirectionalStream({
        headers: { ":method": "GET", ":path": `/${i}/${k}`, ":scheme": "https", ":authority": "localhost" },
      }))
        t += Buffer.concat(b);
      eq(t, `/${i}/${k}`);
    }
    // The end of a thread does not close it.
    const { endpoint } = c;
    await c.close();
    await endpoint.close();
  };
  await (hasClientThread ? on(client) : client());
  await ep.close();
}
// node:quic warns that it is experimental.
process
  .removeAllListeners("warning")
  .on("warning", warning => eq(warning.name, "ExperimentalWarning", warning.message));

await runInTurn({
  async "a server on each thread"() {
    await together(async i => {
      using s = serve(echo);
      await Promise.all(range(10).map(k => check(s.url, i + "/" + k, 1 + k * 2000)));
    });
  },

  async "a client on each thread"() {
    using s = serve(echo);
    await together(i => Promise.all(range(20).map(k => check(s.url, i + "/" + k, 1 + k * 500))));
  },

  async "a thread for each request"() {
    using s = serve(request => on(echo, request));
    await together(async i => {
      for (let k = 0; k < 10; k++) await check(s.url, i + "/" + k, 1 + k * 4000);
    });
  },

  async "a thread reads the request later, or throws"() {
    using s = serve(
      request =>
        on(async () => {
          await Bun.sleep(1);
          if (request.url.endsWith("7")) throw new Error("x");
          return Response.json([request.url, request.method, request.headers.get("a")]);
        }),
      { error: () => new Response("[]", { status: 500 }) },
    );
    await together(async i => {
      for (let k = 0; k < 10; k++) {
        const u = s.url + "p" + i + k;
        eq("" + (await (await get(u, { headers: { a: "" + k } })).json()), k === 7 ? "" : `${u},GET,${k}`);
      }
    });
  },

  async "one port"() {
    using s = await serveFirstOfPort(echo);
    const up = counter(),
      done = counter();
    await together(async i => {
      using t = serve(echo, { port: s.port, reusePort: true });
      up.add();
      await until(() => up.get() === N);
      try {
        for (let k = 0; k < 10; k++) await check(s.url, i + "/" + k, 500);
      } finally {
        done.add();
      }
      await until(() => done.get() === N);
    });
  },

  async "routes and reload"() {
    const routes = {
      "/s": new Response("static"),
      "/f": new Response(Bun.file("cert.pem")),
      "/u/:id": request => new Response(request.params.id + request.cookies.get("c")),
    };
    await together(async i => {
      using s = serve(echo, { routes });
      for (let k = 0; k < 5; k++) {
        for (const [p, w] of [
          ["s", "static"],
          ["f", tls.cert],
          ["u/" + i, i + "z"],
        ])
          eq(await (await get(s.url + p, { headers: { cookie: "c=z" } })).text(), w);
        s.reload({ routes, fetch: echo });
      }
    });
  },

  async "a streamed upload"() {
    using s = serve(async request => new Response("" + (await request.bytes()).length));
    await together(async () => {
      let k = 0;
      eq(
        await (
          await get(s.url, {
            method: "POST",
            body: new ReadableStream({
              async pull(c) {
                k++ < 10 ? c.enqueue(await on(() => new Uint8Array(3e4))) : c.close();
              },
            }),
          })
        ).text(),
        "300000",
      );
    });
  },

  async "another thread aborts"() {
    const c = counter(),
      up = counter(),
      a = new AbortController();
    using s = serve(() => endless(c));
    const p = together(async () => {
      const r = await get(s.url, { signal: a.signal });
      up.add();
      eq((await fails(() => r.bytes())).name, "AbortError");
    });
    await until(() => up.get() === N);
    await on(() => a.abort());
    await p;
    await until(() => c.get() === N, "server sees it");
  },

  async "the client leaves during an upload"() {
    const saw = counter(),
      up = counter(),
      a = new AbortController();
    using s = serve(request =>
      on(async () => {
        up.add();
        await fails(() => request.text());
        await until(() => request.signal.aborted, "signal");
        saw.add();
        return new Response("late");
      }),
    );
    const p = together(() =>
      fails(() =>
        get(s.url, {
          method: "POST",
          signal: a.signal,
          body: new ReadableStream({
            start(c) {
              c.enqueue(new Uint8Array(100));
            },
          }),
        }),
      ),
    );
    await until(() => up.get() === N);
    a.abort();
    await p;
    await until(() => saw.get() === N, "handlers end");
  },

  async "a thread ends with its download unread"() {
    const c = counter();
    using s = serve(request => (request.method === "POST" ? echo(request) : endless(c)));
    for (let r = 0; r < 3; r++) await together(async () => eq((await get(s.url)).status, 200));
    await until(() => c.get() === 3 * N, "downloads aborted");
    await check(s.url, "after");
  },

  async "a graceful stop"() {
    const urls = range(N),
      up = counter(),
      got = counter(),
      a = new AbortController(),
      p = together(i => {
        const s = serve(async request => {
          got.add();
          await until(() => a.signal.aborted);
          await Bun.sleep(20);
          return new Response(new Uint8Array(3e5));
        });
        a.signal.addEventListener("abort", () => s.stop());
        urls[i] = s.url.href;
        up.add();
      });
    await until(() => up.get() === N);
    const rs = Promise.all(urls.map(async u => eq((await (await get(u)).bytes()).length, 3e5)));
    await until(() => got.get() === N);
    a.abort();
    await rs;
    await p;
  },

  async "a stop during a download"() {
    await together(async () => {
      const s = serve(() => endless()),
        up = counter(),
        p = on(async () => {
          const r = await get(s.url);
          up.add();
          await fails(() => r.bytes());
        });
      await until(up.get);
      await s.stop(true);
      await p;
    });
  },

  async "a thread ends with its server unref'd"() {
    for (let r = 0; r < 4; r++) {
      await together(async i => {
        const s = serve(echo);
        s.unref();
        await check(s.url, "u" + i);
      });
      Bun.gc(true);
    }
  },

  async "node:quic"() {
    await together(i => quic(i));
  },

  async "node:quic with the client on another thread"() {
    for (let r = 0; r < 3; r++) await together(i => quic(i, true), 4);
  },

  async "the handler moves to another thread"() {
    using s = serve(async request => {
      const id = request.headers.get("x-id"),
        b = await request.text();
      await new Promise(r => new Thread(() => r()));
      return new Response(b, { headers: { "x-id": id } });
    });
    await together(async i => {
      for (let k = 0; k < 20; k++) await check(s.url, i + "/" + k, 100);
    });
  },

  async "a proxy"() {
    using up = serve(echo);
    await together(async i => {
      using s = serve(request =>
        get(up.url, { method: "POST", body: request.body, headers: { "x-id": request.headers.get("x-id") } }),
      );
      for (let k = 0; k < 5; k++) await check(s.url, i + "/" + k, 2e4);
    });
  },

  async "another thread reads the body"() {
    using s = serve(() => new Response(new Uint8Array(1e6)));
    await together(async () => {
      for (let k = 0; k < 3; k++) {
        const r = await get(s.url);
        eq((await on(() => r.bytes())).length, 1e6);
      }
    });
  },

  async "a stop while a thread has the request"() {
    await together(async () => {
      const up = counter(),
        stopped = counter(),
        s = serve(request =>
          on(async () => {
            up.add();
            await until(stopped.get);
            request.url;
            await request.text().catch(() => {});
            return new Response("late");
          }),
        ),
        p = fails(() => get(s.url, { method: "POST", body: "x" }));
      await until(up.get);
      s.stop(true);
      await p;
      Bun.gc(true);
      stopped.add();
    });
  },

  async "a thread ends after its last response"() {
    await Promise.all(
      range(N).map(async i => {
        const port = counter(),
          p = on(() => {
            const s = serve(() => {
              setTimeout(() => s.stop());
              return new Response(new Uint8Array(i % 2 ? 3e6 : 5e4));
            });
            port.add(s.port);
          });
        await until(port.get);
        eq((await (await get("https://127.0.0.1:" + port.get())).bytes()).length, i % 2 ? 3e6 : 5e4);
        await p;
      }),
    );
  },
});
