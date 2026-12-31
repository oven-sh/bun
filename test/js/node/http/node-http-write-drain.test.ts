import { setSocketOptions, socketFaultInjection } from "bun:internal-for-testing";
import { describe, expect, it } from "bun:test";
import { bunEnv, bunExe, isMacOS, isWindows, tempDir, tls } from "harness";
import { once } from "node:events";
import type { RequestListener } from "node:http";
import http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import net from "node:net";
import path from "node:path";
import { Readable } from "node:stream";
import nodeTls from "node:tls";

const request = "GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n";

// A chunk of a chunked response is up to three writes: the size line, the data and the line end.
describe.each(["http", "https"])("%s: every write() that returns false is followed by a drain", protocol => {
  const secure = protocol === "https";
  const createServer = (listener: RequestListener) =>
    secure ? https.createServer(tls, listener) : http.createServer(listener);

  it.skipIf(!socketFaultInjection.available())("whichever send() of a chunk is short", async () => {
    // The send() that is short: one for the rest of the previous chunk, one of this chunk's, or none.
    for (let after = 0; after < 6; after++) {
      await using server = createServer((req, res) => {
        // A part of the first chunk stays buffered.
        socketFaultInjection.set({ syscall: "send", action: "short", bytes: 10 });
        res.write(Buffer.alloc(1000, "a"));
        setImmediate(() => {
          socketFaultInjection.set({ syscall: "send", action: "short", bytes: 10, after });
          // Too large for the cork buffer.
          if (res.write(Buffer.alloc(16 * 1024, "b"))) res.end("c");
          else res.once("drain", () => res.end("c"));
        });
      });
      await once(server.listen(0, "127.0.0.1"), "listening");
      const { port } = server.address() as AddressInfo;
      const client = secure
        ? nodeTls.connect({ port, host: "127.0.0.1", rejectUnauthorized: false })
        : net.connect(port, "127.0.0.1");
      try {
        await once(client, secure ? "secureConnect" : "connect");
        let received = "";
        client.on("data", chunk => (received += chunk));
        client.write(request);
        await once(client, "end");
        expect(received.slice(received.indexOf("\r\n\r\n") + 4)).toBe(
          `3e8\r\n${Buffer.alloc(1000, "a")}\r\n4000\r\n${Buffer.alloc(16 * 1024, "b")}\r\n1\r\nc\r\n0\r\n\r\n`,
        );
      } finally {
        socketFaultInjection.clear();
        client.destroy();
      }
    }
  });

  // The clients are processes of their own, so they read while the server writes.
  it("in a stream that is piped to the response", async () => {
    using dir = tempDir("node-http-write-drain", {
      "client.js": `
        const [target, secure, responses] = JSON.parse(process.argv[2]);
        async function get() {
          const socket = secure
            ? require("node:tls").connect({ ...target, rejectUnauthorized: false })
            : require("node:net").connect(target);
          socket.write(${JSON.stringify(request)});
          let end = "";
          for await (const chunk of socket) end = (end + chunk.toString("latin1")).slice(-5);
          return end === "0\\r\\n\\r\\n";
        }
        let complete = 0;
        for (let i = 0; i < responses; i++) complete += await get();
        console.log(complete);
      `,
    });
    const piece = Buffer.alloc(16 * 1024, "x");
    await using server = createServer((req, res) => {
      // What a unix socket has by default on macOS.
      if (!isMacOS) setSocketOptions(req.socket, 1, 8 * 1024);
      let pieces = 120;
      const body = new Readable({
        highWaterMark: 1024 * 1024,
        read() {
          setImmediate(() => {
            for (let i = 0; i <= pieces % 3 && pieces > 0; i++) {
              pieces--;
              body.push(piece.subarray(0, 1 + ((pieces * 7919) % piece.length)));
            }
            if (pieces === 0) body.push(null);
          });
        },
      });
      body.pipe(res);
    });
    // TCP waits for delayed acknowledgements when the send buffer is this small.
    const responses = isWindows ? 5 : 50;
    await once(
      server.listen(isWindows ? { host: "127.0.0.1", port: 0 } : { path: path.join(String(dir), "server.sock") }),
      "listening",
    );
    const address = server.address() as AddressInfo | string;
    const target = typeof address === "string" ? { path: address } : { host: "127.0.0.1", port: address.port };

    const clients = Array.from({ length: 4 }, async () => {
      await using client = Bun.spawn({
        cmd: [bunExe(), "client.js", JSON.stringify([target, secure, responses])],
        cwd: String(dir),
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([client.stdout.text(), client.stderr.text(), client.exited]);
      return { stdout, stderr, exitCode };
    });
    const complete = { stdout: `${responses}\n`, stderr: "", exitCode: 0 };
    expect(await Promise.all(clients)).toEqual([complete, complete, complete, complete]);
  });
});
