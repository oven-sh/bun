// A backend for the programs that need one: "/big" has 2 MB, "/ws" echoes, and the rest is "a".
const big = "y".repeat(2e6);
const options = {
  port: 0,
  hostname: "127.0.0.1",
  fetch: (request, server) =>
    request.url.endsWith("ws") ? void server.upgrade(request) : new Response(request.url.endsWith("big") ? big : "a"),
  websocket: { message: (socket, message) => void socket.send(message) },
};
const servers = [
  Bun.serve(options),
  Bun.serve({ ...options, tls: { key: Bun.file("key.pem"), cert: Bun.file("cert.pem") } }),
];

export const [httpUrl, httpsUrl] = servers.map(server => server.url.href);
export const stopOrigin = () => servers.forEach(server => server.stop(true));
