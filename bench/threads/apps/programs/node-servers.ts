// node:http / https / http2 / ws / net / dgram service per thread, clients on other threads, graceful shutdown.
import http from "node:http";
import https from "node:https";
import http2 from "node:http2";
import net from "node:net";
import tls from "node:tls";
import dgram from "node:dgram";
import dns from "node:dns/promises";
import fs from "node:fs";
import { once } from "node:events";
import { text } from "node:stream/consumers";
// @ts-ignore
import { WebSocketServer, WebSocket as WS } from "ws";
import { eq, Future, ok, par, range, rounds } from "./lib/shared.ts";

const key = fs.readFileSync("key.pem"),
  cert = fs.readFileSync("cert.pem");
const agent = new https.Agent({ keepAlive: true, ca: cert, maxSockets: 2 });
const big = "z".repeat(100000),
  host = "127.0.0.1";
const echo = (req: any, res: any) => {
  res.setHeader("x-url", req.url);
  req.pipe(res);
};
for await (const r of rounds()) {
  const stop = new Future<void>();
  const ports = [0, 0, 0, 0, 0, 0];
  const ts: Promise<unknown>[] = [];
  for (const t of range(3)) {
    const ready = new Future<void>();
    ts.push(
      new Thread(async () => {
        const ss: any[] = [
          http.createServer(echo),
          https.createServer({ key, cert }, echo),
          http2.createSecureServer({ key, cert }, echo),
          net.createServer(s => s.pipe(s)),
          tls.createServer({ key, cert }, s => s.pipe(s)),
        ];
        const wss = new WebSocketServer({ server: ss[0] });
        wss.on("connection", (ws: any) => ws.on("message", (m: any) => ws.send(m)));
        for (const [i, s] of ss.entries()) {
          await once(s.listen({ port: ports[i], host, reusePort: true }), "listening");
          ports[i] = s.address().port;
        }
        const u = dgram.createSocket({ type: "udp4", reusePort: true }, (m, ri) => u.send(m, ri.port, ri.address));
        u.bind(ports[5], host);
        await once(u, "listening");
        ports[5] = u.address().port;
        ready.resolve();
        await stop.get();
        wss.close();
        await Promise.all([...ss, u].map(s => new Promise(r => s.close(r))));
      }).asyncJoin(),
    );
    await ready.get();
  }
  await par(4, t =>
    Promise.all(
      range(3).map(async c => {
        const path = `/${t}/${c}`,
          body = path + big;
        for (const [m, o] of [
          [http, { port: ports[0] }],
          [https, { port: ports[1], agent }],
        ] as any)
          for (const _ of range(2)) {
            const [res] = await once(m.request({ ...o, host, path, method: "POST" }).end(body), "response");
            eq(res.headers["x-url"], path);
            ok((await text(res)) == body, "h1");
          }
        ok(
          (await (await fetch(`https://${host}:${ports[1]}`, { method: "POST", body, tls: { ca: cert } })).text()) ==
            body,
          "fetch",
        );
        const s = http2.connect(`https://${host}:${ports[2]}`, { ca: cert });
        await Promise.all(
          range(3).map(async () =>
            ok((await text(s.request({ ":path": path, ":method": "POST" }).end(body))) == body, "h2"),
          ),
        );
        s.close();
        ok((await text(net.connect(ports[3], host).end(body))) == body, "net");
        ok((await text(tls.connect(ports[4], host, { ca: cert }).end(body))) == body, "tls");
        const ws = new WS(`ws://${host}:${ports[0]}`);
        await once(ws, "open");
        ws.send(body);
        ok(String((await once(ws, "message"))[0]) == body, "ws");
        ws.close();
        const u = dgram.createSocket("udp4");
        u.send(path, ports[5], host);
        // A busy machine drops some, and another process with reusePort can get the same port.
        const again = setInterval(() => u.send(path, ports[5], host), 5000);
        eq(String((await once(u, "message"))[0]), path);
        clearInterval(again);
        u.close();
        eq((await dns.lookup("localhost", 4)).address, host);
      }),
    ),
  );
  stop.resolve();
  await Promise.all(ts);
}
