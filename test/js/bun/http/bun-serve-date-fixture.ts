// Server for bun-serve-date.test.ts. PROTOCOL picks what it speaks: "http1.1" is plain HTTP, "http2" is TLS with
// ALPN h2, and "http3" is QUIC with no TCP listener. Every response carries x-now, the clock of this process when
// the handler ran. Prints the port once it listens, and stops when stdin ends.
//
// UNREF and UNHANDLED_REJECTION are for `bun --hot`, which keeps the process alive after either: the server does
// not keep the process alive, or a promise is rejected with no handler. The test ends that process.
const protocol = process.env.PROTOCOL;

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  tls: protocol === "http1.1" ? undefined : { cert: process.env.TLS_CERT!, key: process.env.TLS_KEY! },
  http2: protocol === "http2",
  http3: protocol === "http3",
  http1: protocol !== "http3",
  fetch: () => new Response("ok", { headers: { "x-now": String(Date.now()) } }),
});
console.log(server.port);

if (process.env.UNREF) {
  server.unref();
} else if (process.env.UNHANDLED_REJECTION) {
  Promise.reject(new Error("rejected for bun-serve-date.test.ts"));
} else {
  // Bun.stdin and not process.stdin: node's streams take about a second to load on a debug build.
  for await (const _ of Bun.stdin.stream()) {
  }
  // stop(true) sends CONNECTION_CLOSE, so the QUIC session that the test pooled does not retransmit to a dead port.
  await server.stop(true);
  process.exit(0);
}
