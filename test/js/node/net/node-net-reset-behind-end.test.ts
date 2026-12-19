import { describe, expect, test } from "bun:test";
import { tls as certs, isWindows } from "harness";
import { once } from "node:events";
import net, { type AddressInfo } from "node:net";
import tls from "node:tls";

// Node stops reading at the peer's end. A reset that comes behind it is the error of a write, the one in flight or the next:
// its callback hears of it first, and what the peer had sent stays with the reader.
const kinds = {
  tcp: {
    listen: (accept: (socket: net.Socket) => void) => net.createServer({ allowHalfOpen: true }, accept),
    connect: (options: net.TcpNetConnectOpts) => net.connect(options),
    connected: "connect",
  },
  tls: {
    listen: (accept: (socket: net.Socket) => void) =>
      tls.createServer({ key: certs.key, cert: certs.cert, allowHalfOpen: true }, accept),
    connect: (options: net.TcpNetConnectOpts) => tls.connect({ ...options, ca: certs.cert }),
    connected: "secureConnect",
  },
};

interface PairOptions {
  allowHalfOpen: boolean;
  paused: boolean;
  beforeEnd?: (client: net.Socket, peer: net.Socket) => void | Promise<void>;
}

/** For what a socket emits no event for. */
async function until(isTrue: () => boolean) {
  while (!isTrue()) await new Promise(resolve => setImmediate(resolve));
}

describe.each(["tcp", "tls"] as const)("%s", kind => {
  const { listen, connect, connected } = kinds[kind];

  /** A client whose peer has sent "x" and its end. The peer reads nothing. */
  async function pair({ allowHalfOpen, paused, beforeEnd }: PairOptions) {
    const accepted = Promise.withResolvers<net.Socket>();
    const server = listen(accepted.resolve);
    await once(server.listen(0, "127.0.0.1"), "listening");
    const client = connect({ port: (server.address() as AddressInfo).port, host: "127.0.0.1", allowHalfOpen });
    const events: string[] = [];
    const describeError = (error: any) =>
      error ? `${error.syscall} (${error.message === `${error.syscall} ${error.code}`})` : "ok";
    client.on("data", chunk => events.push(`data ${chunk}`));
    client.on("end", () => events.push("end"));
    client.on("error", error => events.push(`error ${describeError(error)}`));
    client.on("close", hadError => events.push(`close ${hadError}`));
    const closed = new Promise<void>(resolve => client.on("close", () => resolve()));
    const [peer] = await Promise.all([accepted.promise, once(client, connected)]);
    peer.on("error", () => {});
    peer.pause();
    if (paused) client.pause();
    await beforeEnd?.(client, peer);
    const ended = paused ? undefined : once(client, "end");
    await new Promise<void>(resolve => peer.end("x", resolve));
    // A paused reader has no 'end' yet when its socket has read it. A reset may drop what is still unread.
    await (ended ?? until(() => (client as any)._readableState.ended));
    return {
      client,
      peer,
      events,
      closed,
      /** The reset has come: the handle is closed, though the socket says nothing of it. */
      hasLostConnection: () => (client as any)._handle.readyState <= 0,
      write: (data: string | Buffer, name: string) =>
        new Promise<boolean>(resolve =>
          client.write(data, error => {
            events.push(`${name} ${describeError(error)}`);
            resolve(!error);
          }),
        ),
      [Symbol.dispose]() {
        client.destroy();
        peer.destroy();
        server.close();
      },
    };
  }

  test("the next write fails", async () => {
    using p = await pair({ allowHalfOpen: true, paused: false });
    p.peer.destroy();
    await once(p.peer, "close");
    // The first one makes the peer's kernel answer with a reset.
    expect(await p.write("hello", "first")).toBe(true);
    await until(p.hasLostConnection);
    expect({ events: p.events, destroyed: p.client.destroyed }).toEqual({
      events: ["data x", "end", "first ok"],
      destroyed: false,
    });
    expect(await p.write("hello", "next")).toBe(false);
    await p.closed;
    expect(p.events.slice(3)).toEqual(["next write (true)", "error write (true)", "close true"]);
  });

  test.each([true, false])("a write in flight fails (allowHalfOpen: %s)", async allowHalfOpen => {
    using p = await pair({ allowHalfOpen, paused: true });
    // More than the kernel takes, but on Windows, where send() takes all of it. There the next write hears of the reset.
    const isTakenWhole = isWindows && kind === "tcp";
    const written = p.write(Buffer.alloc(16 * 1024 * 1024, "b"), "write");
    p.peer.destroy();
    expect(await written).toBe(isTakenWhole);
    if (isTakenWhole) {
      await until(p.hasLostConnection);
      expect(await p.write("hello", "next")).toBe(false);
    }
    await p.closed;
    expect(p.events).toEqual([
      ...(isTakenWhole ? ["write ok", "next write (true)"] : ["write write (true)"]),
      "error write (true)",
      "close true",
    ]);
  });

  // send() takes all of it on Windows, so no write is in flight there, and none follows.
  test.each([true, false])(
    "a write that the peer had not taken at its end fails (allowHalfOpen: %s)",
    async allowHalfOpen => {
      const written = Promise.withResolvers<boolean>();
      using p = await pair({
        allowHalfOpen,
        paused: true,
        beforeEnd: client => void client.write(Buffer.alloc(16 * 1024 * 1024, "b"), error => written.resolve(!error)),
      });
      p.peer.destroy();
      expect(await written.promise).toBe(isWindows && kind === "tcp");
      await p.closed;
      expect(p.events).toEqual(["error write (true)", "close true"]);
    },
  );

  test("a write that the peer had taken before its end is no error", async () => {
    const size = 1024 * 1024;
    using p = await pair({
      allowHalfOpen: true,
      paused: false,
      beforeEnd: async (client, peer) => {
        let received = 0;
        const arrived = new Promise<void>(resolve => {
          peer.on("data", chunk => {
            if ((received += chunk.length) === size) resolve();
          });
          peer.resume();
        });
        await Promise.all([
          arrived,
          new Promise<void>(resolve => client.write(Buffer.alloc(size, "b"), () => resolve())),
        ]);
      },
    });
    p.peer.resetAndDestroy();
    // With nothing left to read or write, a socket on Windows only hears of the reset from its next write.
    if (isWindows) await once(p.peer, "close");
    else await until(p.hasLostConnection);
    // An error would come within the next ticks.
    for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve));
    expect({ events: p.events, destroyed: p.client.destroyed }).toEqual({
      events: ["data x", "end"],
      destroyed: false,
    });
  });

  test("a reader that stopped still gets what the peer had sent", async () => {
    using p = await pair({ allowHalfOpen: false, paused: true });
    p.peer.destroy();
    await once(p.peer, "close");
    expect(await p.write("hello", "write")).toBe(true);
    await until(p.hasLostConnection);
    p.client.resume();
    await p.closed;
    expect(p.events).toEqual(["write ok", "data x", "end", "close false"]);
  });
});
