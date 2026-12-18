// Connects with every TLS client to a server that sends the certificates in the file CHAIN, and prints what each one
// saw: "ok", or the error's code. They verify with the default store, unless CA names a file.
import { addBlockedSPKIForTesting } from "bun:internal-for-testing";
import { createPrivateKey } from "node:crypto";
import { readFileSync } from "node:fs";
import https from "node:https";
import { join } from "node:path";
import { connect as quicConnect, listen as quicListen } from "node:quic";
import tls from "node:tls";

const { PORT, CHAIN, CA, DISTRUST } = process.env;
const port = Number(PORT);
const ca = CA ? readFileSync(CA, "utf8") : undefined;
// The QUIC servers are this process's own, each on a UDP port it picks itself.
const key = readFileSync(join(import.meta.dir, "leaf.key"));
const cert = readFileSync(CHAIN!);
const url = `https://127.0.0.1:${port}/`;
const code = (err: any) => String(err?.code ?? err?.message ?? err);

// The arguments of the hook, as JSON.
if (DISTRUST) {
  const [hash, ...limits] = JSON.parse(DISTRUST);
  addBlockedSPKIForTesting(Buffer.from(hash, "hex"), ...limits);
}

function settle(start: (done: (verdict: string) => void) => void) {
  return new Promise<string>(start);
}

const clients: Record<string, Promise<string>> = {
  "node:tls": settle(done => {
    const socket = tls.connect({ host: "127.0.0.1", port, ca }, () => {
      done("ok");
      socket.destroy();
    });
    socket.on("error", err => done(code(err)));
  }),
  "node:tls rejectUnauthorized: false": settle(done => {
    const socket = tls.connect({ host: "127.0.0.1", port, ca, rejectUnauthorized: false }, () => {
      done(socket.authorized ? "ok" : String(socket.authorizationError));
      socket.destroy();
    });
    socket.on("error", err => done(code(err)));
  }),
  "node:https": settle(done => {
    https
      .get(url, { ca, agent: false }, res => res.resume().on("end", () => done("ok")))
      .on("error", err => done(code(err)));
  }),
  "fetch": fetch(url, { tls: { ca } }).then(res => res.text(), code),
  "WebSocket": settle(done => {
    const ws = new WebSocket(url.replace("https", "wss"), { tls: { ca } } as any);
    ws.onopen = () => {
      done("ok");
      ws.close();
    };
    ws.onerror = (event: any) => done(code(event.error ?? event));
  }),
  "Bun.connect": settle(done => {
    Bun.connect({
      hostname: "127.0.0.1",
      port,
      tls: ca ? { ca } : true,
      socket: {
        data() {},
        handshake(socket, _success, verifyError) {
          done(socket.authorized ? "ok" : code(verifyError));
          socket.terminate();
        },
        error: (_socket, err) => done(code(err)),
        connectError: (_socket, err) => done(code(err)),
      },
    }).catch(err => done(code(err)));
  }),
  "node:quic": (async () => {
    const server = await quicListen(
      session => {
        session.onerror = () => {};
        session.closed.catch(() => {});
      },
      { sni: { "*": { keys: [createPrivateKey(key)], certs: [cert] } }, alpn: ["quic-test"] },
    );
    const session = await quicConnect(server.address!, {
      alpn: "quic-test",
      servername: "localhost",
      verifyPeer: "manual",
      // It does not use the default store.
      ca: (ca ? [ca] : tls.getCACertificates("default")).map(pem => Buffer.from(pem)),
    } as any);
    return (await session.opened).validationErrorCode ?? "ok";
  })().catch(code),
};
// This client takes no `ca`, and reports every failed handshake alike. It waits for node:quic, so that only one QUIC
// handshake is in flight.
clients["fetch http3"] = clients["node:quic"].then(() => {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    tls: { key, cert },
    http3: true,
    http1: false,
    fetch: () => new Response("ok"),
  });
  return fetch(server.url, { protocol: "http3" } as any).then(res => res.text(), code);
});

const verdicts = Object.fromEntries(await Promise.all(Object.entries(clients).map(async ([k, v]) => [k, await v])));
console.log(JSON.stringify(verdicts));
process.exit(0);
