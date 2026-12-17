import { expect, test } from "bun:test";
import { once } from "node:events";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import net, { type AddressInfo } from "node:net";

test.each(["close", "keep-alive"])(
  "a client that ends and then resets in the middle of a response closes the request (Connection: %s)",
  async connection => {
    const requested = Promise.withResolvers<[IncomingMessage, ServerResponse]>();
    const server = http.createServer((req, res) => requested.resolve([req, res]));
    await once(server.listen(0, "127.0.0.1"), "listening");
    const client = net.connect({
      port: (server.address() as AddressInfo).port,
      host: "127.0.0.1",
      allowHalfOpen: true,
    });
    client.on("error", () => {});
    client.pause();
    client.write(`GET / HTTP/1.1\r\nHost: localhost\r\nConnection: ${connection}\r\n\r\n`);

    const [req, res] = await requested.promise;
    const { socket } = req;
    const errors: string[] = [];
    req.on("error", (error: NodeJS.ErrnoException) => errors.push(`req ${error.code}`));
    res.on("error", (error: NodeJS.ErrnoException) => errors.push(`res ${error.code}`));
    const closed = Promise.all([req, res, socket].map(emitter => new Promise(resolve => emitter.on("close", resolve))));
    const ended = once(socket, "end");
    // More than the kernel takes.
    expect(res.write(Buffer.alloc(16 * 1024 * 1024, "a"))).toBe(false);
    client.end();
    await ended;
    client.resetAndDestroy();

    await closed;
    expect({ errors, aborted: req.aborted, finished: res.writableFinished }).toEqual({
      errors: ["req ECONNRESET"],
      aborted: true,
      finished: false,
    });
    await new Promise(resolve => server.close(resolve));
  },
);
