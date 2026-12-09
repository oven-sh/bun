const WS = require("ws");
const server = Bun.serve({
  port: 0,
  fetch: (request, server) => void server.upgrade(request, { data: new URL(request.url).pathname }),
  websocket: {
    open: s => s.send("a"),
    message: (s, m) => m === "end" && s.close(65536, "x"),
    close: (s, code) => console.log("closed", s.data, code),
  },
});
const at = path => `ws://127.0.0.1:${server.port}/${path}`;
(async () => {
  const first = new WS(at(1));
  console.log(await new Promise(done => first.on("message", () => first.send("b", done))));
  const second = new WebSocket(at(2));
  console.log(await new Promise(done => (second.onmessage = () => (second.send("b"), done(second.bufferedAmount)))));
  try {
    second.ping(new SharedArrayBuffer(1));
  } catch (e) {
    console.log(e.code, e.message);
  }
  const third = new WebSocket(at(3));
  third.onmessage = () => third.send("end");
  console.log(await new Promise(done => (third.onclose = e => done(e.code))));
  server.stop(true);
})();
