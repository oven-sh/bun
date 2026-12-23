// A call of the library that the program makes with the last of its stack is not left half done.
import { createCipheriv, createHash, createHmac } from "node:crypto";

const { log } = console;
const hostname = "127.0.0.1";
/** Tries it with more and more room until it returns. */
function atOverflow(f) {
  function descend() {
    try {
      return [descend()[0]];
    } catch {
      return [f()];
    }
  }
  return descend()[0];
}
async function withWebSockets(f) {
  let peer;
  const websocket = { open: socket => void (peer = socket), message() {} };
  const server = Bun.serve({ hostname, port: 0, fetch: request => void server.upgrade(request), websocket });
  const client = new WebSocket(server.url);
  await new Promise(resolve => (client.onopen = resolve));
  atOverflow(() => f({ server, client, peer }));
  log((await new Promise(resolve => (client.onclose = resolve))).code);
  await server.stop();
}

const CASES = {
  close: () => withWebSockets(({ peer }) => peer.close(4000)),
  terminate: () => withWebSockets(({ peer }) => peer.terminate()),
  closeOfClient: () => withWebSockets(({ client }) => client.close(4000)),
  stopAll: () => withWebSockets(({ server }) => server.stop(true)),
  async stop() {
    const server = Bun.serve({ hostname, port: 0, fetch: () => new Response() });
    await fetch(server.url);
    log(await atOverflow(() => server.stop()));
  },
  async end() {
    const socket = { data: (_, bytes) => log(bytes), close: () => server.stop() };
    const server = Bun.listen({ hostname, port: 0, socket });
    const client = await Bun.connect({ hostname, port: server.port, socket: { data() {} } });
    atOverflow(() => client.end("a"));
  },
  digests() {
    for (const hash of [createHash("sha1"), createHmac("sha1", "a"), new Bun.CryptoHasher("sha1")])
      (atOverflow(() => hash.update("a")), log(atOverflow(() => hash.digest("hex"))));
  },
  cipher() {
    const block = Buffer.alloc(16);
    const cipher = createCipheriv("aes-128-cbc", block, block);
    log(
      atOverflow(() => cipher.update(block)),
      atOverflow(() => cipher.final()),
    );
  },
};
process.argv[2] ? CASES[process.argv[2]]() : log(Object.keys(CASES).join());
