// Options that are present but say nothing, as from variables that are not set.
import { createSecureContext } from "node:tls";
import { leaf as cert, key } from "../system/peers/network.json";
import { ask, attempt, checkpoint, open, serve, show } from "./common.js";

const fetch = request => new Response(request.url);
for (const none of [undefined, null]) {
  const unset = { key: none, cert: none, ca: [], passphrase: none, requestCert: false, ALPNProtocols: none, pfx: none };
  for (const options of [
    { tls: {} },
    { tls: unset },
    { tls: [unset] },
    { tls: { __proto__: null, ...unset } },
    unset,
    { app: none, baseURI: "", unix: false, id: none, idleTimeout: none, error: none },
    { websocket: { message() {}, open: none, close: "", idleTimeout: none } },
  ]) {
    using server = serve({ fetch, ...options });
    await ask(server, "GET /");
  }
  const seemsEmpty = Object.assign([{ key, cert }], { *[Symbol.iterator]() {} });
  for (const tls of [{ ...unset, key, cert }, [unset, { key, cert }], seemsEmpty]) {
    using server = serve({ fetch, tls });
    show(server.protocol, (await globalThis.fetch(server.url, { tls: { rejectUnauthorized: false } })).status);
  }
  const socket = { open: client => void client.end("plain"), data() {} };
  using listener = Bun.listen({ hostname: "127.0.0.1", port: 0, tls: unset, socket });
  show(await open(listener).closed);
  checkpoint();
}
// Each of these asks for TLS, even without a certificate.
if (process.env.ENGINE_AT)
  for (const tls of [{ passphrase: "" }, { rejectUnauthorized: false }, { requestCert: true }, { key }])
    for (const options of [{ tls }, tls]) {
      using server = serve({ fetch, ...options });
      show(server.protocol);
    }
if (process.env.ENGINE_AT) {
  const secureContext = createSecureContext({ key, cert }).context;
  for (const tls of [{ secureContext }, { __proto__: { secureContext } }, { __proto__: { key, cert } }]) {
    const socket = { data: client => void client.end("plain") };
    using listener = Bun.listen({ hostname: "127.0.0.1", port: 0, tls, socket });
    show((await open(listener, "not a handshake").closed).includes("plain"));
  }
}
if (process.env.ENGINE_AT) {
  const proxy = new Proxy([], {});
  for (const options of [{ tls: proxy }, { tls: { key: proxy } }, { tls: { key, cert: proxy } }, { ca: proxy }])
    show(attempt(() => void serve({ fetch, ...options }).stop()));
  show(attempt(() => Bun.listen({ hostname: "127.0.0.1", port: 0, tls: { ca: proxy }, socket: { data() {} } }).stop()));
}
