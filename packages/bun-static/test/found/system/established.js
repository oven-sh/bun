// The socket of a server of TLS only has its settings during the handshake. It still answers as in Bun, where it always has them.

import { once } from "node:events";
import net from "node:net";
import tls from "node:tls";
import firstCert from "../../../../../test/js/node/test/fixtures/keys/agent1-cert.pem" with { type: "text" };
import firstKey from "../../../../../test/js/node/test/fixtures/keys/agent1-key.pem" with { type: "text" };
import secondCert from "../../../../../test/js/node/test/fixtures/keys/agent2-cert.pem" with { type: "text" };
import secondKey from "../../../../../test/js/node/test/fixtures/keys/agent2-key.pem" with { type: "text" };
import thirdCert from "../../../../../test/js/node/test/fixtures/keys/ec-cert.pem" with { type: "text" };
import thirdKey from "../../../../../test/js/node/test/fixtures/keys/ec-key.pem" with { type: "text" };

const host = "127.0.0.1";
const first = { key: firstKey, cert: firstCert };
const second = { key: secondKey, cert: secondCert };
const third = { key: thirdKey, cert: thirdCert };
const several = { key: [secondKey, thirdKey], cert: [secondCert, thirdCert] };
const [psk, ciphers] = [Buffer.alloc(16, 1), "PSK+HIGH"];

function attempt(f) {
  try {
    return f();
  } catch (error) {
    return error.message;
  }
}
const answersOf = socket => [
  socket.getCertificate()?.serialNumber,
  socket.getX509Certificate()?.serialNumber,
  socket.getPeerCertificate(true)?.serialNumber,
  socket.getCipher(),
  socket.getProtocol(),
  socket.getEphemeralKeyInfo(),
  socket.isSessionReused(),
  [socket.getFinished(), socket.getPeerFinished(), socket.exportKeyingMaterial(9, "label")].map(bytes => bytes?.length),
  [!!socket.getSession(), socket.servername, socket.alpnProtocol, socket.authorized, socket.authorizationError],
];
const CHANGES = [
  () => {},
  socket => socket.renegotiate({ requestCert: true, rejectUnauthorized: true }),
  socket => socket.renegotiate({ requestCert: false }),
  socket => socket.setKeyCert({}),
  socket => socket.setKeyCert(third),
  socket => socket.setKeyCert(several),
  socket => socket.setMaxSendFragment(512),
  socket => socket.disableRenegotiation(),
];
function serve(socket) {
  for (const change of CHANGES) console.log(JSON.stringify([attempt(() => change(socket)), ...answersOf(socket)]));
  socket.pipe(socket);
}
async function exchange(ofServer, ofClient, versions = ["TLSv1.2", "TLSv1.3"]) {
  const server = tls.createServer(ofServer, serve);
  await once(server.listen(0, host), "listening");
  const options = { host, port: server.address().port, servername: "name", rejectUnauthorized: false, ...ofClient };
  const sent = Buffer.alloc(50000, "0123456");
  for (const maxVersion of versions)
    for (let n = 0, sessions = []; n < 2; n++) {
      const socket = tls.connect({ ...options, maxVersion, session: sessions[0] });
      let got = Buffer.alloc(0);
      socket.on("session", session => sessions.push(session)).write(sent);
      socket.on("data", bytes => (got = Buffer.concat([got, bytes])).length < sent.length || socket.end());
      await once(socket, "close");
      console.log(got.equals(sent));
    }
  server.close();
}
/** Before the client has sent anything. */
async function changeEarly(wraps, change, ofServer) {
  const options = { ...first, isServer: true, ...ofServer };
  const server = wraps ? net.createServer() : tls.createServer(options, socket => socket.end("text"));
  await once(server.listen(0, host), "listening");
  const plain = net.connect(server.address().port, host);
  const [accepted] = await once(server, "connection");
  const socket = wraps ? new tls.TLSSocket(accepted, options).on("secure", () => socket.end("text")) : accepted;
  await new Promise(setImmediate);
  console.log(JSON.stringify([attempt(() => change(socket))]));
  socket.on("error", ({ code }) => console.log(code));
  server.on("tlsClientError", ({ code }) => console.log(code));
  const client = tls.connect({ socket: plain, rejectUnauthorized: false }).on("error", () => {});
  client.on("data", bytes => console.log(String(bytes), client.getPeerCertificate().serialNumber));
  await Promise.all([client, socket.resume()].map(each => new Promise(resolve => each.on("close", resolve))));
  server.close();
}
/** A client that has been accepted keeps the sessions of that time, whatever changes before it sends something. */
async function resumeAfter(change) {
  const server = tls.createServer(first, socket => socket.end("text"));
  await once(server.listen(0, host), "listening");
  async function accept() {
    const plain = net.connect(server.address().port, host);
    return (await Promise.all([once(server, "connection"), once(plain, "connect")]), plain);
  }
  async function shakeHands(socket, session) {
    const client = tls.connect({ socket, session, rejectUnauthorized: false }).on("session", made => (session = made));
    await once(client.resume(), "secureConnect");
    console.log(client.isSessionReused(), client.getPeerCertificate().serialNumber);
    return (await once(client, "close"), session);
  }
  const before = await shakeHands(await accept());
  const waiting = [await accept(), await accept(), await accept()];
  change(server);
  const after = await shakeHands(await accept());
  await shakeHands(waiting[0], before);
  await shakeHands(waiting[1], after);
  await shakeHands(await accept(), await shakeHands(waiting[2]));
  server.close();
}
function ALPNCallback({ protocols }) {
  return (this.setKeyCert(second), protocols[0]);
}

const CASES = {
  plain: () => exchange(first),
  async early() {
    const ask = socket => [socket.getCertificate()?.serialNumber, socket.getProtocol(), socket.isSessionReused()];
    // A socket that wraps another has its settings from the start.
    for (const wraps of [false, true]) {
      for (const change of [...CHANGES, ask]) await changeEarly(wraps, change);
      await changeEarly(wraps, () => {}, { requestCert: true, rejectUnauthorized: true, ca: secondCert });
    }
  },
  async resumed() {
    await resumeAfter(server => server._sharedCreds.context.setSessionIdContext("other"));
    await resumeAfter(server => server._sharedCreds.context.addCACert(secondCert));
    await resumeAfter(server => server.setTicketKeys(Buffer.alloc(48, 1)));
    await resumeAfter(server => (server.setSecureContext(second), Bun.gc(true)));
  },
  several: () => exchange(several),
  byName: () =>
    exchange({ ...first, SNICallback: (_, answer) => setImmediate(answer, null, tls.createSecureContext(second)) }),
  byProtocol: () => exchange({ ...first, ALPNCallback }, { ALPNProtocols: ["a"] }),
  mutual: () => exchange({ ...first, requestCert: true, ca: secondCert }, second),
  presharedKey: () =>
    exchange(
      { ciphers, pskCallback: () => psk },
      { ciphers, pskCallback: () => ({ psk, identity: "a" }), checkServerIdentity() {} },
      ["TLSv1.2"],
    ),
};
process.argv[2] ? await CASES[process.argv[2]]() : console.log(Object.keys(CASES).join());
