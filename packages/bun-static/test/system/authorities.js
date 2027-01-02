// Contexts with the same authorities share a store.
import { spawn } from "node:child_process";
import { X509Certificate } from "node:crypto";
import tls from "node:tls";
import { checkpoint, log } from "./common.js";
import { middle, other, root } from "./peers/network.json";

const peer = spawn(process.env.PLAIN_BUN, [`${process.env.PEERS}/visited.js`], { stdio: ["pipe", "pipe", "inherit"] });
const port = JSON.parse(await new Promise(resolve => peer.stdout.once("data", resolve)));
const get = (path, tls = { ca: root }) =>
  fetch(`https://127.0.0.1:${port}/${path}`, { tls, keepalive: false }).then(
    response => response.text(),
    error => error.code,
  );
(log(await get("first")), checkpoint());
for (const wrong of [{ ca: other }, {}, { ca: root, servername: "wrong.test" }]) log(await get("secret", wrong));

// A context takes these without parsing them.
log(tls.rootCertificates.every(pem => new X509Certificate(pem).subject));
const verdict = options =>
  new Promise(resolve => {
    const socket = tls.connect({ host: "127.0.0.1", port, ...options }, () => (socket.destroy(), resolve("accepted")));
    socket.on("error", error => resolve(error.code));
  });
const long = last => [...tls.rootCertificates, last];
for (const ca of [long(root), long(other), long(middle), []]) {
  const extended = tls.createSecureContext({ ca });
  log(await verdict({ ca }), await verdict({ ca, minVersion: "TLSv1.3" }));
  extended.context.addCACert(root);
  log(await verdict({ secureContext: extended }), await verdict({ ca, allowPartialTrustChain: true }));
  // Neither of those has changed what the others trust.
  log(await verdict({ ca }), await verdict({ ca, maxVersion: "TLSv1.2" }));
  log(await get(ca.includes(root) ? "second" : "secret", { ca }));
}
log(await get("last"));
peer.stdin.end();
