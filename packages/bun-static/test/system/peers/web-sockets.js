// An echo server on a port and on a path, and a proxy that wants a password.

import { connect, createServer } from "node:net";

const options = {
  fetch(request, server) {
    const { pathname, search } = new URL(request.url);
    const fields = [...request.headers].filter(([name]) => !/^(host|sec-websocket-key)$/.test(name));
    if (pathname === "/refuse") return new Response("no", { status: 403 });
    server.upgrade(request, { data: JSON.stringify([pathname + search, fields]) });
  },
  websocket: {
    perMessageDeflate: true,
    open: socket => socket.send(socket.data),
    message: (socket, data) => (data === "end" ? socket.close(4000, "asked") : socket.send(data, true)),
  },
};
const { port } = Bun.serve({ ...options, port: 0, hostname: "127.0.0.1" });
Bun.serve({ ...options, unix: "echo" });
const proxy = createServer(client =>
  client.once("data", head => {
    if (!head.includes(`Basic ${btoa("a:b c")}`)) return client.end("HTTP/1.1 407 Who\r\n\r\n");
    client.write("HTTP/1.1 200 OK\r\n\r\n");
    client
      .pipe(connect(port, "127.0.0.1"))
      .on("error", () => {})
      .pipe(client)
      .on("error", () => {});
  }),
).listen(0, "127.0.0.1", () => console.log(JSON.stringify([port, proxy.address().port])));
process.stdin.resume().on("end", () => process.exit());
