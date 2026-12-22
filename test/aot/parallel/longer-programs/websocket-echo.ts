// A program that runs for a while: three WebSocket clients that send texts and bytes.
let opened = 0,
  closed = 0;
const server = Bun.serve<{ id: number; n: number }>({
  port: 0,
  hostname: "127.0.0.1",
  fetch(req, server) {
    return server.upgrade(req, { data: { id: ++opened, n: 0 } })
      ? undefined
      : new Response("no upgrade", { status: 400 });
  },
  websocket: {
    message(ws, message) {
      ws.data.n++;
      if (typeof message === "string")
        ws.send(message === "stop" ? "stopped after " + ws.data.n : ws.data.n + ":" + message.toUpperCase());
      else ws.send(message.map(b => b ^ 255));
    },
    close() {
      closed++;
    },
  },
});
const run = (count: number) =>
  new Promise<string>((done, fail) => {
    const ws = new WebSocket(server.url.href.replace("http", "ws"));
    ws.binaryType = "arraybuffer";
    let i = 0,
      sum = 0;
    const send = () => {
      if (i === count) ws.send("stop");
      else if (i % 5 === 4) ws.send(Uint8Array.of(i & 255, 1, 2));
      else ws.send("message " + i);
      i++;
    };
    ws.onopen = send;
    ws.onmessage = ({ data }) => {
      if (typeof data === "string" && data.startsWith("stopped")) {
        ws.close();
        return done(data + " " + sum);
      }
      sum += typeof data === "string" ? data.length : new Uint8Array(data).reduce((a, b) => a + b, 0);
      send();
    };
    ws.onerror = () => fail(new Error("socket"));
  });
console.log((await Promise.all([run(500), run(700), run(800)])).join("\n"));
for (let i = 0; i < 100 && closed < 3; i++) await Bun.sleep(5);
console.log(opened, closed, (await fetch(server.url)).status);
server.stop(true);
