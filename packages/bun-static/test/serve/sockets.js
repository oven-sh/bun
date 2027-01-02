// The WebSockets of a server, with a client that writes its own frames.
import {
  ask,
  attempt,
  brief,
  checkpoint,
  describe,
  head,
  membersOf,
  open,
  pattern,
  serve,
  show,
  until,
} from "./common.js";

const HANDSHAKE = ["Upgrade: websocket", "Connection: Upgrade", "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ=="];
const frame = (first, text = "") => String.fromCharCode(first, 128 | text.length, 0, 0, 0, 0) + text;
const events = [];
let newest;
const websocket = {
  open(socket) {
    newest = socket;
    events.push(["open", socket.data, socket.readyState, socket.remoteAddress]);
    if (socket.data === "fails") throw new Error("in open");
  },
  message(socket, message) {
    events.push(["message", typeof message === "string" ? message : message.constructor.name]);
    if (message === "throw") throw new Error("in message");
    events.push(socket.send(message));
  },
  ping: (_, data) => events.push(["ping", data]),
  pong: (_, data) => events.push(["pong", data]),
  drain: socket => socket.getBufferedAmount() || (socket.data = "drained"),
  close: (socket, code, reason) =>
    events.push(["close", code, reason, socket.readyState, socket.send("late"), socket.subscriptions]),
  error: error => events.push(describe(error)),
  maxPayloadLength: 100,
  perMessageDeflate: true,
};
const server = serve({
  websocket,
  routes: {
    async "/later/:name"(request) {
      await new Promise(resolve => setTimeout(resolve, 1));
      request.cookies.set("a", "b");
      request.signal.onabort = () => events.push("abort");
      server.upgrade(request, {
        data: request.params,
        headers: { "X-A": "1", "Sec-WebSocket-Protocol": "second", "Upgrade": "no" },
      });
    },
  },
  fetch(request) {
    if (!server.upgrade(request, { data: request.url.split("/")[3] })) return new Response("plain");
    events.push(["again", server.upgrade(request), server.requestIP(request)]);
  },
});
async function join(path, ...fields) {
  newest = undefined;
  const client = open(server, head(`GET ${path}`, ...HANDSHAKE, "Sec-WebSocket-Version: 13", ...fields));
  await until(() => newest);
  return [client, newest];
}
async function leave(client, last = frame(0x88, "\x03\xe8bye")) {
  client.send(last);
  show(brief(await client.closed), events.splice(0));
}

await ask(server, "GET /");
await ask(server, "POST /", ...HANDSHAKE, "Sec-WebSocket-Version: 13");
await ask(server, "GET /", ...HANDSHAKE, "Sec-WebSocket-Version: 8");
await leave((await join("/later/x", "Sec-WebSocket-Protocol: first, second"))[0]);
await leave((await join("/fails"))[0], "");
for (const last of [frame(0x81, "\xff"), frame(0x82, "a".repeat(101)), frame(0x83), frame(0x80, "a"), frame(0x88)])
  await leave((await join("/"))[0], last);
{
  const [client, socket] = await join("/echo", "Sec-WebSocket-Extensions: permessage-deflate");
  socket.send("a".repeat(99), true);
  client.send(
    frame(0x81, "\xc3\xa9") +
      frame(0x01, "a") +
      frame(0x89, "p") +
      frame(0x80, "b") +
      frame(0x8a) +
      frame(0x81, "throw"),
  );
  client.send(frame(0xc1, "\xf2\x48\xcd\xc9\xc9\x07\x00") + frame(0x82) + frame(0x81));
  await leave(client);
}
for (const type of ["nodebuffer", "uint8array", "ArrayBuffer", "blob", "other", 1]) {
  const [client, socket] = await join("/binary");
  show(
    attempt(() => (socket.binaryType = type)),
    socket.binaryType,
  );
  client.send(frame(0x82, "\x01\x02"));
  await leave(client);
}
{
  const [client, socket] = await join("/members");
  show(membersOf(Object.getPrototypeOf(socket)));
  const values = [undefined, "", "é", 1, new Uint16Array(1), new ArrayBuffer(1), "a".repeat(126)];
  for (const name of ["send", "sendText", "sendBinary", "ping", "pong"])
    show(
      name,
      values.map(x => attempt(() => socket[name](x))),
    );
  for (const name of ["publish", "publishText", "publishBinary"])
    show(
      name,
      values.map(x => attempt(() => socket[name]("a", x))),
    );
  show(
    attempt(() => socket.send("a", 1)),
    attempt(() => socket.subscribe("")),
    attempt(() => socket.close("a")),
  );
  show(
    socket.cork(same => same === socket && socket.cork(() => socket.send("corked"))),
    attempt(() => socket.cork(() => socket.send())),
  );
  show((socket.pause(), socket.isPaused), (socket.resume(), socket.isPaused));
  socket.close(4000, "é".repeat(99));
  show(
    socket.readyState,
    socket.subscribe("a"),
    socket.cork(() => 1),
    server.pendingWebSockets,
  );
  await leave(client);
}
{
  const [[first, one], [second, two]] = [await join("/one"), await join("/two")];
  show(one.subscribe("é"), one.subscribe("b"), two.subscribe("é"), one.isSubscribed("b"), one.subscriptions.sort());
  checkpoint();
  show(
    server.subscriberCount("é"),
    server.pendingWebSockets,
    one.publish("é", "from one"),
    server.publish("é", "to all"),
  );
  await until(() => first.text.includes("to all") && second.text.includes("to all"));
  show(one.unsubscribe("b"), one.unsubscribe("b"), server.publish("b", "to none"));
  server.reload({ websocket: { ...websocket, publishToSelf: true } });
  show(one.publish("é", new Uint8Array(2)));
  await leave(first);
  await leave(second);
}
{
  const [client, socket] = await join("/slow");
  show(
    [1, 2, 3, 4].map(() => socket.send(pattern(15e6))),
    socket.getBufferedAmount() > 0,
  );
  await until(() => socket.data === "drained");
  await leave(client);
}
for (const end of [socket => socket.terminate(), () => server.stop(true)]) {
  const [client, socket] = await join("/ended");
  await until(() => client.text);
  await end(socket);
  await leave(client, "");
}
