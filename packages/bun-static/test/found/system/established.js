// The socket of a server of TLS frees its settings after the handshake. It still answers as in Bun, which keeps them.

import { once } from "node:events";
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
function ALPNCallback({ protocols }) {
  return (this.setKeyCert(second), protocols[0]);
}

const CASES = {
  plain: () => exchange(first),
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
