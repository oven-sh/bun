// For bun-serve-date.test.ts. Holds one idle socket, and nothing else that could turn the event loop: no timer and
// no other handle. The test is the peer of that socket. It marks the start and the end of an idle time with one
// event each on the socket, and this process prints how many times its loop turned from the one to the other.
//
//   bun bun-serve-date-idle-fixture.ts <kind> [port]
//
// tcp: a client socket to the listener that the test runs on [port]. The events are the bytes "s" and "e".
// serve, node:http: a connection of a server. The port is printed first, and the test is the client. The events
//   are the requests /start and /end on one connection.
import { getEventLoopStats } from "bun:internal-for-testing";
import http from "node:http";

const [kind, port] = [process.argv[2], Number(process.argv[3])];

let before = 0;
function start() {
  before = getEventLoopStats().iteration;
}
function end() {
  console.log(JSON.stringify({ iterations: getEventLoopStats().iteration - before }));
}
function onRequest(path: string) {
  if (path === "/start") start();
  if (path === "/end") end();
}

if (kind === "serve") {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    // The connection has to outlive the idle time.
    idleTimeout: 0,
    fetch(request) {
      onRequest(new URL(request.url).pathname);
      return new Response("ok");
    },
  });
  console.log(server.port);
} else if (kind === "node:http") {
  const server = http.createServer((request, response) => {
    onRequest(request.url!);
    response.end("ok");
  });
  // No timer of the server may fall in the idle time.
  server.keepAliveTimeout = 0;
  server.headersTimeout = 0;
  server.requestTimeout = 0;
  server.listen(0, "127.0.0.1", () => console.log((server.address() as { port: number }).port));
} else {
  await Bun.connect({
    hostname: "127.0.0.1",
    port,
    socket: {
      data(_, chunk) {
        const event = chunk.toString();
        if (event === "s") start();
        if (event === "e") {
          end();
          process.exit(0);
        }
      },
      close() {
        console.error("the listener closed the connection");
        process.exit(1);
      },
      error(_, error) {
        console.error(error);
        process.exit(1);
      },
    },
  });
}
