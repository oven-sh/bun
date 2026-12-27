import { describe, expect, test } from "bun:test";
import { tls as certs } from "harness";
import { once } from "node:events";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import https from "node:https";
import net, { type AddressInfo } from "node:net";
import tls from "node:tls";

// The responses of node:http write to the connection themselves, so the socket has no write that could fail when a reset comes
// behind the client's end: the reset itself closes the connection.
describe.each(["http", "https"] as const)("%s", protocol => {
  const request = (connection: string) => `GET / HTTP/1.1\r\nHost: localhost\r\nConnection: ${connection}\r\n\r\n`;
  // More than the kernel takes, but on Windows.
  const body = Buffer.alloc(16 * 1024 * 1024, "a");

  /** Sends the requests, and resolves with the last one once the server has it. The client reads nothing. */
  async function exchange(requests: string[], listener: (res: ServerResponse, count: number) => void) {
    const last = Promise.withResolvers<[IncomingMessage, ServerResponse]>();
    let count = 0;
    const onRequest = (req: IncomingMessage, res: ServerResponse) => {
      listener(res, ++count);
      if (count === requests.length) last.resolve([req, res]);
    };
    const server =
      protocol === "http"
        ? http.createServer(onRequest)
        : https.createServer({ key: certs.key, cert: certs.cert }, onRequest);
    await once(server.listen(0, "127.0.0.1"), "listening");
    const options = { port: (server.address() as AddressInfo).port, host: "127.0.0.1", allowHalfOpen: true };
    const client =
      protocol === "http" ? net.connect(options) : tls.connect({ ...options, ca: certs.cert, servername: "localhost" });
    client.on("error", () => {});
    client.pause();
    client.write(requests.join(""));
    const [req, res] = await last.promise;
    return {
      req,
      res,
      async resetBehindEnd() {
        const closed = new Promise(resolve => req.socket.on("close", resolve));
        const ended = once(req.socket, "end");
        client.end();
        await ended;
        client.resetAndDestroy();
        await closed;
        await new Promise(resolve => server.close(resolve));
      },
    };
  }

  test.each([
    ["the one request of a connection", ["close"]],
    ["the first request of a connection", ["keep-alive"]],
    ["the second request of a connection", ["keep-alive", "keep-alive"]],
  ])("in the middle of a response to %s", async (_, connections) => {
    const { req, res, resetBehindEnd } = await exchange(connections.map(request), (res, count) => {
      if (count === connections.length) res.write(body);
      else res.end();
    });
    const errors: string[] = [];
    req.on("error", (error: NodeJS.ErrnoException) => errors.push(`req ${error.code}`));
    res.on("error", (error: NodeJS.ErrnoException) => errors.push(`res ${error.code}`));
    const closed = Promise.all([req, res].map(message => new Promise(resolve => message.on("close", resolve))));
    await resetBehindEnd();
    await closed;
    expect({ errors, aborted: req.aborted, finished: res.writableFinished }).toEqual({
      errors: ["req ECONNRESET"],
      aborted: true,
      finished: false,
    });
  });

  test("behind the end of a response that is still being sent", async () => {
    const { req, res, resetBehindEnd } = await exchange([request("keep-alive")], res => void res.end(body));
    await resetBehindEnd();
    expect({ ended: res.writableEnded, destroyed: req.socket.destroyed }).toEqual({ ended: true, destroyed: true });
  });
});
