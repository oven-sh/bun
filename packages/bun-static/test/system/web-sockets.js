import { spawn } from "node:child_process";
import { once } from "node:events";
import { checkpoint } from "./common.js";
import { outcomes } from "./peers/outcomes.js";

const peer = spawn(process.env.PLAIN_BUN, [`${process.env.PEERS}/web-sockets.js`]);
const [port, proxyPort] = JSON.parse(await once(peer.stdout, "data"));
const [host, proxy] = [`127.0.0.1:${port}`, `127.0.0.1:${proxyPort}`];
process.env.NO_PROXY = process.env.no_proxy = "";

/** Returns all that happens until it has closed. */
function talk(url, options, send = () => {}) {
  const [socket, seen] = [new WebSocket(url, options), []];
  socket.onopen = event => (
    seen.push(event.isTrusted, socket.protocol, socket.extensions),
    send(socket),
    socket.send("end")
  );
  socket.onmessage = ({ data }) => seen.push(data.length > 1000 ? data.length : data);
  socket.onerror = ({ message, error }) => seen.push(message.replaceAll(host, "host"), error.code);
  socket.addEventListener("pong", ({ data }) => seen.push("pong", data));
  socket.addEventListener("handshake", ({ data }) => seen.push(data.statusCode, data.statusMessage));
  return new Promise(
    resolve => (socket.onclose = e => resolve([seen, e.code, e.reason, e.wasClean, socket.readyState])),
  );
}
await outcomes({
  plain: () => talk(`http://us%20er:p@${host}/a?b`, ["one", "two"]),
  options: () =>
    talk(`ws://u:p@${host}`, {
      headers: new Headers({ Authorization: "own", X: "é" }),
      protocol: "p",
      perMessageDeflate: false,
    }),
  path: () => talk(`ws+unix://${process.cwd()}/echo:/inner?q`),
  proxy: () => talk(`ws://far.invalid/`, { proxy: `http://a:b%20c@${proxy}` }),
  "proxy with headers": () =>
    talk(`ws://far.invalid/`, {
      proxy: { url: `http://${proxy}`, headers: { "Proxy-Authorization": `Basic ${btoa("a:b c")}` } },
    }),
  "no password": () => talk(`ws://far.invalid/`, { proxy: `http://${proxy}` }),
  refused: () => talk(`ws://u:secret@${host}/refuse`),
  nobody: () => talk("ws://127.0.0.1:1"),
  buffers: () =>
    talk(`ws://${host}`, undefined, socket => ((socket.binaryType = "arraybuffer"), socket.send(new Blob(["a"])))),
  blobs: () =>
    talk(`ws://${host}`, undefined, socket => ((socket.binaryType = "blob"), socket.send(new ArrayBuffer(2)))),
  closing: () => talk(`ws://${host}`, undefined, socket => socket.close(3000, "enough")),
  data: () =>
    talk(`ws://${host}`, undefined, socket => {
      checkpoint();
      for (const data of ["", "é\ud800", 5, new Uint16Array([1]), "long ".repeat(30000)]) socket.send(data);
      socket.ping("p");
    }),
});
peer.stdin.end();
