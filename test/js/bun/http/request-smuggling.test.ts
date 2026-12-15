import { describe, expect, test } from "bun:test";
import net from "net";
import { once } from "node:events";
import { createServer, get } from "node:http";

// CVE-2020-8287 style request smuggling tests
// These tests ensure Bun's HTTP server properly validates Transfer-Encoding headers
// to prevent HTTP request smuggling attacks

test("rejects multiple Transfer-Encoding headers with chunked", async () => {
  // Multiple Transfer-Encoding headers with chunked can cause different
  // interpretations between proxy and backend
  await using server = Bun.serve({
    port: 0,
    fetch(req) {
      // Should never reach here
      return new Response("OK");
    },
  });

  const client = net.connect(server.port!, "127.0.0.1");

  const maliciousRequest = [
    "POST / HTTP/1.1",
    "Host: localhost",
    "Transfer-Encoding: chunked",
    "Transfer-Encoding: identity",
    "",
    "1",
    "A",
    "0",
    "",
    "",
  ].join("\r\n");

  await new Promise<void>((resolve, reject) => {
    client.on("error", reject);
    client.on("data", data => {
      const response = data.toString();
      // Should get 400 Bad Request
      expect(response).toContain("HTTP/1.1 400");
      client.end();
      resolve();
    });
    client.write(maliciousRequest);
  });
});

test("rejects Transfer-Encoding with chunked not last", async () => {
  // If chunked is not the last encoding, it's invalid per RFC 9112
  await using server = Bun.serve({
    port: 0,
    fetch(req) {
      return new Response("OK");
    },
  });

  const client = net.connect(server.port!, "127.0.0.1");

  const maliciousRequest = [
    "POST / HTTP/1.1",
    "Host: localhost",
    "Transfer-Encoding: chunked, gzip",
    "",
    "1",
    "A",
    "0",
    "",
    "",
  ].join("\r\n");

  await new Promise<void>((resolve, reject) => {
    client.on("error", reject);
    client.on("data", data => {
      const response = data.toString();
      expect(response).toContain("HTTP/1.1 400");
      client.end();
      resolve();
    });
    client.write(maliciousRequest);
  });
});

test.each(["chunked,", "chunked, ", "chunked ,,"])(
  "rejects a malformed list in the Transfer-Encoding header (%j)",
  async te => {
    await using server = Bun.serve({
      port: 0,
      fetch(req) {
        return new Response("OK");
      },
    });

    const client = net.connect(server.port!, "127.0.0.1");

    const maliciousRequest = [
      "POST / HTTP/1.1",
      "Host: localhost",
      `Transfer-Encoding: ${te}`,
      "",
      "1",
      "A",
      "0",
      "",
      "",
    ].join("\r\n");

    const response = await new Promise<string>((resolve, reject) => {
      client.on("error", reject);
      client.on("data", data => resolve(data.toString()));
      client.write(maliciousRequest);
    });
    client.destroy();
    expect(response).toStartWith("HTTP/1.1 400");
  },
);

test("rejects duplicate chunked in Transfer-Encoding", async () => {
  await using server = Bun.serve({
    port: 0,
    fetch(req) {
      return new Response("OK");
    },
  });

  const client = net.connect(server.port!, "127.0.0.1");

  const maliciousRequest = [
    "POST / HTTP/1.1",
    "Host: localhost",
    "Transfer-Encoding: chunked",
    "Transfer-Encoding: chunked",
    "",
    "1",
    "A",
    "0",
    "",
    "",
  ].join("\r\n");

  await new Promise<void>((resolve, reject) => {
    client.on("error", reject);
    client.on("data", data => {
      const response = data.toString();
      expect(response).toContain("HTTP/1.1 400");
      client.end();
      resolve();
    });
    client.write(maliciousRequest);
  });
});

test("rejects Transfer-Encoding + Content-Length", async () => {
  // Having both headers is a smuggling red flag per RFC 9112
  await using server = Bun.serve({
    port: 0,
    fetch(req) {
      return new Response("OK");
    },
  });

  const client = net.connect(server.port!, "127.0.0.1");

  const maliciousRequest = [
    "POST / HTTP/1.1",
    "Host: localhost",
    "Transfer-Encoding: chunked",
    "Content-Length: 6",
    "",
    "1",
    "A",
    "0",
    "",
    "",
  ].join("\r\n");

  await new Promise<void>((resolve, reject) => {
    client.on("error", reject);
    client.on("data", data => {
      const response = data.toString();
      expect(response).toContain("HTTP/1.1 400");
      client.end();
      resolve();
    });
    client.write(maliciousRequest);
  });
});

test.each([
  ["default close", ""],
  ["Connection: keep-alive", "Connection: keep-alive\r\n"],
])("rejects Transfer-Encoding on an HTTP/1.0 request (%s)", async (_label, connectionHeader) => {
  // RFC 9112 6.1: a server that receives an HTTP/1.0 message containing a
  // Transfer-Encoding header field MUST treat the message as if the framing is
  // faulty and close the connection after processing the message. Bun.serve
  // rejects such a request outright (400) so a proxy/backend split on whether
  // HTTP/1.0 honours Transfer-Encoding cannot desync on the body boundary.
  let handlerCalled = false;
  await using server = Bun.serve({
    port: 0,
    fetch() {
      handlerCalled = true;
      return new Response("OK");
    },
  });

  const client = net.connect(server.port!, "127.0.0.1");

  const maliciousRequest =
    "POST / HTTP/1.0\r\n" +
    "Host: localhost\r\n" +
    connectionHeader +
    "Transfer-Encoding: chunked\r\n" +
    "\r\n" +
    "5\r\nhello\r\n0\r\n\r\n";

  const response = await new Promise<string>((resolve, reject) => {
    let buf = "";
    client.on("error", reject);
    client.on("data", data => (buf += data.toString("latin1")));
    client.on("close", () => resolve(buf));
    client.write(maliciousRequest);
  });

  expect(response).toStartWith("HTTP/1.1 400 Bad Request\r\n");
  expect(handlerCalled).toBe(false);
});

test("accepts Transfer-Encoding: chunked on an HTTP/1.1 request", async () => {
  // Control for the HTTP/1.0 rejection above: the same chunked body is valid on HTTP/1.1.
  let received = "";
  await using server = Bun.serve({
    port: 0,
    async fetch(req) {
      received = await req.text();
      return new Response("OK");
    },
  });

  const client = net.connect(server.port!, "127.0.0.1");
  const request =
    "POST / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n0\r\n\r\n";

  const response = await new Promise<string>((resolve, reject) => {
    let buf = "";
    client.on("error", reject);
    client.on("data", data => (buf += data.toString("latin1")));
    client.on("close", () => resolve(buf));
    client.write(request);
  });

  expect(response).toStartWith("HTTP/1.1 200 OK\r\n");
  expect(received).toBe("hello");
});

test("node:http dispatches Transfer-Encoding on an HTTP/1.0 request (llhttp parity)", async () => {
  // node:http follows llhttp here: the HTTP/1.0 + Transfer-Encoding: chunked request
  // is dispatched with the chunked body decoded, and the connection closes after (an
  // HTTP/1.0 request already marks the connection for close).
  const hits: { url: string; body: string; httpVersion: string }[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", d => (body += d));
    req.on("end", () => {
      hits.push({ url: req.url!, body, httpVersion: req.httpVersion });
      res.end("ok");
    });
  });
  await new Promise<void>(r => server.listen(0, r));
  try {
    const port = (server.address() as net.AddressInfo).port;

    const client = net.connect(port, "127.0.0.1");
    const request = "POST /a HTTP/1.0\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n0\r\n\r\n";

    const response = await new Promise<string>((resolve, reject) => {
      let buf = "";
      client.on("error", reject);
      client.on("data", d => (buf += d.toString("latin1")));
      client.on("close", () => resolve(buf));
      client.write(request);
    });

    expect(response).toStartWith("HTTP/1.1 200 OK\r\n");
    expect(hits).toEqual([{ url: "/a", body: "hello", httpVersion: "1.0" }]);
  } finally {
    server.close();
  }
});

test("rejects conflicting duplicate Content-Length headers", async () => {
  // RFC 9112 6.3: multiple Content-Length headers with differing values must be rejected
  // to prevent request smuggling.
  await using server = Bun.serve({
    port: 0,
    fetch(req) {
      return new Response("OK");
    },
  });

  const client = net.connect(server.port!, "127.0.0.1");

  const maliciousRequest = [
    "POST / HTTP/1.1",
    "Host: localhost",
    "Content-Length: 6",
    "Content-Length: 5",
    "",
    "ABCDEF",
  ].join("\r\n");

  await new Promise<void>((resolve, reject) => {
    client.on("error", reject);
    client.on("data", data => {
      const response = data.toString();
      expect(response).toContain("HTTP/1.1 400");
      client.end();
      resolve();
    });
    client.write(maliciousRequest);
  });
});

test("rejects empty-valued Content-Length followed by smuggled Content-Length", async () => {
  // An empty first Content-Length value must be rejected so it cannot be used to bypass
  // the duplicate-Content-Length check and smuggle a second request in the body.
  const seen: string[] = [];
  await using server = Bun.serve({
    port: 0,
    fetch(req) {
      seen.push(`${req.method} ${new URL(req.url).pathname}`);
      return new Response("OK");
    },
  });

  const client = net.connect(server.port!, "127.0.0.1");
  const smuggled = "GET /admin HTTP/1.1\r\nHost: x\r\n\r\n";
  const payload =
    "POST /api HTTP/1.1\r\n" +
    "Host: target\r\n" +
    "Content-Length:\r\n" +
    `Content-Length: ${smuggled.length}\r\n` +
    "\r\n" +
    smuggled;

  await new Promise<void>((resolve, reject) => {
    client.on("error", reject);
    client.on("data", data => {
      const response = data.toString();
      expect(response).toContain("HTTP/1.1 400");
      client.end();
      resolve();
    });
    client.write(payload);
  });

  expect(seen).not.toContain("GET /admin");
});

test("accepts valid Transfer-Encoding: chunked", async () => {
  let receivedBody = "";

  await using server = Bun.serve({
    port: 0,
    async fetch(req) {
      receivedBody = await req.text();
      return new Response("Success");
    },
  });

  const client = net.connect(server.port!, "127.0.0.1");

  const validRequest = [
    "POST / HTTP/1.1",
    "Host: localhost",
    "Transfer-Encoding: chunked",
    "",
    "5",
    "Hello",
    "0",
    "",
    "",
  ].join("\r\n");

  await new Promise<void>((resolve, reject) => {
    client.on("error", reject);
    client.on("data", data => {
      const response = data.toString();
      expect(response).toContain("HTTP/1.1 200");
      expect(receivedBody).toBe("Hello");
      client.end();
      resolve();
    });
    client.write(validRequest);
  });
});

test("rejects Transfer-Encoding: gzip, chunked", async () => {
  // chunked is last, but gzip isn't implemented: the body would reach the app
  // still gzip-encoded with no signal. RFC 9112 6.1 says a server SHOULD 501
  // an unimplemented transfer coding; Bun.serve rejects the request instead of
  // silently dropping the coding.
  let handlerReached = false;
  await using server = Bun.serve({
    port: 0,
    fetch(req) {
      handlerReached = true;
      return new Response("Success");
    },
  });

  const client = net.connect(server.port!, "127.0.0.1");

  const request = ["POST / HTTP/1.1", "Host: localhost", "Transfer-Encoding: gzip, chunked", "", "0", "", ""].join(
    "\r\n",
  );

  await new Promise<void>((resolve, reject) => {
    client.on("error", reject);
    client.on("data", data => {
      const response = data.toString();
      expect(response).toContain("HTTP/1.1 400");
      client.end();
      resolve();
    });
    client.write(request);
  });
  expect(handlerReached).toBe(false);
});

test("accepts Transfer-Encoding with whitespace around chunked", async () => {
  let receivedBody = "";
  // OWS around the single "chunked" token must be tolerated
  await using server = Bun.serve({
    port: 0,
    async fetch(req) {
      receivedBody = await req.text();
      return new Response("Success");
    },
  });

  const client = net.connect(server.port!, "127.0.0.1");

  const validRequest = [
    "POST / HTTP/1.1",
    "Host: localhost",
    "Transfer-Encoding: \tchunked ", // tab before, space after
    "",
    "5",
    "Hello",
    "0",
    "",
    "",
  ].join("\r\n");

  await new Promise<void>((resolve, reject) => {
    client.on("error", reject);
    client.on("data", data => {
      const response = data.toString();
      expect(response).toContain("HTTP/1.1 200");
      client.end();
      resolve();
    });
    client.write(validRequest);
  });

  expect(receivedBody).toBe("Hello");
});

test("rejects malformed Transfer-Encoding with chunked-false", async () => {
  let smuggled = false;
  // This was from the original PoC - invalid encoding value
  await using server = Bun.serve({
    port: 0,
    fetch(req) {
      smuggled = true;
      return new Response("OK");
    },
  });

  const client = net.connect(server.port!, "127.0.0.1");

  const maliciousRequest = [
    "POST / HTTP/1.1",
    "Host: localhost",
    "Transfer-Encoding: chunked",
    "Transfer-Encoding: chunked-false",
    "",
    "1",
    "A",
    "0",
    "",
    "",
  ].join("\r\n");

  await new Promise<void>((resolve, reject) => {
    client.on("error", reject);
    client.on("data", data => {
      const response = data.toString();
      expect(response).toContain("HTTP/1.1 400");
      client.end();
      resolve();
    });
    client.write(maliciousRequest);
  });

  expect(smuggled).toBe(false);
});

test("prevents request smuggling attack", async () => {
  // The actual smuggling attack from the PoC
  let requestCount = 0;
  let capturedUrls: string[] = [];
  let smuggled = false;

  await using server = Bun.serve({
    port: 0,
    fetch(req) {
      requestCount++;
      const url = new URL(req.url);
      capturedUrls.push(url.pathname);

      if (url.pathname === "/bad") {
        // Should never reach here in a secure implementation
        smuggled = true;
        throw new Error("Smuggled request reached handler!");
      }

      return new Response("OK");
    },
  });

  const client = net.connect(server.port!, "127.0.0.1");

  // Try to smuggle a GET /bad request
  const smuggleAttempt = [
    "POST / HTTP/1.1",
    "Host: 127.0.0.1",
    "Transfer-Encoding: chunked",
    "Transfer-Encoding: chunked-false",
    "",
    "1",
    "A",
    "0",
    "",
    "GET /bad HTTP/1.1",
    "Host: 127.0.0.1",
    "",
    "",
  ].join("\r\n");

  await new Promise<void>((resolve, reject) => {
    client.on("error", reject);
    client.on("data", data => {
      const response = data.toString();
      // Should get 400 and connection should close
      expect(response).toContain("HTTP/1.1 400");

      // Should only see one request attempt, not two
      expect(requestCount).toBeLessThanOrEqual(1);
      expect(capturedUrls).not.toContain("/bad");

      client.end();
      resolve();
    });
    client.write(smuggleAttempt);
  });

  expect(smuggled).toBe(false);
});

test("rejects split Transfer-Encoding headers gzip + chunked", async () => {
  // Two TE fields are the comma-separated list "gzip, chunked": gzip is not
  // implemented, so Bun.serve rejects rather than silently dropping it.
  let handlerReached = false;
  await using server = Bun.serve({
    port: 0,
    fetch(req) {
      handlerReached = true;
      return new Response("Success");
    },
  });

  const client = net.connect(server.port!, "127.0.0.1");

  const request = [
    "POST / HTTP/1.1",
    "Host: localhost",
    "Transfer-Encoding: gzip",
    "Transfer-Encoding: chunked",
    "",
    "0",
    "",
    "",
  ].join("\r\n");

  await new Promise<void>((resolve, reject) => {
    client.on("error", reject);
    client.on("data", data => {
      const response = data.toString();
      expect(response).toContain("HTTP/1.1 400");
      client.end();
      resolve();
    });
    client.write(request);
  });
  expect(handlerReached).toBe(false);
});

describe("Transfer-Encoding lists with codings other than a single chunked", () => {
  // RFC 9112 6.1: a server that receives a transfer coding it does not
  // understand SHOULD respond 501; Bun.serve implements only "chunked", so any
  // extra coding in the list is rejected rather than silently dropped (the body
  // would otherwise reach the app still encoded with no signal).
  async function rawPost(port: number, headerLines: string[], body: string) {
    const { promise, resolve } = Promise.withResolvers<{ status: string; raw: string }>();
    const client = net.connect(port, "127.0.0.1");
    let raw = "";
    const done = () => {
      client.destroy();
      resolve({ status: raw.match(/HTTP\/1\.[01] (\d{3})/)?.[1] ?? "none", raw });
    };
    client.on("connect", () =>
      client.write(
        Buffer.from(
          `POST / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n${headerLines.join("\r\n")}\r\n\r\n${body}`,
          "latin1",
        ),
      ),
    );
    client.on("data", d => (raw += d.toString("latin1")));
    client.on("close", done);
    client.on("error", done);
    return promise;
  }

  const plainChunked = "5\r\nhello\r\n0\r\n\r\n";

  test.each([
    ["x, chunked", ["Transfer-Encoding: x, chunked"]],
    ["chunked, chunked", ["Transfer-Encoding: chunked, chunked"]],
    ["gzip,\\tchunked", ["Transfer-Encoding: gzip,\tchunked"]],
    ["identity, chunked", ["Transfer-Encoding: identity, chunked"]],
  ])("Bun.serve rejects Transfer-Encoding: %s", async (_name, headerLines) => {
    let handlerReached = false;
    await using server = Bun.serve({
      port: 0,
      development: false,
      fetch() {
        handlerReached = true;
        return new Response("OK");
      },
    });
    const { status } = await rawPost(server.port!, headerLines, plainChunked);
    expect(status).toBe("400");
    expect(handlerReached).toBe(false);
  });

  test("Bun.serve rejects a real gzip,chunked body instead of delivering it raw", async () => {
    // Previously the gzip coding was silently dropped and the still-compressed
    // bytes reached the handler (first byte 0x1f).
    let seen: { length: number; first: number } | undefined;
    await using server = Bun.serve({
      port: 0,
      development: false,
      async fetch(req) {
        const b = new Uint8Array(await req.arrayBuffer());
        seen = { length: b.length, first: b[0] ?? -1 };
        return new Response("OK");
      },
    });
    const gz = Buffer.from(Bun.gzipSync("hello"));
    const body = gz.length.toString(16) + "\r\n" + gz.toString("latin1") + "\r\n0\r\n\r\n";
    const { status } = await rawPost(server.port!, ["Transfer-Encoding: gzip, chunked"], body);
    expect(status).toBe("400");
    expect(seen).toBeUndefined();
  });

  test("node:http accepts Transfer-Encoding: gzip, chunked (llhttp compat)", async () => {
    // llhttp tokenises the list and only requires chunked to be final; it does
    // not reject the unimplemented coding. node:http keeps that behaviour.
    let bodyFirstByte = -1;
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", c => chunks.push(c));
      req.on("end", () => {
        const b = Buffer.concat(chunks);
        bodyFirstByte = b[0] ?? -1;
        res.end("OK");
      });
    });
    await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
    try {
      const port = (server.address() as net.AddressInfo).port;
      const gz = Buffer.from(Bun.gzipSync("hello"));
      const body = gz.length.toString(16) + "\r\n" + gz.toString("latin1") + "\r\n0\r\n\r\n";
      const { status } = await rawPost(port, ["Transfer-Encoding: gzip, chunked"], body);
      expect(status).toBe("200");
      expect(bodyFirstByte).toBe(0x1f);
    } finally {
      await new Promise<void>(r => server.close(() => r()));
    }
  });

  test.each([
    ["chunked, chunked", ["Transfer-Encoding: chunked, chunked"]],
    ["chunked,chunked (no space)", ["Transfer-Encoding: chunked,chunked"]],
  ])("node:http rejects Transfer-Encoding: %s (llhttp compat)", async (_name, headerLines) => {
    // llhttp's te_chunked_last state rejects any token after "chunked" in a
    // single field value with HPE_INVALID_TRANSFER_ENCODING, before the
    // headers-complete callback fires.
    let handlerReached = false;
    const server = createServer((req, res) => {
      handlerReached = true;
      res.end("OK");
    });
    await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
    try {
      const port = (server.address() as net.AddressInfo).port;
      const { status } = await rawPost(port, headerLines, plainChunked);
      expect(status).toBe("400");
      expect(handlerReached).toBe(false);
    } finally {
      await new Promise<void>(r => server.close(() => r()));
    }
  });
});

// Tests for SPILL.TERM technique - invalid chunk terminators
// Reference: https://portswigger.net/research/chunked-coding-converter-abusing-http-to-smuggle-requests
describe("SPILL.TERM - invalid chunk terminators", () => {
  test("rejects chunk with invalid terminator bytes", async () => {
    // This tests the SPILL.TERM technique where an attacker uses invalid
    // chunk terminators (e.g., "XY" instead of "\r\n") to desync parsers.
    let bodyReadSucceeded = false;
    await using server = Bun.serve({
      port: 0,
      async fetch(req) {
        try {
          await req.text();
          bodyReadSucceeded = true;
        } catch {
          // Expected: body read should fail due to invalid chunk terminator
        }
        return new Response("OK");
      },
    });

    const client = net.connect(server.port!, "127.0.0.1");

    // Chunk size 5, but terminator is "XY" instead of "\r\n"
    const maliciousRequest =
      "POST / HTTP/1.1\r\n" +
      "Host: localhost\r\n" +
      "Transfer-Encoding: chunked\r\n" +
      "\r\n" +
      "5\r\n" +
      "AAAAAXY" + // 5 bytes "AAAAA" + invalid terminator "XY"
      "0\r\n" +
      "\r\n";

    await new Promise<void>((resolve, reject) => {
      let responseData = "";
      client.on("error", reject);
      client.on("data", data => {
        responseData += data.toString();
      });
      client.on("close", () => {
        expect(responseData).toContain("HTTP/1.1 400");
        expect(bodyReadSucceeded).toBe(false);
        resolve();
      });
      client.write(maliciousRequest);
    });
  });

  test("rejects chunk with CR but wrong second byte", async () => {
    let bodyReadSucceeded = false;
    await using server = Bun.serve({
      port: 0,
      async fetch(req) {
        try {
          await req.text();
          bodyReadSucceeded = true;
        } catch {
          // Expected: body read should fail due to invalid chunk terminator
        }
        return new Response("OK");
      },
    });

    const client = net.connect(server.port!, "127.0.0.1");

    // Chunk size 3, terminator is "\rX" instead of "\r\n"
    const maliciousRequest =
      "POST / HTTP/1.1\r\n" +
      "Host: localhost\r\n" +
      "Transfer-Encoding: chunked\r\n" +
      "\r\n" +
      "3\r\n" +
      "ABC\rX" + // 3 bytes "ABC" + invalid terminator "\rX"
      "0\r\n" +
      "\r\n";

    await new Promise<void>((resolve, reject) => {
      let responseData = "";
      client.on("error", reject);
      client.on("data", data => {
        responseData += data.toString();
      });
      client.on("close", () => {
        expect(responseData).toContain("HTTP/1.1 400");
        expect(bodyReadSucceeded).toBe(false);
        resolve();
      });
      client.write(maliciousRequest);
    });
  });

  test("rejects chunk with LF but wrong first byte", async () => {
    let bodyReadSucceeded = false;
    await using server = Bun.serve({
      port: 0,
      async fetch(req) {
        try {
          await req.text();
          bodyReadSucceeded = true;
        } catch {
          // Expected: body read should fail due to invalid chunk terminator
        }
        return new Response("OK");
      },
    });

    const client = net.connect(server.port!, "127.0.0.1");

    // Chunk size 3, terminator is "X\n" instead of "\r\n"
    const maliciousRequest =
      "POST / HTTP/1.1\r\n" +
      "Host: localhost\r\n" +
      "Transfer-Encoding: chunked\r\n" +
      "\r\n" +
      "3\r\n" +
      "ABCX\n" + // 3 bytes "ABC" + invalid terminator "X\n"
      "0\r\n" +
      "\r\n";

    await new Promise<void>((resolve, reject) => {
      let responseData = "";
      client.on("error", reject);
      client.on("data", data => {
        responseData += data.toString();
      });
      client.on("close", () => {
        expect(responseData).toContain("HTTP/1.1 400");
        expect(bodyReadSucceeded).toBe(false);
        resolve();
      });
      client.write(maliciousRequest);
    });
  });

  test("accepts valid chunk terminators", async () => {
    let receivedBody = "";

    await using server = Bun.serve({
      port: 0,
      async fetch(req) {
        receivedBody = await req.text();
        return new Response("Success");
      },
    });

    const client = net.connect(server.port!, "127.0.0.1");

    const validRequest =
      "POST / HTTP/1.1\r\n" +
      "Host: localhost\r\n" +
      "Transfer-Encoding: chunked\r\n" +
      "\r\n" +
      "5\r\n" +
      "Hello\r\n" +
      "6\r\n" +
      " World\r\n" +
      "0\r\n" +
      "\r\n";

    await new Promise<void>((resolve, reject) => {
      client.on("error", reject);
      client.on("data", data => {
        const response = data.toString();
        expect(response).toContain("HTTP/1.1 200");
        expect(receivedBody).toBe("Hello World");
        client.end();
        resolve();
      });
      client.write(validRequest);
    });
  });

  // TE.TE desync (https://github.com/oven-sh/bun/issues/29732): skipping two
  // unchecked bytes after "0\r\n" would drop "X:" and run the rest as a second
  // request. Those bytes are the first request's trailer section (RFC 9112
  // 7.1.2), which ends at an empty line.
  test("doesn't dispatch a request line inside a chunked body's trailer section", async () => {
    const urls: string[] = [];
    await using server = Bun.serve({
      port: 0,
      fetch(req) {
        urls.push(new URL(req.url).pathname);
        if (new URL(req.url).pathname === "/admin") {
          return new Response("ADMIN-ACCESS");
        }
        return new Response("OK");
      },
    });

    const client = net.connect(server.port!, "127.0.0.1");

    // The first request can't send "Connection: close", because Bun drops
    // everything after such a request and the test would pass for the wrong
    // reason. "/after" is the control: it shows that a request right after the
    // trailer section does run.
    const smuggleAttempt =
      "POST / HTTP/1.1\r\n" +
      "Host: localhost\r\n" +
      "Transfer-Encoding: chunked\r\n" +
      "\r\n" +
      "0\r\n" +
      "X:GET /admin HTTP/1.1\r\n" +
      "Host: localhost\r\n" +
      "\r\n" +
      "GET /after HTTP/1.1\r\n" +
      "Host: localhost\r\n" +
      "Connection: close\r\n" +
      "\r\n";

    const responseData = await new Promise<string>((resolve, reject) => {
      let data = "";
      client.on("error", reject);
      client.on("data", chunk => {
        data += chunk.toString();
      });
      client.on("close", () => resolve(data));
      client.write(smuggleAttempt);
    });

    expect({ urls, adminBody: responseData.includes("ADMIN-ACCESS") }).toEqual({
      urls: ["/", "/after"],
      adminBody: false,
    });
  });

  test("rejects a bare LF in the trailer section", async () => {
    await using server = Bun.serve({
      port: 0,
      fetch() {
        return new Response("OK");
      },
    });

    const client = net.connect(server.port!, "127.0.0.1");

    const maliciousRequest =
      "POST / HTTP/1.1\r\n" + "Host: localhost\r\n" + "Transfer-Encoding: chunked\r\n" + "\r\n" + "0\r\n" + "A\n";

    await new Promise<void>((resolve, reject) => {
      let responseData = "";
      client.on("error", reject);
      client.on("data", data => {
        responseData += data.toString();
      });
      client.on("close", () => {
        expect(responseData).toContain("HTTP/1.1 400");
        resolve();
      });
      client.write(maliciousRequest);
    });
  });

  test("rejects a CR without LF in the trailer section", async () => {
    await using server = Bun.serve({
      port: 0,
      fetch() {
        return new Response("OK");
      },
    });

    const client = net.connect(server.port!, "127.0.0.1");

    const maliciousRequest =
      "POST / HTTP/1.1\r\n" + "Host: localhost\r\n" + "Transfer-Encoding: chunked\r\n" + "\r\n" + "0\r\n" + "\rA";

    await new Promise<void>((resolve, reject) => {
      let responseData = "";
      client.on("error", reject);
      client.on("data", data => {
        responseData += data.toString();
      });
      client.on("close", () => {
        expect(responseData).toContain("HTTP/1.1 400");
        resolve();
      });
      client.write(maliciousRequest);
    });
  });

  test.each([
    ["a line without a colon", "justtext\r\n"],
    ["a request line", "GET /admin HTTP/1.1\r\nHost: localhost\r\n"],
    ["a space in a field name", "X T: 1\r\n"],
    ["a space before the colon", "X-T : 1\r\n"],
    ["an empty field name", ": v\r\n"],
    ["a control byte in a value", "X-T: a\x01b\r\n"],
    ["a NUL in a value", "X-T: a\0b\r\n"],
    ["a DEL in a value", "X-T: a\x7fb\r\n"],
    ["a folded line", "X-T: 1\r\n folded\r\n"],
    ["Transfer-Encoding", "Transfer-Encoding: chunked\r\n"],
    ["Content-Length", "Content-Length: 5\r\n"],
    ["a malformed line behind 200 fields", "X-T: 1\r\n".repeat(200) + "justtext\r\n"],
    ["Content-Length behind 200 fields", "X-T: 1\r\n".repeat(200) + "Content-Length: 5\r\n"],
  ])("rejects a trailer section with %s", async (_name, trailers) => {
    const urls: string[] = [];
    await using server = Bun.serve({
      port: 0,
      async fetch(req) {
        urls.push(new URL(req.url).pathname);
        await req.text();
        return new Response("OK");
      },
    });

    const client = net.connect(server.port!, "127.0.0.1");
    const responseData = await new Promise<string>((resolve, reject) => {
      let data = "";
      client.on("error", reject);
      client.on("data", chunk => {
        data += chunk.toString();
      });
      client.on("close", () => resolve(data));
      client.write(
        "POST / HTTP/1.1\r\nHost: localhost\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n" +
          trailers +
          "\r\nGET /after HTTP/1.1\r\nHost: localhost\r\n\r\n",
      );
    });

    expect({ statuses: responseData.match(/HTTP\/1\.1 \d+/g), urls }).toEqual({
      statuses: ["HTTP/1.1 400"],
      urls: ["/"],
    });
  });

  test("rejects zero-chunk terminator split across TCP segments with invalid byte", async () => {
    // The terminator validation must persist across TCP boundaries. Send the
    // first (valid) '\r', yield to the event loop so the server's recv() runs
    // on just that byte, then send a bad second byte in a separate segment.
    // `setNoDelay` disables Nagle so loopback doesn't coalesce the two writes;
    // `Bun.sleep` yields to the uSockets poll phase (unlike `queueMicrotask`
    // which drains synchronously in the same turn and leaves both writes in
    // one recv).
    await using server = Bun.serve({
      port: 0,
      fetch() {
        return new Response("OK");
      },
    });

    const client = net.connect(server.port!, "127.0.0.1");
    client.setNoDelay(true);

    // Attach the data/close/error listeners BEFORE any write so the response
    // can't arrive between the write and the listener attach (which would drop
    // it). `events.once` rejects if `error` fires before `connect`, so a
    // connect failure under load surfaces instead of leaving the await pending.
    let data = "";
    const responseReady = new Promise<string>((resolve, reject) => {
      client.on("error", reject);
      client.on("data", chunk => {
        data += chunk.toString();
      });
      client.on("close", () => resolve(data));
    });

    await once(client, "connect");
    client.write(
      "POST / HTTP/1.1\r\n" + "Host: localhost\r\n" + "Transfer-Encoding: chunked\r\n" + "\r\n" + "0\r\n" + "\r", // first half of terminator
    );
    await Bun.sleep(50);
    client.write("X"); // bad second byte in its own TCP segment

    expect(await responseReady).toContain("HTTP/1.1 400");
  });

  test("accepts zero-chunk with correct CRLF terminator split across segments", async () => {
    // Control for the fragmentation test above: a valid split must still work.
    //
    // The pipelined GET only completes if the parser accepted the `\n` in the
    // second segment.
    const seen: string[] = [];
    await using server = Bun.serve({
      port: 0,
      async fetch(req) {
        const path = new URL(req.url).pathname;
        seen.push(`${req.method} ${path}`);
        await req.text();
        return new Response("OK " + path);
      },
    });

    const client = net.connect(server.port!, "127.0.0.1");
    client.setNoDelay(true);

    // Listeners first — see comment in the previous test.
    let data = "";
    const bothResponses = Promise.withResolvers<string>();
    client.on("error", bothResponses.reject);
    client.on("data", chunk => {
      data += chunk.toString();
      // Two 200 responses means both requests reached the handler and
      // the connection survived the fragmented terminator intact.
      if ((data.match(/HTTP\/1\.1 200/g) ?? []).length >= 2) {
        client.end();
      }
    });
    client.on("close", () => bothResponses.resolve(data));

    await once(client, "connect");
    client.write(
      "POST / HTTP/1.1\r\n" + "Host: localhost\r\n" + "Transfer-Encoding: chunked\r\n" + "\r\n" + "0\r\n" + "\r", // first half of terminator
    );
    await Bun.sleep(50);
    client.write("\n"); // valid second half in its own TCP segment
    // Pipelined second request — only reaches the server if the parser
    // correctly consumed the split \r\n terminator and returned to a ready
    // state. The second request must come in its own segment too, otherwise
    // it could coalesce with the `\n` into one recv.
    await Bun.sleep(50);
    client.write("GET /done HTTP/1.1\r\nHost: localhost\r\n\r\n");

    const responseData = await bothResponses.promise;
    expect(responseData).toContain("HTTP/1.1 200");
    expect(responseData).not.toContain("HTTP/1.1 400");
    expect(seen).toEqual(["POST /", "GET /done"]);
  });
});

describe("chunked encoding size hardening", () => {
  test("rejects extremely large chunk size hex values", async () => {
    // Chunk sizes with many hex digits should be rejected by the overflow check.
    // 'FFFFFFFFFFFFFFFF' sets bits in the overflow-detection region (bits 56-59),
    // so the parser must return an error.
    let bodyReadSucceeded = false;

    await using server = Bun.serve({
      port: 0,
      async fetch(req) {
        try {
          await req.text();
          bodyReadSucceeded = true;
        } catch {
          // Expected to fail
        }
        return new Response("OK");
      },
    });

    const client = net.connect(server.port!, "127.0.0.1");

    // 16 hex digits all 'F' — sets overflow bits and must be rejected
    const maliciousRequest =
      "POST / HTTP/1.1\r\n" +
      "Host: localhost\r\n" +
      "Transfer-Encoding: chunked\r\n" +
      "\r\n" +
      "FFFFFFFFFFFFFFFF\r\n" +
      "data\r\n" +
      "0\r\n" +
      "\r\n";

    await new Promise<void>(resolve => {
      let responseData = "";
      client.on("error", () => resolve());
      client.on("data", data => {
        responseData += data.toString();
      });
      client.on("close", () => {
        expect(responseData).toContain("HTTP/1.1 400");
        expect(bodyReadSucceeded).toBe(false);
        resolve();
      });
      client.write(maliciousRequest);
    });
  });

  test("large chunk size exceeding 32 bits does not produce empty body", async () => {
    // '100000000' hex = 2^32 (4294967296). If the chunk size were truncated
    // to 32 bits, this would become 0, and the +2 for CRLF would make it
    // look like the end-of-chunks marker (size=2), producing an empty body.
    // With correct 64-bit handling, the parser treats this as a large
    // pending chunk — the body read should fail when we close the connection,
    // because the server is still expecting ~4GB of data.
    let receivedBody: string | null = null;
    let bodyError = false;

    const { promise: headersReceived, resolve: onHeadersReceived } = Promise.withResolvers<void>();
    const { promise: bodyHandled, resolve: bodyDone } = Promise.withResolvers<void>();

    await using server = Bun.serve({
      port: 0,
      async fetch(req) {
        // Signal that headers have been parsed and the fetch handler entered
        onHeadersReceived();
        try {
          receivedBody = await req.text();
        } catch {
          bodyError = true;
        }
        bodyDone();
        return new Response("OK");
      },
    });

    const client = net.connect(server.port!, "127.0.0.1");

    // Send the chunk header claiming 4GB of data, followed by a few bytes,
    // then close the connection.
    const maliciousRequest =
      "POST / HTTP/1.1\r\n" +
      "Host: localhost\r\n" +
      "Transfer-Encoding: chunked\r\n" +
      "\r\n" +
      "100000000\r\n" +
      "AAAA\r\n";

    client.write(maliciousRequest);

    // Wait until the server has parsed headers and entered the fetch handler,
    // then close the connection to trigger the body error (since we won't send 4GB).
    await headersReceived;
    client.end();

    await bodyHandled;

    // With correct 64-bit handling, the body read must fail because we
    // disconnected before sending 4GB of chunk data.
    // With truncation to 32-bit zero, the body would be "" with no error.
    expect(bodyError).toBe(true);
    expect(receivedBody).toBeNull();
  });

  test("accepts valid chunk sizes within normal range", async () => {
    // Normal-sized chunks should still work fine
    let receivedBody = "";

    await using server = Bun.serve({
      port: 0,
      async fetch(req) {
        receivedBody = await req.text();
        return new Response("Success");
      },
    });

    const client = net.connect(server.port!, "127.0.0.1");

    // Use hex chunk sizes that are perfectly valid
    const validRequest =
      "POST / HTTP/1.1\r\n" +
      "Host: localhost\r\n" +
      "Transfer-Encoding: chunked\r\n" +
      "\r\n" +
      "a\r\n" + // 10 bytes
      "0123456789\r\n" +
      "FF\r\n" + // 255 bytes
      Buffer.alloc(255, "A").toString() +
      "\r\n" +
      "0\r\n" +
      "\r\n";

    await new Promise<void>((resolve, reject) => {
      client.on("error", reject);
      client.on("data", data => {
        const response = data.toString();
        expect(response).toContain("HTTP/1.1 200");
        expect(receivedBody).toBe("0123456789" + Buffer.alloc(255, "A").toString());
        client.end();
        resolve();
      });
      client.write(validRequest);
    });
  });
});

// Tests for strict RFC 7230 HEXDIG validation in chunk size parsing.
// Chunk sizes must only contain characters from the set [0-9a-fA-F].
// Non-HEXDIG characters must be rejected to ensure consistent parsing
// across all HTTP implementations in a proxy chain.
describe("chunk size strict hex digit validation", () => {
  // Helper to send a raw HTTP request and get the response
  async function sendRawChunkedRequest(port: number, chunkSizeLine: string, chunkData: string): Promise<string> {
    const client = net.connect(port, "127.0.0.1");

    const request =
      "POST / HTTP/1.1\r\n" +
      "Host: localhost\r\n" +
      "Connection: close\r\n" +
      "Transfer-Encoding: chunked\r\n" +
      "\r\n" +
      chunkSizeLine +
      "\r\n" +
      chunkData +
      "\r\n" +
      "0\r\n" +
      "\r\n";

    return new Promise<string>((resolve, reject) => {
      let responseData = "";
      client.on("error", reject);
      client.on("data", data => {
        responseData += data.toString();
      });
      client.on("close", () => {
        resolve(responseData);
      });
      client.write(request);
    });
  }

  test("accepts valid hex digits 0-9 in chunk size", async () => {
    let receivedBody = "";
    await using server = Bun.serve({
      port: 0,
      async fetch(req) {
        receivedBody = await req.text();
        return new Response("OK");
      },
    });

    // "9" = 9 bytes
    const response = await sendRawChunkedRequest(server.port!, "9", "123456789");
    expect(response).toContain("HTTP/1.1 200");
    expect(receivedBody).toBe("123456789");
  });

  test("accepts valid hex digits a-f in chunk size", async () => {
    let receivedBody = "";
    await using server = Bun.serve({
      port: 0,
      async fetch(req) {
        receivedBody = await req.text();
        return new Response("OK");
      },
    });

    // "a" = 10 bytes
    const response = await sendRawChunkedRequest(server.port!, "a", "1234567890");
    expect(response).toContain("HTTP/1.1 200");
    expect(receivedBody).toBe("1234567890");
  });

  test("accepts valid hex digits A-F in chunk size", async () => {
    let receivedBody = "";
    await using server = Bun.serve({
      port: 0,
      async fetch(req) {
        receivedBody = await req.text();
        return new Response("OK");
      },
    });

    // "B" = 11 bytes
    const response = await sendRawChunkedRequest(server.port!, "B", "12345678901");
    expect(response).toContain("HTTP/1.1 200");
    expect(receivedBody).toBe("12345678901");
  });

  test("accepts multi-digit hex chunk size", async () => {
    let receivedBody = "";
    await using server = Bun.serve({
      port: 0,
      async fetch(req) {
        receivedBody = await req.text();
        return new Response("OK");
      },
    });

    // "1a" = 26 bytes
    const response = await sendRawChunkedRequest(server.port!, "1a", "abcdefghijklmnopqrstuvwxyz");
    expect(response).toContain("HTTP/1.1 200");
    expect(receivedBody).toBe("abcdefghijklmnopqrstuvwxyz");
  });

  // Characters in ASCII 71+ (G-Z, g-z) are not valid hex digits
  for (const ch of ["G", "g", "Z", "z", "x", "X"]) {
    test(`rejects '${ch}' in chunk size (not a hex digit)`, async () => {
      await using server = Bun.serve({
        port: 0,
        // Reads the body: the request says "Connection: close", and nothing is parsed behind a complete response to it.
        async fetch(req) {
          return new Response(await req.text());
        },
      });

      const response = await sendRawChunkedRequest(server.port!, `1${ch}`, "A".repeat(32));
      expect(response).toContain("HTTP/1.1 400");
    });
  }

  // Characters in ASCII 58-64 (:, <, =, >, ?, @) lie between '9' and 'A'
  // and must not be accepted as hex digits
  for (const ch of [":", "<", "=", ">", "?", "@"]) {
    test(`rejects '${ch}' (ASCII ${ch.charCodeAt(0)}) in chunk size`, async () => {
      await using server = Bun.serve({
        port: 0,
        // Reads the body: the request says "Connection: close", and nothing is parsed behind a complete response to it.
        async fetch(req) {
          return new Response(await req.text());
        },
      });

      const response = await sendRawChunkedRequest(server.port!, `1${ch}`, "A".repeat(32));
      expect(response).toContain("HTTP/1.1 400");
    });
  }

  // Other non-hex characters
  for (const ch of ["!", "#", "$", "%", "^", "&", "*", "(", ")", "_", "+", "~", "`", "|"]) {
    test(`rejects '${ch}' in chunk size`, async () => {
      await using server = Bun.serve({
        port: 0,
        // Reads the body: the request says "Connection: close", and nothing is parsed behind a complete response to it.
        async fetch(req) {
          return new Response(await req.text());
        },
      });

      const response = await sendRawChunkedRequest(server.port!, `1${ch}`, "A".repeat(32));
      expect(response).toContain("HTTP/1.1 400");
    });
  }
});

describe("pipelined request header isolation", () => {
  test("pipelined request with no headers does not inherit previous request's headers", async () => {
    // When pipelining requests, headers from a previous request must not
    // carry over to subsequent requests. A request with no headers must
    // be treated as having no Content-Length and no Transfer-Encoding.
    const requestBodies: string[] = [];
    const requestUrls: string[] = [];

    await using server = Bun.serve({
      port: 0,
      async fetch(req) {
        const url = new URL(req.url);
        requestUrls.push(url.pathname);
        const body = await req.text();
        requestBodies.push(body);
        return new Response("OK " + url.pathname);
      },
    });

    const client = net.connect(server.port!, "127.0.0.1");

    // First request: has Content-Length header with a body
    // Second request: has NO headers at all (just request line + \r\n\r\n)
    // The second request must NOT inherit Content-Length from the first.
    const body = "A".repeat(50);
    const pipelinedRequests =
      "POST /first HTTP/1.1\r\n" +
      "Host: localhost\r\n" +
      `Content-Length: ${body.length}\r\n` +
      "\r\n" +
      body +
      "GET /second HTTP/1.1\r\n" +
      "Host: localhost\r\n" +
      "\r\n";

    await new Promise<void>((resolve, reject) => {
      let responseData = "";
      let responseCount = 0;
      client.on("error", reject);
      client.on("data", data => {
        responseData += data.toString();
        // Count HTTP responses
        const matches = responseData.match(/HTTP\/1\.1/g);
        responseCount = matches ? matches.length : 0;
        if (responseCount >= 2) {
          client.end();
          resolve();
        }
      });
      client.write(pipelinedRequests);
    });

    // Both requests should have been handled
    expect(requestUrls).toContain("/first");
    expect(requestUrls).toContain("/second");
    // The second request (GET with no body) must have an empty body
    const secondIdx = requestUrls.indexOf("/second");
    expect(requestBodies[secondIdx]).toBe("");
  });

  test("pipelined headerless request does not consume next client's data as body", async () => {
    // Simulates the scenario where a headerless pipelined request could
    // incorrectly read stale Content-Length and consume subsequent data as body.
    const requestBodies: string[] = [];
    const requestUrls: string[] = [];

    await using server = Bun.serve({
      port: 0,
      async fetch(req) {
        const url = new URL(req.url);
        requestUrls.push(url.pathname);
        const body = await req.text();
        requestBodies.push(body);
        return new Response("OK " + url.pathname);
      },
    });

    const client = net.connect(server.port!, "127.0.0.1");

    const body = "X".repeat(30);
    // Request 1: POST with Content-Length
    // Request 2: GET with no headers at all (empty headers)
    // Request 3: GET with normal headers
    // If stale headers leak, request 2 would try to read request 3's bytes as body
    const pipelinedRequests =
      "POST /req1 HTTP/1.1\r\n" +
      "Host: localhost\r\n" +
      `Content-Length: ${body.length}\r\n` +
      "\r\n" +
      body +
      "GET /req2 HTTP/1.1\r\n" +
      "Host: localhost\r\n" +
      "\r\n" +
      "GET /req3 HTTP/1.1\r\n" +
      "Host: localhost\r\n" +
      "\r\n";

    await new Promise<void>((resolve, reject) => {
      let responseData = "";
      let responseCount = 0;
      client.on("error", reject);
      client.on("data", data => {
        responseData += data.toString();
        const matches = responseData.match(/HTTP\/1\.1/g);
        responseCount = matches ? matches.length : 0;
        if (responseCount >= 3) {
          client.end();
          resolve();
        }
      });
      client.write(pipelinedRequests);
    });

    // All three requests should have been processed independently
    expect(requestUrls).toContain("/req1");
    expect(requestUrls).toContain("/req2");
    expect(requestUrls).toContain("/req3");
    // req2 and req3 (both GETs) should have empty bodies
    const req2Idx = requestUrls.indexOf("/req2");
    const req3Idx = requestUrls.indexOf("/req3");
    expect(requestBodies[req2Idx]).toBe("");
    expect(requestBodies[req3Idx]).toBe("");
  });

  test("pipelined headerless request is rejected and does not inherit stale content-length", async () => {
    // A pipelined request with truly NO headers (not even Host) must be
    // properly rejected. It must NOT inherit a Content-Length or
    // Transfer-Encoding from the previous request on the same connection.
    let secondRequestReached = false;

    await using server = Bun.serve({
      port: 0,
      async fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === "/second") {
          secondRequestReached = true;
        }
        return new Response("OK " + url.pathname);
      },
    });

    const client = net.connect(server.port!, "127.0.0.1");

    const body = "B".repeat(50);
    // Request 1: POST with Content-Length: 50
    // Request 2: completely headerless (no Host, no nothing)
    // Without the fix, headers[1] would still contain stale headers from
    // request 1, and the parser would incorrectly read Content-Length: 50
    // from the stale data, consuming the next 50 bytes as body.
    const pipelinedRequests =
      "POST /first HTTP/1.1\r\n" +
      "Host: localhost\r\n" +
      `Content-Length: ${body.length}\r\n` +
      "\r\n" +
      body +
      "GET /second HTTP/1.1\r\n" +
      "\r\n";

    await new Promise<void>((resolve, reject) => {
      let responseData = "";
      client.on("error", reject);
      client.on("data", data => {
        responseData += data.toString();
        // We expect: 200 for request 1, then 400 for request 2 (missing Host)
        const responses = responseData.match(/HTTP\/1\.1 \d+/g);
        if (responses && responses.length >= 2) {
          client.end();
          resolve();
        }
      });
      // Also resolve on close in case the server closes the connection
      client.on("close", () => {
        resolve();
      });
      client.write(pipelinedRequests);
    });

    // The headerless second request must NOT have reached the handler
    // (it should be rejected for missing Host header, not processed
    // with stale headers from the first request)
    expect(secondRequestReached).toBe(false);
  });
});

// RFC 9112 requires rejecting a request whose Transfer-Encoding field names no
// valid transfer coding. Treating a present-but-empty Transfer-Encoding value as
// if the header were absent falls back to Content-Length framing, so the bytes
// after the declared body get parsed as a second pipelined request (CL.TE desync).
// Unlike node:http (which follows llhttp and only rejects the field when it comes
// after Content-Length), Bun.serve rejects it in either order.
test.each([
  ["before", ["Transfer-Encoding: ", "Content-Length: 4"]],
  ["after", ["Content-Length: 4", "Transfer-Encoding: "]],
])("rejects Transfer-Encoding header with empty value %s Content-Length", async (name, headers) => {
  const seen: string[] = [];
  await using server = Bun.serve({
    port: 0,
    async fetch(req) {
      seen.push(`${req.method} ${new URL(req.url).pathname}`);
      await req.text();
      return new Response("OK");
    },
  });

  const client = net.connect(server.port!, "127.0.0.1");

  // Transfer-Encoding is present but its value is empty. If it were treated as
  // absent, Content-Length would frame only the first 4 bytes ("ABCD") and the
  // remainder would be handled as a second request to /admin.
  const payload =
    "POST / HTTP/1.1\r\n" +
    "Host: localhost\r\n" +
    `${headers.join("\r\n")}\r\n` +
    "\r\n" +
    "ABCD" +
    "GET /admin HTTP/1.1\r\n" +
    "Host: localhost\r\n" +
    "\r\n";

  await new Promise<void>((resolve, reject) => {
    let responseData = "";
    client.on("error", reject);
    client.on("data", data => {
      responseData += data.toString();
    });
    client.on("close", () => {
      // The request must be rejected outright, not framed by Content-Length.
      expect(responseData).toContain("HTTP/1.1 400");
      expect(responseData).not.toContain("HTTP/1.1 200");
      resolve();
    });
    client.write(payload);
  });

  // The trailing bytes must never be interpreted as a second request.
  expect(seen).not.toContain("GET /admin");
});

describe("Host header field values in request.url", () => {
  // Windows refuses connections under accept-backlog/TIME_WAIT churn even while the
  // server is listening, so a refused connect (before anything was read) is retried.
  const maxRefusedConnects = 20;
  async function sendRawRequest(server: { port?: number }, payload: string): Promise<string> {
    for (let attempt = 0; ; attempt++) {
      const outcome = await new Promise<{ response: string } | { refused: true }>((resolve, reject) => {
        const client = net.connect(server.port!, "127.0.0.1");
        const chunks: Buffer[] = [];
        client.on("error", error => {
          if (
            chunks.length === 0 &&
            (error as NodeJS.ErrnoException).code === "ECONNREFUSED" &&
            attempt < maxRefusedConnects
          ) {
            resolve({ refused: true });
          } else {
            reject(error);
          }
        });
        client.on("data", (chunk: Buffer) => chunks.push(chunk));
        // `close` rather than `end`: `close` fires on every teardown path, so a
        // server that fails to FIN (or a connection reset) still resolves the
        // promise instead of hanging the test.
        client.on("close", () => resolve({ response: Buffer.concat(chunks).toString() }));
        // latin1 keeps bytes >= 0x80 as single bytes on the wire (a string write would UTF-8-encode them).
        client.write(Buffer.from(payload, "latin1"));
      });
      if ("response" in outcome) return outcome.response;
    }
  }

  test.each([
    ["example.com/other"],
    ["example com"],
    ["user@example.com"],
    ["example.com#frag"],
    ["example.com\\other:8080"],
    ["[::1]:3000?q"],
  ])("an HTTP/1.1 request whose Host header is %j is served, with the request-target as request.url", async host => {
    await using server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req) {
        return new Response(req.url);
      },
    });

    const response = await sendRawRequest(server, `GET /index HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
    expect(response).toStartWith("HTTP/1.1 200");
    // The handler ran, and none of the Host field's bytes were copied into the synthesized URL.
    expect(response.slice(response.indexOf("\r\n\r\n") + 4)).toBe("/index");
  });

  test.each([
    ["example.com", "http://example.com/index"],
    ["example.com:8080", "http://example.com:8080/index"],
    ["[::1]:3000", "http://[::1]:3000/index"],
  ])("request.url is synthesized from the valid Host header %j", async (host, url) => {
    await using server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req) {
        return new Response(req.url);
      },
    });

    const response = await sendRawRequest(server, `GET /index HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
    expect(response).toStartWith("HTTP/1.1 200");
    expect(response.slice(response.indexOf("\r\n\r\n") + 4)).toBe(url);
  });

  test.each([
    [" \t foo\tcom\t", "foo\tcom"],
    [" example com ", "example com"],
  ])("a node:http server serves a request whose raw Host header value is %j", async (raw, received) => {
    const server = createServer((req, res) => {
      res.end(String(req.headers.host));
    });
    try {
      // events.once rejects if `error` fires before `listening`, so a listen
      // failure under load surfaces instead of hanging the test.
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const response = await sendRawRequest(
        server.address() as { port: number },
        `GET / HTTP/1.1\r\nHost:${raw}\r\nConnection: close\r\n\r\n`,
      );
      expect(response).toContain("HTTP/1.1 200");
      const body = response.slice(response.indexOf("\r\n\r\n") + 4);
      expect(body).toBe(received);
    } finally {
      server.close();
    }
  });

  test("accepts an empty Host header field value on HTTP/1.1, serving a request URL with no host", async () => {
    await using server = Bun.serve({
      port: 0,
      fetch(req) {
        return new Response(req.url);
      },
    });

    const response = await sendRawRequest(server, "GET /index HTTP/1.1\r\nHost:\r\nConnection: close\r\n\r\n");
    expect(response).toContain("HTTP/1.1 200");
    expect(response.slice(response.indexOf("\r\n\r\n") + 4)).toBe("/index");
  });

  // RFC 9112 3.2. req.url would use the first line and the Host header would join them all.
  test.each([
    ["two Host lines", "GET /index HTTP/1.1\r\nHost: a.test\r\nHost: b.test\r\nConnection: close\r\n\r\n"],
    ["two identical Host lines", "GET /index HTTP/1.1\r\nHost: a.test\r\nHost: a.test\r\nConnection: close\r\n\r\n"],
    [
      "three Host lines in mixed case",
      "GET /index HTTP/1.1\r\nHost: a.test\r\nHOST: b.test\r\nhost: c.test\r\nConnection: close\r\n\r\n",
    ],
    ["two Host lines on HTTP/1.0", "GET /index HTTP/1.0\r\nHost: a.test\r\nHost: b.test\r\n\r\n"],
    [
      "two Host lines on a static route",
      "GET /static HTTP/1.1\r\nHost: a.test\r\nHost: b.test\r\nConnection: close\r\n\r\n",
    ],
    [
      "two Host lines on a WebSocket upgrade",
      "GET /index HTTP/1.1\r\nHost: a.test\r\nHost: b.test\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n",
    ],
  ])("rejects a request with %s", async (_name, payload) => {
    const urls: string[] = [];
    await using server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      routes: { "/static": new Response("static") },
      fetch(req, server) {
        urls.push(req.url);
        if (server.upgrade(req)) return;
        return new Response("OK");
      },
      websocket: {
        message() {},
      },
    });

    // The valid request ahead of it is still answered.
    const response = await sendRawRequest(server, "GET /first HTTP/1.1\r\nHost: a.test\r\n\r\n" + payload);
    expect({ statuses: response.match(/HTTP\/1\.1 \d+/g), urls }).toEqual({
      statuses: ["HTTP/1.1 200", "HTTP/1.1 400"],
      urls: ["http://a.test/first"],
    });
  });

  test("node:http keeps the first of two Host lines", async () => {
    const server = createServer((req, res) => {
      res.end(String(req.headers.host));
    });
    try {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const response = await sendRawRequest(
        server.address() as { port: number },
        "GET / HTTP/1.1\r\nHost: a.test\r\nHost: b.test\r\nConnection: close\r\n\r\n",
      );
      expect(response).toContain("HTTP/1.1 200");
      expect(response.slice(response.indexOf("\r\n\r\n") + 4)).toBe("a.test");
    } finally {
      server.close();
    }
  });

  // Only node:http relaxes the Host requirement, because Node emits 'upgrade'
  // and 'connect' before it checks for Host. Bun.serve has no such events, so a
  // request without Host would reach fetch() with a relative req.url.
  test.each([
    ["Upgrade: websocket", "GET /index HTTP/1.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n"],
    ["Upgrade: foo", "GET /index HTTP/1.1\r\nUpgrade: foo\r\n\r\n"],
    ["empty Upgrade", "GET /index HTTP/1.1\r\nUpgrade:\r\n\r\n"],
    ["CONNECT", "CONNECT example.com:443 HTTP/1.1\r\n\r\n"],
  ])("rejects an HTTP/1.1 request with no Host header even with %s", async (_name, payload) => {
    let fetchCalled = false;
    await using server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        fetchCalled = true;
        return new Response("OK");
      },
      websocket: {
        message() {},
      },
    });

    // Only read the status line. If the server wrongly serves the request it
    // keeps the connection open, so waiting for close would hang.
    const { promise, resolve, reject } = Promise.withResolvers<string>();
    const client = net.connect(server.port, "127.0.0.1", () => client.write(payload));
    client.on("error", reject);
    let received = "";
    client.on("data", chunk => {
      received += chunk.toString();
      if (received.includes("\r\n")) resolve(received);
    });
    try {
      const response = await promise;
      expect(response).toStartWith("HTTP/1.1 400");
      expect(fetchCalled).toBe(false);
    } finally {
      client.destroy();
    }
  });

  test("a node:http server still emits 'upgrade' for a request with no Host header", async () => {
    const server = createServer((req, res) => {
      res.writeHead(500);
      res.end();
    });
    const { promise, resolve, reject } = Promise.withResolvers<string | undefined>();
    server.on("upgrade", (req, socket) => {
      resolve(req.headers.host);
      socket.end("HTTP/1.1 101 Switching Protocols\r\nUpgrade: foo\r\nConnection: Upgrade\r\n\r\n");
    });
    server.on("clientError", reject);
    try {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const response = await sendRawRequest(
        server.address() as { port: number },
        "GET / HTTP/1.1\r\nUpgrade: foo\r\nConnection: Upgrade\r\n\r\n",
      );
      expect(response).toStartWith("HTTP/1.1 101");
      expect(await promise).toBeUndefined();
    } finally {
      server.close();
    }
  });

  test.each([
    [0x21, 0x40],
    [0x41, 0x60],
    [0x61, 0x7e],
    [0x7f, 0xff],
  ])(
    "HTTP/1.1 and HTTP/1.0 requests synthesize request.url from the same Host bytes (%i-%i)",
    async (firstByte, lastByte) => {
      await using server = Bun.serve({
        port: 0,
        fetch(req) {
          return new Response(req.url);
        },
      });

      // RFC 3986 `uri-host [ ":" port ]`: unreserved / sub-delims / "%" / ":" / "[" / "]".
      // Every byte in [0x7f, 0xff] is outside that set, so neither URL uses any of them.
      const isHostByte = (char: string) => /^[A-Za-z0-9._~%!$&'()*+,;=:\[\]-]$/.test(char);

      async function checkByte(byte: number) {
        const char = String.fromCharCode(byte);
        const host = `a${char}b`;
        // Request::is_valid_host_header decides whether the Host header becomes the
        // request URL's authority; the request itself is served either way.
        // The two probes run sequentially so each batch keeps at most one socket per byte open.
        const http11 = await sendRawRequest(server, `GET /p HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
        const http10 = await sendRawRequest(server, `GET /p HTTP/1.0\r\nHost: ${host}\r\n\r\n`);
        return {
          char,
          http11Accepted: http11.startsWith("HTTP/1.1 200"),
          http11Url: http11.slice(http11.indexOf("\r\n\r\n") + 4),
          http10Url: http10.slice(http10.indexOf("\r\n\r\n") + 4),
        };
      }

      const bytes = Array.from({ length: lastByte - firstByte + 1 }, (_, i) => firstByte + i);
      // Connect in small batches: opening every connection at once can overflow the
      // listen backlog (Windows answers with ECONNREFUSED instead of queueing).
      const results: Awaited<ReturnType<typeof checkByte>>[] = [];
      const batchSize = 8;
      for (let i = 0; i < bytes.length; i += batchSize) {
        results.push(...(await Promise.all(bytes.slice(i, i + batchSize).map(checkByte))));
      }
      expect(results).toEqual(
        bytes.map(byte => {
          const char = String.fromCharCode(byte);
          // `req.url` carries the lowercased host (URL host normalization).
          const url = isHostByte(char) ? `http://a${char.toLowerCase()}b/p` : "/p";
          return {
            char,
            http11Accepted: true,
            http11Url: url,
            http10Url: url,
          };
        }),
      );
    },
  );
});

// Bun has to refuse what llhttp refuses: RFC 9112 leaves these open, and a proxy may read them another way.
describe.each([
  "Bun.serve",
  "node:http",
  "node:http with insecureHTTPParser",
  "node:http on a socket that it is handed",
])("%s", kind => {
  /** The body that the handler read to its end, or else the status. */
  async function send(fields: string, body: string) {
    let received: string | undefined;
    let port: number;
    await using stack = new AsyncDisposableStack();
    if (kind === "Bun.serve") {
      const fetch = async (req: Request) => ((received = await req.text()), new Response());
      port = stack.use(Bun.serve({ port: 0, development: false, fetch, error: () => new Response() })).port!;
    } else {
      const server = createServer({ insecureHTTPParser: kind.includes("insecure") }, (req, res) => {
        let text = "";
        req.on("data", chunk => (text += chunk)).on("end", () => ((received = text), res.end()));
      });
      const listener = kind.includes("handed")
        ? net.createServer({ allowHalfOpen: true }, socket => server.emit("connection", socket))
        : server;
      await once(stack.use(listener).listen(0, "127.0.0.1"), "listening");
      port = (listener.address() as net.AddressInfo).port;
    }
    const client = net.connect(port, "127.0.0.1");
    let response = "";
    client.on("data", chunk => (response += chunk));
    client.end(`POST / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n${fields}\r\n\r\n${body}`, "latin1");
    await once(client, "close");
    return received ?? response.slice(9, 12);
  }
  const chunks = "3\r\nabc\r\n0\r\n\r\n";

  test("rejects duplicate Content-Length headers with identical values", async () => {
    expect(await send("Content-Length: 3\r\ncontent-length: 3", "abc")).toBe("400");
    expect(await send("Content-Length: 3", "abc")).toBe("abc");
  });

  test.each([
    ["Transfer-Encoding:", ""],
    ["Transfer-Encoding: \t", ""],
    ["Transfer-Encoding:\r\nContent-Length: 3", "abc"],
    ["Content-Length: 3\r\nTransfer-Encoding:", "abc"],
    ["Transfer-Encoding:\r\nTransfer-Encoding: chunked", chunks],
    ["Transfer-Encoding: chunked\r\nTransfer-Encoding:", chunks],
  ])("rejects the empty field of %j", async (fields, body) => {
    expect(await send(fields, body)).toBe("400");
  });

  // With insecureHTTPParser, an unknown coding means a body up to the end of the connection.
  test.each(["chunked,", "chunked\t", "chunked \t", "chunked\t "])("does not read chunks for %j", async value => {
    expect(await send("Transfer-Encoding: " + value, chunks)).toBe(kind.includes("insecure") ? chunks : "400");
  });

  test.each(["chunked\t, chunked", "chunked\t\r\nTransfer-Encoding: chunked"])("sees the repeat in %j", async value => {
    expect(await send("Transfer-Encoding: " + value, chunks)).toBe(kind.includes("insecure") ? "abc" : "400");
  });

  test.each([
    [";", "400"],
    [";a;", "400"],
    [";a=b;", "400"],
    [";a=b=c", "400"],
    [";a@", "400"],
    [";\x80", "400"],
    [';a="b', "400"],
    [';a="b"c', "400"],
    [';a="b";', "400"],
    [';a="\x7f"', "400"],
    [";a", "abc"],
    [";a=", "abc"],
    [";a=b;c", "abc"],
    [';a="b c\\"";d', "abc"],
  ])("the chunk extension %j", async (extension, expected) => {
    expect(await send("Transfer-Encoding: chunked", "3" + extension + chunks.slice(1))).toBe(expected);
  });
});

test("the client of node:http reads the chunks of a response with a tab after chunked", async () => {
  const response = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\t\r\n\r\n3\r\nabc\r\n0\r\n\r\n";
  await using server = net.createServer(socket => socket.once("data", () => socket.end(response)));
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port } = server.address() as net.AddressInfo;
  const [res] = await once(get({ host: "127.0.0.1", port, agent: false }), "response");
  expect(Buffer.concat(await res.toArray()).toString()).toBe("abc");
});
