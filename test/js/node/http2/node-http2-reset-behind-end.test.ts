import { describe, expect, test } from "bun:test";
import { tls as certs, isWindows } from "harness";
import { once } from "node:events";
import http2 from "node:http2";
import net, { type AddressInfo, type Socket } from "node:net";
import tls from "node:tls";

// A half-open socket stays when its peer ends. An http2 session writes its frames to the connection itself, so the socket has no
// write that could fail when a reset comes behind that end: the reset itself closes the session. A peer that just goes away sends
// none until the next frame comes.
describe.each(["http", "https"] as const)("%s", protocol => {
  const half = { allowHalfOpen: true };
  const ca = certs.cert;

  function connectTo(port: number, socketOptions?: net.SocketConstructorOpts) {
    const raw = net.connect({ port, host: "127.0.0.1", ...socketOptions });
    if (protocol === "http") return { raw, socket: raw };
    return {
      raw,
      socket: tls.connect({ socket: raw, host: "localhost", ALPNProtocols: ["h2"], ca, ...socketOptions }),
    };
  }

  const sessions = {
    "a server": { server: half, peer: "client" },
    "connect()": { client: () => half, peer: "server" },
    "connect() over a socket of the program": {
      client: (port: number) => ({ createConnection: () => connectTo(port, half).socket }),
      peer: "server",
    },
  } as const;

  async function closeAfterEnd(
    name: keyof typeof sessions,
    leave: (peer: Socket, session: http2.Http2Session) => void,
  ) {
    const options: { server?: object; client?: (port: number) => object; peer: "client" | "server" } = sessions[name];
    const server =
      protocol === "http"
        ? http2.createServer(options.server)
        : http2.createSecureServer({ key: certs.key, cert: certs.cert, ...options.server });
    server.on("stream", stream => stream.on("error", () => {}).respond({ ":status": 200 }));
    const accepted = Promise.withResolvers<http2.ServerHttp2Session>();
    server.on("session", session => accepted.resolve(session.on("error", () => {})));
    // The server gets its connections from here, where the test keeps its end of them.
    const raw = Promise.withResolvers<Socket>();
    const front = net.createServer(half, socket => {
      raw.resolve(socket.on("error", () => {}));
      server.emit("connection", socket);
    });
    const listener = options.peer === "server" ? front : server;
    await once(listener.listen(0, "127.0.0.1"), "listening");
    const { port } = listener.address() as AddressInfo;

    const createConnection = () => {
      const { raw: ours, socket } = connectTo(port);
      raw.resolve(ours.on("error", () => {}));
      return socket;
    };
    const client = http2.connect(`${protocol}://localhost:${port}`, {
      ca,
      createConnection: undefined,
      ...(options.client?.(port) ?? { createConnection }),
    });
    client.on("error", () => {});
    const request = client.request({ ":path": "/" }).on("error", () => {});
    await once(request, "response");
    const session = options.peer === "server" ? client : await accepted.promise;
    const peer = await raw.promise;

    const ended = once(session.socket, "end");
    const closed = new Promise<void>(resolve => session.on("close", resolve));
    peer.end();
    await ended;
    expect(session.closed).toBe(false);
    leave(peer, session);
    await closed;
    expect(session.destroyed).toBe(true);
    client.destroy();
    listener.close();
  }

  const names = Object.keys(sessions) as (keyof typeof sessions)[];

  // On Windows no reset arrives from a peer that has sent its end and has nothing unread. The next frame gets one.
  test.skipIf(isWindows).each(names)("a reset behind the peer's end closes the session of %s", name =>
    closeAfterEnd(name, peer => peer.resetAndDestroy()),
  );

  test.each(names)("the next frame to a peer that is gone closes the session of %s", name =>
    closeAfterEnd(name, (peer, session) => {
      peer.on("close", () => session.destroyed || session.ping(() => {}));
      peer.destroy();
    }),
  );
});
