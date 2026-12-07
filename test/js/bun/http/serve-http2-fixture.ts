// Server fixture for serve-http2.test.ts. One long-lived Bun.serve({ http2: true })
// per describe block, driven over real sockets by the test. Prints its port as
// JSON on stdout once listening and stops on stdin EOF.
//
//   bun serve-http2-fixture.ts --big-file <path> [--tls] [--no-http1] [--http3] [--no-websocket] [--idle-timeout <s>]
import { serve } from "bun";
import { sweepSocketTimers } from "bun:internal-for-testing";
import { tls as tlsCert } from "harness";
import { parseArgs } from "node:util";

const { values: args } = parseArgs({
  options: {
    tls: { type: "boolean", default: false },
    http1: { type: "boolean", default: true },
    http3: { type: "boolean", default: false },
    websocket: { type: "boolean", default: true },
    "ws-pings": { type: "boolean", default: true },
    "ws-dedicated-compression": { type: "boolean", default: false },
    "ws-idle-timeout": { type: "string", default: "120" },
    "ws-max-payload-length": { type: "string", default: String(16 * 1024 * 1024) },
    "ws-backpressure-limit": { type: "string", default: String(16 * 1024 * 1024) },
    "ws-close-on-backpressure-limit": { type: "boolean", default: false },
    "idle-timeout": { type: "string", default: "30" },
    "big-file": { type: "string" },
  },
  allowNegative: true,
});
const bigFile = args["big-file"]!;

const big = Buffer.alloc(5 * 1024 * 1024, "abcdefghijklmnop");
let lateRead: PromiseWithResolvers<void> | undefined;
let heldUpgrade: PromiseWithResolvers<void> | undefined;
let pausedOnOpen: { resume(): void } | undefined;
const stopCalled = Promise.withResolvers<void>();
// A handler with ?until=<name> waits for /release?gate=<name>.
const gates = new Map<string, PromiseWithResolvers<void>>();
function gate(name: string) {
  let gate = gates.get(name);
  if (!gate) gates.set(name, (gate = Promise.withResolvers<void>()));
  return gate;
}
// One socket timeout sweep, as if 4 seconds had passed. Never from inside a socket's own dispatch.
async function sweep() {
  await new Promise(setImmediate);
  sweepSocketTimers(1);
}

const makeRoutes = () => ({
  "/api/:id": (req: Bun.BunRequest<"/api/:id">) =>
    new Response("id=" + req.params.id, { headers: { "x-route": "api" } }),
  "/route-only": { POST: () => new Response("posted") },
  "/ws-route": {
    GET(req: Request, server: Bun.Server<undefined>) {
      if (server.upgrade(req)) return;
      return new Response("route upgrade failed", { status: 400 });
    },
  },
  "/static": new Response("from-static-route", { headers: { "content-type": "text/plain", etag: '"v1"' } }),
  "/static-hop": new Response("hop", {
    headers: { connection: "keep-alive", "keep-alive": "timeout=5", te: "gzip", "x-kept": "1" },
  }),
  "/file-hop": new Response(Bun.file(bigFile), { headers: { connection: "close", upgrade: "x", "x-kept": "1" } }),
  "/file-route": Bun.file(bigFile),
  "/cookies": (req: Bun.BunRequest) => {
    req.cookies.set("seen", (req.cookies.get("seen") ?? "") + "x");
    return new Response("ok");
  },
});

const server = serve({
  port: 0,
  tls: args.tls ? tlsCert : undefined,
  http2: true,
  http1: args.http1,
  http3: args.http3,
  idleTimeout: Number(args["idle-timeout"]),
  routes: makeRoutes(),
  fetch: handler,
  websocket: args.websocket
    ? {
        perMessageDeflate: args["ws-dedicated-compression"] ? { compress: "dedicated", decompress: "dedicated" } : true,
        maxPayloadLength: Number(args["ws-max-payload-length"]),
        backpressureLimit: Number(args["ws-backpressure-limit"]),
        closeOnBackpressureLimit: args["ws-close-on-backpressure-limit"],
        idleTimeout: Number(args["ws-idle-timeout"]),
        sendPings: args["ws-pings"],
        open(ws) {
          const action = (ws.data as any)?.action;
          if (action === "reload-on-open") {
            server.reload({
              routes: makeRoutes(),
              fetch: handler,
              websocket: {
                message(next, nextMessage) {
                  next.send(`reloaded:${nextMessage}`);
                },
              },
            });
            // The callback snapshot and this socket must both remain valid
            // across a handler-table replacement from inside open().
            ws.send("open-reload-complete");
          } else if (action === "stop-on-open") {
            // Exercises synchronous stream retirement while server.upgrade()
            // is still on the stack.
            server.stop(true);
          } else if (action === "pause-on-open") {
            ws.pause();
            pausedOnOpen = ws;
          }
        },
        message(ws, message) {
          if ((ws.data as any)?.action === "report-upgrade-returned") {
            ws.send(`${message}:upgrade-returned:${(ws.data as any).upgradeReturned}`);
            return;
          }
          if ((ws.data as any)?.action === "pause-control") {
            if (message === "pause") {
              ws.pause();
              ws.send(`paused:${ws.isPaused}`);
            } else if (message === "resume") {
              ws.resume();
              ws.send(`resumed:${ws.isPaused}`);
            }
            return;
          }
          if (typeof message === "string" && message.startsWith("subscribe:")) {
            const topic = message.slice("subscribe:".length);
            ws.subscribe(topic);
            ws.send(`subscribed:${topic}`);
            return;
          }
          if (typeof message === "string" && message.startsWith("unsubscribe:")) {
            const topic = message.slice("unsubscribe:".length);
            ws.unsubscribe(topic);
            ws.send(`unsubscribed:${topic}`);
            return;
          }
          if (message === "remote-address") {
            ws.send(`remote-address:${ws.remoteAddress}`);
            return;
          }
          if (message === "subscriptions") {
            ws.send(JSON.stringify(ws.subscriptions));
            return;
          }
          if (message === "retained-request") {
            const retained = (ws.data as any)?.request as Request | undefined;
            ws.send(
              JSON.stringify({
                url: retained?.url,
                header: retained?.headers.get("x-retained-request"),
              }),
            );
            return;
          }
          if (typeof message === "string" && message.startsWith("server-subscriber-count:")) {
            ws.send(
              `server-subscriber-count:${server.subscriberCount(message.slice("server-subscriber-count:".length))}`,
            );
            return;
          }
          if (message === "close-local") {
            ws.close(1000, "local close");
            return;
          }
          if (message === "terminate-and-count") {
            ws.terminate();
            console.error(`WS-TERMINATE-SUBSCRIBERS:${server.subscriberCount("terminated-topic")}`);
            return;
          }
          if (message === "close-long") {
            ws.close(1000, Buffer.alloc(200, "x").toString());
            return;
          }
          if (message === "fill-backpressure") {
            ws.send(Buffer.alloc(70_000, "x").toString());
            return;
          }
          if (message === "fill-bounded-backpressure") {
            ws.send(Buffer.alloc(68_000, "x").toString());
            return;
          }
          if (message === "fill-slow-backpressure") {
            ws.send(Buffer.alloc(256 * 1024, "x").toString());
            return;
          }
          if (typeof message === "string" && message.startsWith("publish-status:")) {
            const separator = message.indexOf(":", "publish-status:".length);
            const topic = message.slice("publish-status:".length, separator);
            const payload = message.slice(separator + 1);
            ws.send(`publish-status:${ws.publish(topic, payload)}`);
            return;
          }
          if (typeof message === "string" && message.startsWith("server-publish:")) {
            const separator = message.indexOf(":", "server-publish:".length);
            const topic = message.slice("server-publish:".length, separator);
            const payload = message.slice(separator + 1);
            ws.send(`server-publish-status:${server.publish(topic, payload)}`);
            return;
          }
          if (typeof message === "string" && message.startsWith("publish:")) {
            const separator = message.indexOf(":", "publish:".length);
            const topic = message.slice("publish:".length, separator);
            const payload = message.slice(separator + 1);
            ws.publish(topic, payload);
            ws.send(`published:${topic}`);
            return;
          }
          if (message === "reload-handlers") {
            server.reload({
              routes: makeRoutes(),
              fetch: handler,
              websocket: {
                message(next, nextMessage) {
                  next.send(`reloaded:${nextMessage}`);
                },
              },
            });
            // This old callback must stay rooted until it returns. Future
            // events on the same socket use the replacement handler.
            ws.send("reload-complete");
            return;
          }
          ws.send(message, true);
        },
        close(ws, _code, reason) {
          if ((ws.data as any)?.action === "report-close") {
            console.error(`WS-CLOSE-REASON:${reason.length}:${reason}`);
          } else if ((ws.data as any)?.action === "report-abnormal-close") {
            console.error(`WS-ABNORMAL-CLOSE:${_code}:${reason.length}`);
          } else if ((ws.data as any)?.action === "report-close-subscriptions") {
            console.error(`WS-CLOSE-SUBSCRIPTIONS:${JSON.stringify(ws.subscriptions)}`);
          }
        },
        drain(ws) {
          const data = ws.data as any;
          if (data?.action === "report-drain") {
            console.error("WS-DRAIN");
          } else if (data?.action === "publish-on-drain" && !data.published) {
            data.published = true;
            server.publish("drain-topic", "published-from-drain");
          }
        },
        ping(ws, data) {
          if ((ws.data as any)?.action === "report-control") ws.send(`ping-callback:${Buffer.from(data).toString()}`);
        },
        pong(ws, data) {
          if ((ws.data as any)?.action === "report-control") ws.send(`pong-callback:${Buffer.from(data).toString()}`);
        },
      }
    : undefined,
});

async function handler(req: Request, server: Bun.Server<undefined>): Promise<Response | undefined> {
  const url = new URL(req.url);
  switch (url.pathname) {
    case "/hello":
      return new Response("hello", { headers: { "x-proto": "h2", "content-type": "text/plain" } });
    case "/echo": {
      const body = await req.text();
      return new Response(body, {
        status: 201,
        headers: { "x-method": req.method, "x-echo": req.headers.get("x-echo") ?? "", "x-len": String(body.length) },
      });
    }
    case "/echo-bytes": {
      const body = await req.arrayBuffer();
      return new Response(body, { headers: { "x-len": String(body.byteLength) } });
    }
    case "/digest": {
      const hash = new Bun.CryptoHasher("sha256");
      let n = 0;
      for await (const chunk of req.body!) {
        hash.update(chunk);
        n += chunk.byteLength;
      }
      return new Response(hash.digest("hex"), { headers: { "x-len": String(n) } });
    }
    case "/big":
      return new Response(big, { headers: { "content-type": "application/octet-stream" } });
    case "/slow-outbound": {
      let sent = 0;
      return new Response(
        new ReadableStream({
          async pull(controller) {
            await Bun.sleep(250);
            controller.enqueue(new Uint8Array([0x78]));
            if (++sent === 48) controller.close();
          },
        }),
      );
    }
    case "/stream": {
      let i = 0;
      return new Response(
        new ReadableStream({
          pull(controller) {
            if (i++ >= 64) return controller.close();
            controller.enqueue(new TextEncoder().encode("chunk" + i + Buffer.alloc(1019, ";").toString()));
          },
        }),
        { headers: { "content-type": "text/plain" } },
      );
    }
    case "/file":
      return new Response(Bun.file(bigFile));
    case "/file-stream":
      return new Response(Bun.file(bigFile).stream());
    case "/status/204":
      return new Response(null, { status: 204, headers: { "x-empty": "1" } });
    case "/null-body":
      return new Response(null, { headers: { "x-null": "1" } });
    case "/headers": {
      const out: Record<string, string> = {};
      for (const [k, v] of req.headers) out[k] = v;
      return Response.json({ url: req.url, method: req.method, headers: out });
    }
    case "/body-null":
      return new Response(String(req.body === null), { headers: { "x-method": req.method } });
    case "/set-cookies":
      return new Response("ok", {
        headers: [
          ["set-cookie", "a=1"],
          ["set-cookie", "b=2"],
          ["x-multi", "1"],
          ["x-multi", "2"],
        ],
      });
    case "/latin1-headers": {
      // ?bits=16 serves the same value from a 16-bit string (utf-16le decode).
      const value =
        url.searchParams.get("bits") === "16"
          ? new TextDecoder("utf-16le").decode(new Uint16Array([0x63, 0x61, 0x66, 0xe9, 0x2d, 0x80, 0xff]))
          : "caf\u00e9-\u0080\u00ff";
      return new Response("ok", {
        headers: [
          ["content-disposition", value],
          ["set-cookie", `a=${value}`],
        ],
      });
    }
    case "/many-headers": {
      const h = new Headers();
      for (let i = 0; i < 3000; i++) h.set("x-header-" + i, "x-value-" + i);
      return new Response("ok", { headers: h });
    }
    case "/hop-headers":
      return new Response("hi", {
        headers: {
          "transfer-encoding": "chunked",
          connection: "close",
          "keep-alive": "timeout=5",
          upgrade: "websocket",
          "proxy-connection": "x",
          "x-kept": "1",
        },
      });
    case "/empty":
      return new Response("");
    // One chunk on the wire, then the stream errors.
    case "/stream-error": {
      let sent = false;
      return new Response(
        new ReadableStream({
          async pull(c) {
            if (!sent) {
              sent = true;
              c.enqueue(new TextEncoder().encode("partial"));
              await Bun.sleep(10);
            } else c.error(new Error("boom"));
          },
        }),
      );
    }
    case "/pull-1mb": {
      // 8 x 1 MiB, each pull resolved from a microtask so every write lands
      // outside a socket event.
      let i = 0;
      return new Response(
        new ReadableStream({
          async pull(c) {
            await null;
            if (i++ < 8) c.enqueue(new Uint8Array(1 << 20).fill(i));
            else c.close();
          },
        }),
      );
    }
    case "/big-headers": {
      const n = Number(url.searchParams.get("kb") ?? "12");
      return new Response("x", { headers: { "x-pad": Buffer.alloc(n * 1024, "p").toString() } });
    }
    case "/small":
      return Response.json({ ok: true });
    case "/fixed":
      return new Response(Buffer.alloc(Number(url.searchParams.get("n") ?? "264"), "a"));
    // Bytes 0..99 from a source that produces them in one piece and ends. That is under the
    // sink's 256-byte high-water mark, so end() still holds the whole body and sends it with
    // content-length.
    case "/stream-once": {
      const body = new Uint8Array(100).map((_, i) => i);
      const enqueueAndClose = (c: ReadableStreamDefaultController | ReadableByteStreamController) => {
        c.enqueue(body);
        c.close();
      };
      switch (url.searchParams.get("kind")) {
        case "default":
          return new Response(new ReadableStream({ pull: enqueueAndClose }));
        case "bytes":
          return new Response(new ReadableStream({ type: "bytes", pull: enqueueAndClose }));
        case "direct":
          return new Response(
            new ReadableStream({
              type: "direct",
              pull(c) {
                c.write(body);
                c.close();
              },
            }),
          );
        case "generator":
          return new Response(async function* () {
            yield body;
          });
      }
      break;
    }
    case "/read-report": {
      try {
        await req.text();
        console.error("READ-OK");
      } catch {
        console.error("READ-ERR");
      }
      return new Response("x");
    }
    case "/infinite":
      return new Response(
        new ReadableStream({
          pull(c) {
            c.enqueue(new Uint8Array(16384));
          },
          cancel() {
            console.error("CANCELLED");
          },
        }),
      );
    case "/slow-read": {
      // Starts to read the body, then leaves it unread until the gate opens.
      const reader = req.body!.getReader();
      let n = (await reader.read()).value!.length;
      await gate(url.searchParams.get("until")!).promise;
      for (let chunk; !(chunk = await reader.read()).done;) n += chunk.value.length;
      return new Response(String(n));
    }
    case "/ip":
      return Response.json(server.requestIP(req));
    case "/upgrade":
      return new Response(String(server.upgrade(req)), { status: 200 });
    case "/ws":
      if (server.upgrade(req)) return;
      return new Response("upgrade failed", { status: 400 });
    case "/ws-headers":
      if (
        server.upgrade(req, {
          headers: {
            "sec-websocket-protocol": "chat",
            "content-length": "123",
            "x-upgrade-transport": "h2",
          },
        })
      )
        return;
      return new Response("upgrade failed", { status: 400 });
    case "/ws-force-extension":
      if (server.upgrade(req, { headers: { "sec-websocket-extensions": "permessage-deflate" } })) return;
      return new Response("upgrade failed", { status: 400 });
    case "/ws-delayed":
      // Let the H2 frame parser continue past HEADERS before accepting the
      // tunnel. DATA from the same socket read must be buffered, not dropped.
      await Promise.resolve();
      if (server.upgrade(req)) return;
      return new Response("upgrade failed", { status: 400 });
    case "/ws-held": {
      // Upgrades only once GET /release-ws-held arrives.
      await (heldUpgrade ??= Promise.withResolvers()).promise;
      const data = { action: url.searchParams.get("action") ?? "report-upgrade-returned", upgradeReturned: false };
      const upgraded = server.upgrade(req, { data: data as any });
      data.upgradeReturned = true;
      if (upgraded) return;
      return new Response("upgrade failed", { status: 400 });
    }
    case "/release-ws-held":
      (heldUpgrade ??= Promise.withResolvers()).resolve();
      heldUpgrade = undefined;
      return new Response("released");
    case "/resume-paused-on-open":
      pausedOnOpen?.resume();
      return new Response("resumed");
    case "/ws-delayed-end":
      // Leave enough time for a peer END_STREAM to arrive after the request
      // was classified as upgradeable but before the application decides.
      await Bun.sleep(25);
      if (server.upgrade(req)) return;
      return new Response("upgrade failed", { status: 400 });
    case "/ws-open-reload":
      if (server.upgrade(req, { data: { action: "reload-on-open" } as any })) return;
      return new Response("upgrade failed", { status: 400 });
    case "/ws-open-stop":
      if (server.upgrade(req, { data: { action: "stop-on-open" } as any })) return;
      return new Response("upgrade failed", { status: 400 });
    case "/ws-retain-request":
      if (server.upgrade(req, { data: { action: "retain-request", request: req } as any })) return;
      return new Response("upgrade failed", { status: 400 });
    case "/ws-close-report":
      if (server.upgrade(req, { data: { action: "report-close" } as any })) return;
      return new Response("upgrade failed", { status: 400 });
    case "/ws-abnormal-close":
      if (server.upgrade(req, { data: { action: "report-abnormal-close" } as any })) return;
      return new Response("upgrade failed", { status: 400 });
    case "/ws-close-subscriptions":
      if (server.upgrade(req, { data: { action: "report-close-subscriptions" } as any })) return;
      return new Response("upgrade failed", { status: 400 });
    case "/ws-drain":
      if (server.upgrade(req, { data: { action: "report-drain" } as any })) return;
      return new Response("upgrade failed", { status: 400 });
    case "/ws-drain-publish":
      if (server.upgrade(req, { data: { action: "publish-on-drain", published: false } as any })) return;
      return new Response("upgrade failed", { status: 400 });
    case "/ws-control":
      if (server.upgrade(req, { data: { action: "report-control" } as any })) return;
      return new Response("upgrade failed", { status: 400 });
    case "/ws-pause":
      if (server.upgrade(req, { data: { action: "pause-control" } as any })) return;
      return new Response("upgrade failed", { status: 400 });
    case "/late-read": {
      // Reads the body only once GET /release-late-read arrives.
      await (lateRead ??= Promise.withResolvers()).promise;
      let n = 0;
      for await (const c of req.body!) n += c.length;
      return new Response(String(n));
    }
    case "/release-late-read":
      (lateRead ??= Promise.withResolvers()).resolve();
      lateRead = undefined;
      return new Response("released");
    case "/slow": {
      const until = url.searchParams.get("until");
      await (until ? gate(until).promise : Bun.sleep(Number(url.searchParams.get("ms") ?? "50")));
      return new Response("slow");
    }
    case "/abort": {
      const { promise, resolve } = Promise.withResolvers<void>();
      req.signal.addEventListener("abort", () => {
        console.error("ABORTED");
        resolve();
      });
      await promise;
      return new Response("unreachable");
    }
    case "/passthrough":
      return new Response(req.body, { headers: { "x-passthrough": "1" } });
    case "/stop": {
      // ?exit: exit once stop() resolves, which means every connection has closed.
      const exit = url.searchParams.has("exit");
      setTimeout(() => {
        server.stop().then(() => exit && process.exit(0));
        stopCalled.resolve();
      }, 0);
      return new Response("stopping");
    }
    // Starts its body at once and ends it after /stop: a client that has the response has a stream open across the stop.
    case "/open-until-stop":
      return new Response(async function* () {
        yield "open,";
        await stopCalled.promise;
        yield "stopped";
      });
    case "/reload":
      server.reload({
        routes: { ...makeRoutes(), "/reloaded-route": new Response("after-reload") },
        fetch: handler,
        websocket: { message() {} },
      });
      return new Response("reloaded");
    case "/keepalive": {
      server.timeout(req, 0);
      const { promise, resolve } = Promise.withResolvers<void>();
      req.signal.addEventListener("abort", () => {
        console.error("KEEPALIVE-ABORTED");
        resolve();
      });
      gate(url.searchParams.get("until")!).promise.then(resolve);
      await promise;
      return new Response(req.signal.aborted ? "aborted" : "kept");
    }
    // server.timeout(req, s), then wait for the gate before answering.
    case "/t": {
      const s = url.searchParams.get("s")!;
      server.timeout(req, Number(s));
      await gate(url.searchParams.get("until")!).promise;
      return new Response("t" + s);
    }
    case "/release":
      gate(url.searchParams.get("gate")!).resolve();
      return new Response("released");
    case "/sweep":
      await sweep();
      return new Response(String(server.pendingRequests - 1));
  }
  return new Response("not found: " + url.pathname, { status: 404 });
}

console.log(JSON.stringify({ port: server.port }));
process.stdin.on("end", () => {
  server.stop(true);
  process.stderr.write("", () => process.exit(0));
});
process.stdin.resume();
