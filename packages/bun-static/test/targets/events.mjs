// Eight events of each kind arrive at once. Prints the kinds in which the targets that one has shown outlast a collection in the next.
import dgram from "node:dgram";
import { once } from "node:events";
import { stat } from "node:fs";
import http from "node:http";
import http2 from "node:http2";
import net from "node:net";
import { gzip } from "node:zlib";

const [leavesJob, hasEngine] = ["job", "engine"].map(word => process.argv.includes(word));
const callEngine = hasEngine ? (0, eval)("/* bun:jsc */ f => f()" + process.argv[2].slice(99)) : f => f();
const [COUNT, hostname, REQUEST] = [8, "127.0.0.1", "GET / HTTP/1.1\r\nHost: a\r\n\r\n"];
const times = f => Array.from({ length: COUNT }, () => f());

let [refs, kept, left, done, garbage] = [[], 0, 0];
const newRefs = () => Array.from({ length: 20 }, () => new WeakRef({}));
function countAlive(refs) {
  for (let n = 0; n < 4000; n++) garbage = Array(2000).fill(n);
  return refs.filter(ref => ref.deref()).length;
}
/** Nothing that it does ends its own turn. */
function eventWith(action) {
  const own = newRefs();
  action();
  if (countAlive(own) < own.length) console.log("lost");
  if (refs.filter(ref => ref.deref()).length > refs.length / 2) kept++;
  refs = newRefs();
  if (leavesJob) Promise.resolve().then(() => garbage.length);
  if (!--left) done();
}
const event = () => eventWith(() => {});
async function test(name, start) {
  await Bun.sleep(1);
  [refs, kept, left] = [[], 0, COUNT];
  await new Promise(resolve => ((done = resolve), start()));
  // A collection may happen to make some of them old.
  if (kept > 2) console.log(name);
}

const portOf = async server => (await once(server.listen(0, hostname), "listening"), server.address().port);
async function connect(port) {
  const socket = net.connect(port, hostname).setNoDelay().resume();
  return (await once(socket, "connect"), socket);
}
async function testClients(name, port, sent = 0) {
  const clients = await Promise.all(times(() => connect(port)));
  for (const client of clients) client.write(REQUEST.slice(0, sent));
  await test(name, () => clients.forEach(client => client.write(REQUEST.slice(sent))));
}
const serve = (fetch, message = event) => Bun.serve({ port: 0, hostname, fetch, websocket: { message } }).port;
const listen = socket => Bun.listen({ port: 0, hostname, socket }).port;
async function openSocket(message) {
  const socket = new WebSocket(`ws://${hostname}:${serve((request, server) => void server.upgrade(request), message)}`);
  return (await new Promise(resolve => (socket.onopen = resolve)), socket);
}

for (const [name, port] of [
  ["Bun.serve", serve(() => (event(), new Response("")))],
  ["http", await portOf(http.createServer((_, response) => eventWith(() => response.end())))],
]) {
  await testClients(name + "-new", port);
  await testClients(name + "-open", port, 1);
  const client = await connect(port);
  await test(name + "-pipelined", () => client.write(REQUEST.repeat(COUNT)));
}
const answerAndClose = socket => socket.on("data", () => eventWith(() => (socket.write("a"), socket.destroy())));
await testClients("net", await portOf(net.createServer(answerAndClose)));
await testClients("Bun.listen", listen({ data: socket => eventWith(() => socket.end()), close() {} }));
const accepting = listen({ open: event, data() {} });
await test("accept", () => times(() => connect(accepting)));

const sender = await openSocket(socket => eventWith(() => socket.cork(() => socket.send("a"))));
await test("ServerWebSocket", () => times(() => sender.send("a")));
const receiver = await openSocket(socket => void times(() => socket.send("a")));
await test("WebSocket", () => ((receiver.onmessage = event), receiver.send("a")));
const streams = http2.createServer((_, response) => eventWith(() => response.end()));
const session = http2.connect(`http://${hostname}:${await portOf(streams)}`);
await once(session, "connect");
await test("http2", () => times(() => session.request({ ":path": "/" }).resume()));

const [datagrams, udp] = [
  dgram.createSocket("udp4", event),
  await Bun.udpSocket({ hostname, socket: { data: event } }),
];
await once(datagrams.bind(0, hostname), "listening");
await test("dgram", () => times(() => udp.send("a", datagrams.address().port, hostname)));
await test("Bun.udpSocket", () => times(() => udp.send("a", udp.port, hostname)));

for (const f of [event, () => eventWith(() => callEngine(newRefs))]) {
  await test("timeout", () => times(() => setTimeout(f, 1)));
  await test("immediate", () => times(() => setImmediate(f)));
}
await test("tick", () => times(() => process.nextTick(event)));
await test("job", () => times(() => queueMicrotask(event)));
await test("stat", () => (times(() => stat("/", event)), Bun.sleepSync(20)));
await test("zlib", () => (times(() => gzip("a", event)), Bun.sleepSync(20)));
const { port1, port2 } = new MessageChannel();
await test("port", () => ((port2.onmessage = event), times(() => port1.postMessage(1))));
process.exit();
