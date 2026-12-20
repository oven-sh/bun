import { spawn } from "node:child_process";
import { createPublicKey, KeyObject, X509Certificate } from "node:crypto";
import https from "node:https";
import net from "node:net";
import { Duplex } from "node:stream";
import tls from "node:tls";
import { checkpoint, log } from "./common.js";
import { key, leaf, middle, other, root } from "./peers/network.json";

const event = (o, name) => new Promise(resolve => o.once(name, resolve));
const peer = spawn(process.env.PLAIN_BUN, [`${process.env.PEERS}/network.js`], { stdio: ["ignore", "pipe", "ignore"] });
const [newer, older, web] = JSON.parse(await event(peer.stdout, "data"));

async function talk(options, message = "hello", look = () => {}) {
  const seen = [];
  let text = "";
  const socket = tls.connect({ host: "127.0.0.1", ca: root, ...options }, () =>
    seen.push(socket.authorized, socket.authorizationError, look(socket)),
  );
  socket.on("error", error => seen.push(error.code, error.message)).write(message);
  socket.setEncoding("latin1").on("data", part => (text += part).endsWith(message) && socket.end());
  socket.on("session", session => (talk.session = session)).on("end", () => seen.push("end"));
  log(await event(socket, "close"), seen, text.slice(0, 40), text.length);
}
const identity = { key, cert: leaf + middle };
for (const port of [newer, older]) {
  await talk({ port, servername: "b.a.test", ALPNProtocols: ["one", "two"], ...identity }, "hi", s => [
    [s.alpnProtocol, s.getProtocol(), s.getCipher(), s.getEphemeralKeyInfo(), s.getCertificate().subject],
    [s.exportKeyingMaterial(9, "label").length, s.getFinished()?.length, s.remoteAddress, s.isSessionReused()],
  ]);
  await talk({ port, servername: "b.a.test", session: talk.session, ...identity }, "again", s => s.isSessionReused());
  // A server that is refused gets neither the data nor the client's certificate.
  for (const wrong of [{ ca: other }, { ca: [] }, { ca: undefined }, { ca: middle }, { servername: "c.b.a.test" }])
    await talk({ port, ...identity, ...wrong }, "secret");
  await talk(
    { port, session: talk.session, servername: "wrong.test", checkServerIdentity: () => new Error("no") },
    "secret",
  );
  await talk({ port, ca: other, rejectUnauthorized: false });
  await talk({ port, ca: [Buffer.from(middle)], allowPartialTrustChain: true });
  await talk({ port, servername: "wrong.test", checkServerIdentity: name => log(name) });
}
await talk({ port: older, minVersion: "TLSv1.3" }, "secret");
await talk({ port: newer, host: "localhost" }, "x".repeat(6e6) + "y", () => checkpoint());
await talk({ port: newer }, "chain", socket => {
  const chain = new Set([socket.getPeerCertificate(true)]);
  for (const each of chain) chain.add(each.issuerCertificate);
  return [...chain].map(each => ({
    ...each,
    issuerCertificate: 0,
    raw: each.raw.length,
    pubkey: each.pubkey.toString("hex"),
  }));
});
const secureContext = tls.createSecureContext({ ca: other });
secureContext.context.addCACert(root);
await talk({ port: newer, secureContext });
await talk({ port: newer, ca: other }, "secret");

// Over a socket that is already there, and over any stream.
const plain = net.connect(newer, "127.0.0.1").on("data", () => log("the plain socket has data"));
await Promise.all([talk({ socket: plain }), event(plain, "close")]);
const inner = net.connect(newer, "127.0.0.1");
const stream = new Duplex({
  read() {},
  write: (bytes, _, done) => inner.write(bytes, done),
  final: done => inner.end(done),
});
inner.on("data", bytes => stream.push(bytes)).on("end", () => stream.push(null));
await talk({ socket: stream }, "z".repeat(3e5) + "y");
for (const answer of ["", "HTTP/1.1 400 No\r\n\r\n"]) {
  const server = net.createServer(socket => socket.once("data", () => socket.end(answer)).on("error", () => {}));
  await event(server.listen(0, "127.0.0.1"), "listening");
  (await talk({ port: server.address().port }), server.close());
}

const ask = (path, options, body) =>
  new Promise(resolve => {
    const request = https.request(`https://localhost:${web}${path}`, { method: "POST", ...options }, async response =>
      resolve([response.statusCode, request.reusedSocket, `${await response.toArray()}`]),
    );
    request.on("error", error => resolve(error.code)).end(body);
  });
class Agent extends https.Agent {
  addRequest(...args) {
    log(new Error().stack.includes("node:https:"));
    super.addRequest(...args);
  }
  createConnection(...args) {
    return (log("connecting"), super.createConnection(...args));
  }
}
const agent = new Agent({ ca: [other, root], keepAlive: true });
log(await ask("/", { agent }, "one"), await ask("/", { agent }, "two"), await ask("/", {}, "three"));
// More than a socket takes at once, in both directions.
for (const length of [1, 2977, 3e4, 2e6]) {
  const body = Array.from({ length }, (_, n) => n).join(" ");
  const viaFetch = await fetch(`https://localhost:${web}/`, { method: "POST", body, tls: { ca: root } });
  log((await viaFetch.text()) === body, (await ask("/", { agent }, body))[2].replaceAll(",", "") === body);
}
log(
  tls.rootCertificates.length,
  tls.rootCertificates[3],
  ["default", "system", "extra"].map(kind => tls.getCACertificates(kind).length),
);
tls.setDefaultCACertificates([root, ...tls.rootCertificates]);
log(tls.getCACertificates());
tls.setDefaultCACertificates([other + root, Buffer.from(root)]);
checkpoint();
log(tls.getCACertificates(), await ask("/seen", {}), await ask("/", { ca: [] }));
const inEngine = () => new Function("/* bun:jsc */ return process.getBuiltinModule('node:tls').getCACertificates()")();
log(+process.env.ENGINE_AT ? inEngine() : tls.getCACertificates());

const certificates = [leaf, middle, root].map(pem => new X509Certificate(pem));
for (const c of certificates) {
  log(
    c.subject,
    c.issuer,
    c.subjectAltName,
    c.validFrom,
    c.validTo,
    c.serialNumber,
    c.fingerprint256,
    c.ca,
    c.keyUsage,
    `${new X509Certificate(c.raw)}`,
  );
  log(
    certificates.map(by => [c.checkIssued(by), c.verify(by.publicKey)]),
    c.publicKey.asymmetricKeyDetails,
    c.publicKey instanceof KeyObject,
  );
  const jwk = c.publicKey.export({ format: "jwk" });
  log(jwk, createPublicKey({ key: jwk, format: "jwk" }).export({ type: "spki", format: "der" }).toString("hex"));
}

if (process.env.ENGINE_AT) {
  const [first] = certificates;
  log(
    first.checkHost("localhost"),
    first.infoAccess,
    first.publicKey.equals(createPublicKey(key)),
    first.publicKey.export({ type: "spki", format: "pem" }),
  );
  for (const make of [() => new X509Certificate("no"), () => tls.createSecureContext({ key: "no" })])
    try {
      make();
    } catch (error) {
      log(error.code);
    }
  // The engine has the new authorities too.
  const handshake = Promise.withResolvers();
  await Bun.connect({
    hostname: "127.0.0.1",
    port: newer,
    tls: true,
    socket: { data() {}, handshake: (s, _, error) => (handshake.resolve(error), s.end()) },
  });
  log(await handshake.promise);
  const context = tls.createSecureContext(identity);
  const servers = [
    tls.createServer(
      { SNICallback: (_, done) => done(null, context) },
      socket => (log(socket instanceof tls.TLSSocket), socket.pipe(socket)),
    ),
    net.createServer(raw =>
      (socket => socket.pipe(socket))(new tls.TLSSocket(raw, { isServer: true, secureContext: context })),
    ),
  ];
  for (const server of servers) {
    await event(server.listen(0, "127.0.0.1"), "listening");
    await talk({ port: server.address().port, servername: "localhost" });
    log(server.close() instanceof net.Server);
  }
}
peer.kill();
log({ ...tls.checkServerIdentity("one", { subject: { CN: "other" } }) });
