// Each write gets its callback, and each socket closes, however its connection ends.
import { once } from "node:events";
import http from "node:http";
import { Duplex } from "node:stream";
import tls from "node:tls";
import { leaf as cert, key } from "../system/peers/network.json";

const [name, engine] = process.argv.slice(2);
if (engine) new Function("/* bun:jsc */")();
const log = [];
const note = event => void log.push(event);
const ignore = () => {};
const turn = () => new Promise(setImmediate);
const callbackOf = name => error => note(name + ":" + (error?.code ?? "ok"));
async function settle() {
  for (let n = 0; n < 20; n++) await turn();
}

/** While "held" is a list, the output goes there. */
class Wire extends Duplex {
  _read() {}
  _write(chunk, _, callback) {
    this.held ? this.held.push(chunk) : setImmediate(() => this.other.push(chunk));
    callback();
  }
}
async function secure(near, far) {
  const peer = new tls.TLSSocket(far, { isServer: true, key, cert }).on("error", ignore);
  const socket = tls.connect({ socket: near, rejectUnauthorized: false });
  (await Promise.all([once(socket, "secureConnect"), once(peer, "secure")]), await settle());
  return { socket, peer, near, far };
}
function overStreams() {
  const [near, far] = [new Wire(), new Wire()];
  [near.other, far.other] = [far, near];
  return secure(near, far);
}

await {
  async inside() {
    const { socket, near } = await overStreams();
    near._write = () => void socket.destroy();
    socket.write("a", callbackOf("write"));
  },
  async twice() {
    const { socket, near } = await overStreams();
    const request = http.request({ method: "POST", createConnection: () => socket }).on("error", ignore);
    near._write = (chunk, _, callback) => void settle().then(() => callback(new Error("failed")));
    near._destroy = ignore;
    (request.flushHeaders(), await turn());
    request.write("a", error => (note(error.code), request.end()));
    await settle();
  },
}[name]();
(await settle(), console.log(...log), process.exit());
