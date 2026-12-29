import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, isMacOS, isWindows, tempDir, tls } from "harness";
import { once } from "node:events";
import { connect, createServer, type AddressInfo, type Socket } from "node:net";
import { release } from "node:os";
import { join } from "node:path";
import { createSecureContext, TLSSocket } from "node:tls";

test("keepalive", async () => {
  using server = Bun.serve({
    port: 0,
    async fetch(req) {
      return new Response(JSON.stringify(req.headers.toJSON()));
    },
  });
  {
    const res = await fetch(`http://localhost:${server.port}`, {
      keepalive: false,
    });
    const headers: any = await res.json();
    expect(headers.connection).toBeUndefined();
  }

  {
    const res = await fetch(`http://localhost:${server.port}`, {
      keepalive: true,
    });
    const headers: any = await res.json();
    expect(headers.connection).toBe("keep-alive");
  }

  {
    const res = await fetch(`http://localhost:${server.port}`, {
      keepalive: false,
      headers: {
        "Connection": "HELLO!",
      },
    });
    const headers: any = await res.json();
    expect(headers.connection).toBe("HELLO!");
  }
});

test("fetch reuses a pooled TLS connection across requests with different Host headers", async () => {
  using server = Bun.serve({
    port: 0,
    tls,
    fetch(req) {
      // Identify which TCP connection served this request: a reused
      // keep-alive socket keeps the same client ephemeral port, while a
      // fresh connection must get a new one (the pooled socket still
      // occupies the old 4-tuple).
      return new Response(String(server.requestIP(req)?.port));
    },
  });

  const url = `https://localhost:${server.port}/`;
  const get = async (headers?: Record<string, string>) => {
    const res = await fetch(url, {
      headers,
      tls: { rejectUnauthorized: false },
    });
    return await res.text();
  };

  // The TLS handshake is keyed to the URL host (SNI and certificate
  // verification both use url.hostname). A request-level Host header is only
  // an HTTP field, so three requests with differing Host headers share one
  // pooled connection.
  const first = await get({ Host: "wrong.example" });
  const second = await get({ Host: "another.example" });
  const third = await get();
  expect({ second, third }).toEqual({ second: first, third: first });
});

// Whether a completed response leaves its connection in the keep-alive pool is
// decided from the status line and the Connection header:
//   - RFC 9112 §9.6: `close` ends persistence whatever the status code (bun used
//     to honour it on 2xx only, so a 4xx/5xx with `Connection: close` was
//     pooled and the next fetch raced the server's FIN into ECONNRESET), and it
//     wins over a keep-alive token on the same or another Connection line.
//   - RFC 9112 §9.3: an HTTP/1.0 response is persistent only if it says
//     `Connection: keep-alive`; a bare Keep-Alive header is not that. bun never
//     looked at the version, so every HTTP/1.0 response with a Content-Length
//     was pooled and, since nearly every HTTP/1.0 server closes after
//     responding, the next fetch (or a followed redirect's hop) was written
//     onto a dying socket. Node and curl dial again here.
// The server below keeps every socket open and answers each request on the
// connection it arrived on, so `connections` is exactly how many times bun
// dialed for four sequential fetches: pooled => 1, not pooled => 4. Subprocess
// so the pool can't leak between rows.
test.concurrent.each([
  ["HTTP/1.1 200 X", ["Connection: close"], 4],
  ["HTTP/1.1 400 X", ["Connection: close"], 4],
  ["HTTP/1.1 413 X", ["Connection: close"], 4],
  ["HTTP/1.1 500 X", ["Connection: close"], 4],
  ["HTTP/1.1 200 X", ["Connection: close, keep-alive"], 4],
  ["HTTP/1.1 200 X", ["Connection: Keep-Alive ,\tClose"], 4],
  ["HTTP/1.1 200 X", ["Connection: upgrade, close"], 4],
  ["HTTP/1.1 200 X", ["Connection: close", "Connection: keep-alive"], 4],
  ["HTTP/1.1 200 X", [], 1],
  ["HTTP/1.1 404 X", [], 1],
  ["HTTP/1.0 200 X", [], 4],
  ["HTTP/1.0 404 X", [], 4],
  ["HTTP/1.0 200 X", ["Keep-Alive: timeout=5"], 4],
  ["HTTP/1.0 200 X", ["Connection: keep-alive"], 1],
  ["HTTP/1.0 404 X", ["Connection: Keep-Alive"], 1],
  ["HTTP/1.0 200 X", ["Connection: keep-alive, close"], 4],
  ["HTTP/1.0 200 X", ["Connection: keep-alive", "Connection: close"], 4],
  ["HTTP/1.0 200 X", ["Connection: close", "Connection: keep-alive"], 4],
] as [statusLine: string, headers: string[], connections: number][])(
  "%s %j: four fetches use %d connection(s)",
  async (statusLine, headers, connections) => {
    const status = Number(statusLine.split(" ")[1]);
    const head = [statusLine, ...headers, "Content-Length: 2"].join("\r\n") + "\r\n\r\nok";
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        import net from "node:net";
        let connections = 0;
        const server = net.createServer(sock => {
          connections++;
          sock.on("error", () => {});
          let buf = "";
          sock.on("data", d => {
            buf += d.toString("latin1");
            while (buf.includes("\\r\\n\\r\\n")) {
              buf = buf.slice(buf.indexOf("\\r\\n\\r\\n") + 4);
              sock.write(${JSON.stringify(head)});
            }
          });
        });
        server.listen(0, "127.0.0.1");
        await new Promise(r => server.on("listening", r));
        const url = "http://127.0.0.1:" + server.address().port + "/";
        const statuses = [];
        for (let i = 0; i < 4; i++) {
          const res = await fetch(url, { keepalive: true });
          statuses.push(res.status);
          await res.text();
        }
        console.log(JSON.stringify({ statuses, connections }));
        process.exit(0);
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const result = stdout.startsWith("{") ? JSON.parse(stdout.trim()) : { stdout, stderr };
    expect({ result, exitCode }).toEqual({
      result: { statuses: [status, status, status, status], connections },
      exitCode: 0,
    });
  },
);

// Through a CONNECT proxy two status lines arrive on one connection. The
// proxy's reply to CONNECT only describes the hop to the proxy (tinyproxy,
// Apache mod_proxy_connect and older Squid all answer it with `HTTP/1.0 200`),
// so its version must not decide anything; the origin's response travelling
// inside the tunnel decides whether the tunnel is pooled, and its HTTP/1.0
// status line counts like a direct one. `tunnels` is how many times bun dialed
// the proxy for three sequential fetches: a pooled tunnel serves all three.
// Subprocess so the pool is private and so the machine's own NO_PROXY /
// HTTP_PROXY can't make fetch bypass the explicit proxy.
test.concurrent.each([
  ["HTTP/1.0 200 Connection established", "HTTP/1.1 200 OK", 1],
  ["HTTP/1.0 200 Connection established", "HTTP/1.0 200 OK\r\nConnection: keep-alive", 1],
  ["HTTP/1.1 200 Connection established", "HTTP/1.0 200 OK", 3],
] as [connectReply: string, originHead: string, tunnels: number][])(
  "CONNECT answered %j, origin answering %j: three fetches open %d tunnel(s)",
  async (connectReply, originHead, tunnels) => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        import net from "node:net";
        import { createServer as createTlsServer } from "node:tls";
        // Answers every request on the connection it arrived on and never
        // closes, so a tunnel bun pooled keeps working and shows up as reuse.
        const origin = createTlsServer(${JSON.stringify(tls)}, sock => {
          sock.on("error", () => {});
          let buf = "";
          sock.on("data", d => {
            buf += d.toString("latin1");
            while (buf.includes("\\r\\n\\r\\n")) {
              buf = buf.slice(buf.indexOf("\\r\\n\\r\\n") + 4);
              sock.write(${JSON.stringify(originHead + "\r\nContent-Length: 2\r\n\r\nok")});
            }
          });
        });
        origin.listen(0, "127.0.0.1");
        await new Promise(r => origin.on("listening", r));

        let tunnels = 0;
        const proxy = net.createServer(client => {
          tunnels++;
          client.on("error", () => {});
          let head = "";
          const onHead = chunk => {
            head += chunk.toString("latin1");
            if (!head.includes("\\r\\n\\r\\n")) return;
            client.off("data", onHead);
            // bun sends nothing more until it has the reply, so piping right
            // after writing it can't miss any tunnel bytes.
            const upstream = net.connect(origin.address().port, "127.0.0.1", () => {
              client.write(${JSON.stringify(connectReply + "\r\n\r\n")});
              client.pipe(upstream);
              upstream.pipe(client);
            });
            upstream.on("error", () => client.destroy());
          };
          client.on("data", onHead);
        });
        proxy.listen(0, "127.0.0.1");
        await new Promise(r => proxy.on("listening", r));

        const responses = [];
        for (let i = 0; i < 3; i++) {
          const res = await fetch("https://localhost:" + origin.address().port + "/", {
            proxy: "http://127.0.0.1:" + proxy.address().port,
            tls: { rejectUnauthorized: false },
          });
          responses.push(res.status + ":" + (await res.text()));
        }
        console.log(JSON.stringify({ responses, tunnels }));
        process.exit(0);
        `,
      ],
      env: {
        ...bunEnv,
        NO_PROXY: undefined,
        no_proxy: undefined,
        HTTP_PROXY: undefined,
        http_proxy: undefined,
        HTTPS_PROXY: undefined,
        https_proxy: undefined,
      },
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const result = stdout.startsWith("{") ? JSON.parse(stdout.trim()) : { stdout, stderr };
    expect({ result, exitCode }).toEqual({
      result: { responses: ["200:ok", "200:ok", "200:ok"], tunnels },
      exitCode: 0,
    });
  },
  // Subprocess start plus up to three TLS handshakes takes ~2s on a debug
  // ASAN build here; leave room for slower CI runners.
  20_000,
);

// A small file is read into memory and a large one is sent from its descriptor. Both can be sent from the start again.
test.concurrent.each([
  ["small", 1000],
  ["large", 300_000],
])("PUT of a %s Bun.file() is sent again when the reused connection drops", async (_, size) => {
  using dir = tempDir("fetch-keepalive-file", {});
  const content = Buffer.alloc(size, "0123456789");
  await Bun.write(join(String(dir), "body"), content);

  const received: Buffer[] = [];
  let connections = 0;
  const server = createServer(socket => {
    const first = ++connections === 1;
    let buffered = Buffer.alloc(0);
    socket.on("error", () => {});
    socket.on("data", (data: Buffer) => {
      buffered = Buffer.concat([buffered, data]);
      const headEnd = buffered.indexOf("\r\n\r\n");
      if (headEnd < 0) return;
      const isUpload = buffered.toString("latin1", 0, 4) === "PUT ";
      // The first connection answers the GET and goes away once the upload has started.
      if (first && isUpload) return void socket.destroy();
      if (isUpload && buffered.length < headEnd + 4 + size) return;
      if (isUpload) received.push(buffered.subarray(headEnd + 4));
      buffered = Buffer.alloc(0);
      socket.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok");
    });
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    expect(await (await fetch(url)).text()).toBe("ok");
    const res = await fetch(url, { method: "PUT", body: Bun.file(join(String(dir), "body")) });
    expect(await res.text()).toBe("ok");
    expect({ connections, uploads: received.length, whole: received[0]?.equals(content) }).toEqual({
      connections: 2,
      uploads: 1,
      whole: true,
    });
  } finally {
    server.close();
  }
});

// The client is a subprocess so that it runs in parallel with the server. Debug builds are too slow to need many rounds.
test("PUT of a Bun.file() is delivered once per request while reused connections keep dropping", async () => {
  const size = 70_000;
  const rounds = isDebug || isASAN ? 25 : 250;
  using dir = tempDir("fetch-keepalive-file-drops", {
    "client.js": `
      const [url, path, rounds] = process.argv.slice(2);
      let ok = 0;
      for (let i = 0; i < +rounds; i++) {
        await fetch(url, { method: "POST", body: "warm" }).then(res => res.text(), () => {});
        const res = await fetch(url, { method: "PUT", body: Bun.file(path) });
        if ((await res.text()) === "ok") ok++;
      }
      console.log(ok);
    `,
  });
  await Bun.write(join(String(dir), "body"), Buffer.alloc(size, "0123456789"));

  let uploads = 0;
  const server = createServer(socket => {
    let buffered = Buffer.alloc(0);
    socket.on("error", () => {});
    socket.on("data", (data: Buffer) => {
      buffered = Buffer.concat([buffered, data]);
      const headEnd = buffered.indexOf("\r\n\r\n");
      if (headEnd < 0) return;
      const isUpload = buffered.toString("latin1", 0, 4) === "PUT ";
      if (buffered.length < headEnd + 4 + (isUpload ? size : 4)) return;
      buffered = Buffer.alloc(0);
      if (isUpload) uploads++;
      socket.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok", () => {
        if (!isUpload) socket.resetAndDestroy();
      });
    });
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "client.js", url, join(String(dir), "body"), String(rounds)],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect({ stdout: stdout.trim(), uploads }).toEqual({ stdout: String(rounds), uploads: rounds });
    expect(exitCode).toBe(0);
  } finally {
    server.close();
  }
});

// A reused keep-alive connection reset during a streaming PUT must reject with
// ECONNRESET, not retry: the stream body is already consumed, and the retry
// panicked in send_initial_request_payload. Subprocess: the panic aborts the process.
test("PUT with a ReadableStream body is not retried on keep-alive disconnect", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      const CRLF = String.fromCharCode(13, 10);
      let warmRequests = 0;
      let streamRequests = 0;

      const server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: {
          open(socket) { socket.data = { buffer: "" }; },
          data(socket, data) {
            socket.data.buffer += data.toString("latin1");
            if (!socket.data.buffer.includes(CRLF)) return;
            if (socket.data.buffer.startsWith("PUT /warm")) {
              // Wait for the full 4-byte body before replying keep-alive.
              const i = socket.data.buffer.indexOf(CRLF + CRLF);
              if (i < 0 || socket.data.buffer.length < i + 4 + 4) return;
              warmRequests++;
              socket.data.buffer = "";
              socket.write("HTTP/1.1 200 OK" + CRLF + "Content-Length: 2" + CRLF + "Connection: keep-alive" + CRLF + CRLF + "ok");
              return;
            }
            if (socket.data.buffer.startsWith("PUT /stream")) {
              // Wait for the full headers plus at least one body byte so the
              // stream body has actually started being consumed before the reset.
              const i = socket.data.buffer.indexOf(CRLF + CRLF);
              if (i < 0 || socket.data.buffer.length <= i + 4) return;
              streamRequests++;
              socket.data.buffer = "";
              // Reset the connection mid-upload.
              socket.terminate();
            }
          },
          close() {},
          error() {},
          drain() {},
        },
      });

      const base = "http://127.0.0.1:" + server.port;
      const chunk = new Uint8Array(1024);
      const streamBody = () => {
        let pending = 32;
        return new ReadableStream({
          pull(c) {
            if (pending-- <= 0) return c.close();
            c.enqueue(chunk);
          },
        });
      };

      const errors = [];
      for (let i = 0; i < 4; i++) {
        // Park a keep-alive connection so the stream PUT reuses it.
        await (await fetch(base + "/warm", { method: "PUT", body: "warm" })).text();
        try {
          await fetch(base + "/stream", { method: "PUT", body: streamBody(), duplex: "half" });
          errors.push(null);
        } catch (e) {
          errors.push(e && (e.code || e.name));
        }
      }

      server.stop();
      console.log(JSON.stringify({ warmRequests, streamRequests, errors }));
      process.exit(0);
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  // If the subprocess crashed there is no JSON; surface the raw output instead.
  const result = stdout.startsWith("{") ? JSON.parse(stdout.trim()) : { stdout, stderr };
  expect({ result, exitCode }).toEqual({
    // Without the fix every attempt is retried on a fresh connection, so the
    // server sees each PUT /stream twice (streamRequests === 8).
    result: {
      warmRequests: 4,
      streamRequests: 4,
      errors: ["ECONNRESET", "ECONNRESET", "ECONNRESET", "ECONNRESET"],
    },
    exitCode: 0,
  });
});

// A server may send its final response (401, 413, ...) while a chunked
// ReadableStream request body is still uploading. That connection is then
// mid-message: the terminating 0\r\n\r\n was never written, so the server is
// still parsing it as the request body. It must be closed, never pooled --
// a pooled reuse writes the NEXT fetch's request line and credential headers
// (Authorization, Cookie) into the PREVIOUS request's body. Subprocess so the
// poisoned pool can't leak into other tests.
test("an early response to a streaming POST closes the socket instead of pooling it mid-chunked-body", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      import net from "node:net";
      const connections = [];
      const server = net.createServer(sock => {
        const rec = { bytes: [], responded: false };
        connections.push(rec);
        sock.on("error", () => {});
        sock.on("data", d => {
          rec.bytes.push(d);
          if (!rec.responded) {
            rec.responded = true;
            // Final response long before the chunked upload is done.
            sock.write("HTTP/1.1 401 Unauthorized\\r\\nContent-Length: 0\\r\\n\\r\\n");
          } else {
            // A second burst on an already-answered connection means the next
            // request was written into the previous request's body. Reply with
            // a marker status so the poisoned follow-up fetch observes it
            // instead of hanging.
            sock.write("HTTP/1.1 299 Poisoned\\r\\nContent-Length: 0\\r\\n\\r\\n");
          }
        });
      });
      server.listen(0, "127.0.0.1");
      await new Promise(r => server.on("listening", r));
      const url = "http://127.0.0.1:" + server.address().port + "/";

      // One chunk, then stall: the chunked message never gets its terminator.
      let stall;
      const res1 = await fetch(url, {
        method: "POST",
        duplex: "half",
        body: new ReadableStream({
          pull(c) {
            if (!stall) {
              c.enqueue(new TextEncoder().encode("AAAA"));
              stall = new Promise(() => {});
            }
            return stall;
          },
        }),
      });
      const res2 = await fetch(url, { headers: { Authorization: "Bearer SECRET" } });
      const conn0 = Buffer.concat(connections[0].bytes).toString("latin1");
      console.log(JSON.stringify({
        status1: res1.status,
        status2: res2.status,
        connections: connections.length,
        authLeakedIntoFirstBody: conn0.includes("Authorization: Bearer SECRET"),
      }));
      process.exit(0);
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const result = stdout.startsWith("{") ? JSON.parse(stdout.trim()) : { stdout, stderr };
  expect({ result, exitCode }).toEqual({
    // Without the fix the 401'd connection is pooled: the second fetch is
    // written onto it (connections === 1), its request line and Authorization
    // header land inside request 1's chunked body on the wire, and it
    // resolves with the server's second-burst reply (299) instead of 401.
    result: { status1: 401, status2: 401, connections: 2, authLeakedIntoFirstBody: false },
    exitCode: 0,
  });
});

// Negative contract for the gate above: a streamed POST whose chunked body
// completed (terminator written) before the response arrived must still hand
// its connection back to the keep-alive pool.
test("a completed streaming POST keeps its connection in the keep-alive pool", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      import net from "node:net";
      let connections = 0;
      const server = net.createServer(sock => {
        connections++;
        sock.on("error", () => {});
        let buf = "";
        sock.on("data", d => {
          buf += d.toString("latin1");
          // One response per fully-received chunked message (terminator seen).
          while (buf.includes("0\\r\\n\\r\\n")) {
            buf = buf.slice(buf.indexOf("0\\r\\n\\r\\n") + 5);
            sock.write("HTTP/1.1 200 OK\\r\\nContent-Length: 2\\r\\n\\r\\nok");
          }
        });
      });
      server.listen(0, "127.0.0.1");
      await new Promise(r => server.on("listening", r));
      const url = "http://127.0.0.1:" + server.address().port + "/";

      const results = [];
      for (let i = 0; i < 8; i++) {
        const body = new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode("hello"));
            c.close();
          },
        });
        const res = await fetch(url, { method: "POST", duplex: "half", body });
        results.push(res.status, await res.text());
      }
      console.log(JSON.stringify({ results, connections }));
      process.exit(0);
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const result = stdout.startsWith("{") ? JSON.parse(stdout.trim()) : { stdout, stderr };
  expect({ result, exitCode }).toEqual({
    result: { results: Array(8).fill([200, "ok"]).flat(), connections: 1 },
    exitCode: 0,
  });
});

// Raw HTTP/1.1 server for the redirect tests below, bound to 127.0.0.1 (the
// address fetch() dials). Every request is answered on the connection it came
// in on, so `connections` is exactly how many times bun dialed.
//   /302, /303, /307  bodyless redirect to /legit on a reusable connection
//   /302-close        the same 302 with Connection: close
//   /302-body         a 302 that carries a body
//   /302-http10       the same 302 from an HTTP/1.0 server (socket left open)
//   /302-http10-ka    ... that says Connection: keep-alive
//   /307-end          the same 307, then the server closes without Connection: close
//   anything else     200 whose body is "<method>:<request body length>"
const redirectServer = `
  import net from "node:net";
  let connections = 0;
  const server = net.createServer(sock => {
    connections++;
    sock.on("error", () => {});
    let buf = "";
    sock.on("data", d => {
      buf += d.toString("latin1");
      while (true) {
        const end = buf.indexOf("\\r\\n\\r\\n");
        if (end === -1) return;
        const head = buf.slice(0, end);
        const len = Number(/^content-length:\\s*(\\d+)/im.exec(head)?.[1] ?? 0);
        if (buf.length < end + 4 + len) return;
        buf = buf.slice(end + 4 + len);
        const [method, path] = head.split(" ");
        const redirect = {
          "/302": "302 Found",
          "/302-close": "302 Found",
          "/302-body": "302 Found",
          "/302-http10": "302 Found",
          "/302-http10-ka": "302 Found",
          "/303": "303 See Other",
          "/307": "307 Temporary Redirect",
          "/307-end": "307 Temporary Redirect",
        }[path];
        if (!redirect) {
          const body = method + ":" + len;
          sock.write("HTTP/1.1 200 OK\\r\\nContent-Length: " + body.length + "\\r\\n\\r\\n" + body);
        } else if (path === "/302-close") {
          sock.end("HTTP/1.1 " + redirect + "\\r\\nLocation: /legit\\r\\nContent-Length: 0\\r\\nConnection: close\\r\\n\\r\\n");
        } else if (path === "/307-end") {
          sock.end("HTTP/1.1 " + redirect + "\\r\\nLocation: /legit\\r\\nContent-Length: 0\\r\\n\\r\\n");
        } else if (path === "/302-body") {
          sock.write("HTTP/1.1 " + redirect + "\\r\\nLocation: /legit\\r\\nContent-Length: 5\\r\\n\\r\\nmoved");
        } else if (path === "/302-http10") {
          sock.write("HTTP/1.0 " + redirect + "\\r\\nLocation: /legit\\r\\nContent-Length: 0\\r\\n\\r\\n");
        } else if (path === "/302-http10-ka") {
          sock.write("HTTP/1.0 " + redirect + "\\r\\nLocation: /legit\\r\\nContent-Length: 0\\r\\nConnection: keep-alive\\r\\n\\r\\n");
        } else {
          sock.write("HTTP/1.1 " + redirect + "\\r\\nLocation: /legit\\r\\nContent-Length: 0\\r\\n\\r\\n");
        }
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await new Promise(r => server.on("listening", r));
  const origin = "http://127.0.0.1:" + server.address().port;
`;

// A bodyless 3xx on a keep-alive connection leaves that connection as reusable
// as any other completed exchange, so the hop (and every later fetch) should
// ride on it: four redirected fetches, one connection. This used to hold only
// for streamed request bodies; a request whose headers and body went out in a
// single write was never considered finished by the redirect path, so each
// redirect closed the connection and dialed again for the hop (5 connections
// here, one per redirect plus the first). Subprocess so the pool is private to
// the test.
test.concurrent.each([
  ["GET -> 302", "/302", "{}", "GET:0", 1],
  ["POST -> 303 (hop is a bodyless GET)", "/303", '{ method: "POST", body: "payload" }', "GET:0", 1],
  ["PUT -> 307 (hop resends the body)", "/307", '{ method: "PUT", body: "payload" }', "PUT:7", 1],
  ["GET -> HTTP/1.0 302 with Connection: keep-alive", "/302-http10-ka", "{}", "GET:0", 1],
  // Not reusable, so every fetch dials once more for the hop; the hop's own
  // connection is pooled and carries the next fetch's 3xx. The HTTP/1.0 row is
  // what python -m http.server and its kind send: bun used to pool that
  // connection and write the hop onto it while the server was closing it.
  ["GET -> 302 with Connection: close", "/302-close", "{}", "GET:0", 5],
  ["GET -> 302 carrying a body", "/302-body", "{}", "GET:0", 5],
  ["GET -> HTTP/1.0 302", "/302-http10", "{}", "GET:0", 5],
  // A hop that's still a POST can't be retried if the server closed behind the
  // 3xx, so it always dials.
  ["POST -> 307", "/307", '{ method: "POST", body: "payload" }', "POST:7", 5],
  ["POST -> 307, then the server closes", "/307-end", '{ method: "POST", body: "payload" }', "POST:7", 5],
  ["PUT -> 307, then the server closes (hop is retried)", "/307-end", '{ method: "PUT", body: "payload" }', "PUT:7", 5],
  [
    "PUT of a Bun.file() -> 307 (hop resends the file)",
    "/307",
    '{ method: "PUT", body: Bun.file(process.execPath).slice(0, 40000) }',
    "PUT:40000",
    1,
  ],
  [
    "PUT of a Bun.file() -> 307, then the server closes (hop is retried)",
    "/307-end",
    '{ method: "PUT", body: Bun.file(process.execPath).slice(0, 40000) }',
    "PUT:40000",
    5,
  ],
])("redirect keep-alive: %s", async (_, path, init, hopBody, connections) => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      ${redirectServer}
      const results = [];
      for (let i = 0; i < 4; i++) {
        const res = await fetch(origin + ${JSON.stringify(path)}, ${init});
        results.push(res.status, res.redirected, await res.text());
      }
      console.log(JSON.stringify({ results, connections }));
      process.exit(0);
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const result = stdout.startsWith("{") ? JSON.parse(stdout.trim()) : { stdout, stderr };
  expect({ result, exitCode }).toEqual({
    result: { results: Array(4).fill([200, true, hopBody]).flat(), connections },
    exitCode: 0,
  });
});

// What the pooling above must not relax: a response (redirect or final) that
// arrives while the request body is still going out leaves the connection
// mid-message. The next request has to dial a new connection; written onto the
// old one, its request line would land inside the unfinished upload, which the
// server below reports with a 299. The stream body never ends. The byte body
// is far larger than the loopback socket buffers on Linux and macOS, so bun
// gets the reply with most of it still unsent; Windows' loopback accepts the
// whole 64 MiB into kernel buffers at once, even with the peer not reading, so
// there the request really is fully sent and reusing the connection is
// legitimate (the server then sees the full body followed by the request).
const earlyReplyCases: [
  label: string,
  earlyReply: string,
  body: string,
  first: [number, string],
  onWindows: boolean,
][] = [
  [
    "303 while a ReadableStream body is still open",
    "HTTP/1.1 303 See Other\r\nLocation: /legit\r\nContent-Length: 0\r\n\r\n",
    "new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(4)); return new Promise(() => {}); } })",
    [200, "GET:0"],
    true,
  ],
  [
    "303 while a 64 MiB byte body is still being written",
    "HTTP/1.1 303 See Other\r\nLocation: /legit\r\nContent-Length: 0\r\n\r\n",
    "new Uint8Array(64 * 1024 * 1024)",
    [200, "GET:0"],
    false,
  ],
  [
    "200 while a 64 MiB byte body is still being written",
    "HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n",
    "new Uint8Array(64 * 1024 * 1024)",
    [200, ""],
    false,
  ],
];
for (const [label, earlyReply, body, first, onWindows] of earlyReplyCases) {
  test.concurrent.skipIf(isWindows && !onWindows)(`a connection answered early (${label}) is not pooled`, async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        import net from "node:net";
        let connections = 0;
        const server = net.createServer(sock => {
          connections++;
          sock.on("error", () => {});
          let buf = "";
          let answeredEarly = false;
          sock.on("data", d => {
            const chunk = d.toString("latin1");
            if (answeredEarly) {
              // Only the rest of the upload may follow the early reply.
              if (chunk.includes("GET /legit ")) {
                sock.write("HTTP/1.1 299 Poisoned\\r\\nContent-Length: 0\\r\\n\\r\\n");
              }
              // The upload stays unfinished however late the client reads the reply.
              if (sock.bytesRead > 16 * 1024 * 1024) sock.pause();
              return;
            }
            buf += chunk;
            const end = buf.indexOf("\\r\\n\\r\\n");
            if (end === -1) return;
            const head = buf.slice(0, end);
            buf = "";
            if (head.startsWith("POST /upload ")) {
              answeredEarly = true;
              sock.write(${JSON.stringify(earlyReply)});
            } else {
              const len = Number(/^content-length:\\s*(\\d+)/im.exec(head)?.[1] ?? 0);
              const res = head.split(" ")[0] + ":" + len;
              sock.write("HTTP/1.1 200 OK\\r\\nContent-Length: " + res.length + "\\r\\n\\r\\n" + res);
            }
          });
        });
        server.listen(0, "127.0.0.1");
        await new Promise(r => server.on("listening", r));
        const origin = "http://127.0.0.1:" + server.address().port;

        const res1 = await fetch(origin + "/upload", { method: "POST", duplex: "half", body: ${body} });
        const first = [res1.status, await res1.text()];
        const res2 = await fetch(origin + "/legit");
        const second = [res2.status, await res2.text()];
        console.log(JSON.stringify({ first, second, connections }));
        process.exit(0);
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const result = stdout.startsWith("{") ? JSON.parse(stdout.trim()) : { stdout, stderr };
    expect({ result, exitCode }).toEqual({
      // The 303 rows' hop and the 200 row's follow-up fetch each dial the second
      // connection; the follow-up in the 303 rows then reuses the hop's.
      result: { first, second: [200, "GET:0"], connections: 2 },
      exitCode: 0,
    });
  });
}

// A connection parked in the keep-alive pool is handed to the next request by
// `HTTPThread::drain_events`, which runs before the event loop polls. So input
// the origin wrote after its last response can still be unread in the kernel at
// that moment, and `is_closed`/`is_shutdown`/`get_error` cannot see it. Writing
// the next request onto that connection makes bun answer the request with bytes
// that were already on the wire before it: an unsolicited response, or the
// `HTTP/1.1 408 Request Timeout` plus `Connection: close` that many servers and
// load balancers use to retire an idle keep-alive connection. The request was
// never processed, yet `fetch()` resolves with 408 and the origin's timeout
// body.
//
// Every round writes the injected event BEFORE it queues request 2, so the
// bytes are in bun's kernel buffer before bun can write that request anywhere.
// Two ballast requests to an origin that never answers are queued first, which
// takes the HTTP thread out of `poll()`: without them the loop reads the
// injected bytes on the idle connection and retires it through
// `Handler::on_data`, which is the behaviour this check extends to the checkout
// window. Whichever of the two gets there first, request 2 must be answered on
// a connection the origin accepted later.
const idleInjections: [label: string, bytes: string][] = [
  [
    "408 Request Timeout and Connection: close",
    "HTTP/1.1 408 Request Timeout\r\nConnection: close\r\nContent-Length: 5\r\n\r\nT-OUT",
  ],
  ["a complete unsolicited response", "HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nPWNED"],
  ["one stray CRLF", "\r\n"],
  ["64 bytes of garbage", Buffer.alloc(64, "!").toString()],
  ["a FIN", ""],
];
// "Before" only holds when write() returns with the bytes already in the
// peer's receive buffer. An AF_UNIX stream does that everywhere, and TCP
// loopback does it on Linux and Windows 11. macOS hands a loopback segment to
// the dlil input thread first, and Windows Server 2019 delivers it later too
// while other loopback connections are busy. So it can land after the
// checkout, which no client can tell from an answer: there only the
// unix-socket pool is checked. fetch() does not pool unix sockets on Windows.
// Both pools check a socket out through the same code.
const lateLoopback = isMacOS || (isWindows && release() === "10.0.17763");
const idleTransports = [...(lateLoopback ? [] : ["tcp"]), ...(isWindows ? [] : ["unix"])];

test.concurrent.each(
  idleTransports.flatMap(transport => idleInjections.map(([label, bytes]) => [transport, label, bytes])),
)("%s: a pooled connection the origin answered with %s is not reused", async (transport, _label, bytes) => {
  const rounds = 12;
  using dir = tempDir("fetch-ka-idle", {});
  // Subprocess so the keep-alive pool starts empty and so the origin shares a
  // thread with the client: the injected write and the next fetch() are then
  // ordered by the JS thread, not by a timer.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const bytes = ${JSON.stringify(bytes)};
        const unix = ${JSON.stringify(transport === "unix" ? join(String(dir), "o.sock") : null)};
        const misattributed = [];

        // Accepts connections and never answers them.
        using sink = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          socket: { open() {}, data() {}, close() {}, error() {}, drain() {} },
        });

        let accepted = 0;
        let idle = null;
        using server = Bun.listen({
          ...(unix ? { unix } : { hostname: "127.0.0.1", port: 0 }),
          socket: {
            open(socket) {
              socket.data = { id: ++accepted, buf: "" };
            },
            data(socket, chunk) {
              socket.data.buf += chunk.toString("latin1");
              let end;
              while ((end = socket.data.buf.indexOf("\\r\\n\\r\\n")) >= 0) {
                const path = socket.data.buf.slice(0, end).split(" ")[1];
                socket.data.buf = socket.data.buf.slice(end + 4);
                const body = "c" + socket.data.id;
                socket.write("HTTP/1.1 200 OK\\r\\nX-Conn: " + body + "\\r\\nContent-Length: " + body.length + "\\r\\n\\r\\n" + body);
                if (path === "/warm") idle = socket;
              }
            },
            close() {}, error() {}, drain() {},
          },
        });
        const origin = unix ? "http://localhost" : "http://127.0.0.1:" + server.port;
        const init = unix ? { unix } : {};

        for (let round = 0; round < ${rounds}; round++) {
          const warm = await fetch(origin + "/warm", init);
          const warmConn = warm.headers.get("x-conn");
          if ((await warm.text()) !== warmConn) throw new Error("warm body " + warmConn);

          const ac = new AbortController();
          const ballast = [0, 1].map(b =>
            fetch("http://127.0.0.1:" + sink.port + "/" + round + "/" + b, { signal: ac.signal }).catch(() => {}),
          );
          if (bytes.length === 0) idle.end();
          else idle.write(bytes);
          const pending = fetch(origin + "/next", init);

          let got;
          try {
            const next = await pending;
            got = next.status + ":" + (await next.text());
          } catch (e) {
            got = "ERR:" + (e.code ?? e.name);
          }
          ac.abort();
          await Promise.all(ballast);

          // The parked connection was written to before this request existed,
          // so the answer has to be an honest 200 from a connection the origin
          // accepted later. Anything else means bun read the injected bytes as
          // the answer.
          const honest = /^200:c\\d+$/.test(got) && got !== "200:" + warmConn;
          if (!honest) misattributed.push("round " + round + " -> " + got);
        }
        console.log(JSON.stringify({ misattributed }));
        process.exit(0);
        `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const result = stdout.startsWith("{") ? JSON.parse(stdout.trim()) : { stdout, stderr };
  expect({ result, exitCode }).toEqual({ result: { misattributed: [] }, exitCode: 0 });
});

test("a full keep-alive pool evicts the longest-idle connection", async () => {
  function makeServer() {
    let connections = 0;
    const srv = createServer(sock => {
      connections++;
      let buf = "";
      sock.on("error", () => {});
      sock.on("data", d => {
        buf += d.toString("latin1");
        let i: number;
        while ((i = buf.indexOf("\r\n\r\n")) >= 0) {
          buf = buf.slice(i + 4);
          sock.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok");
        }
      });
    });
    return { srv, connections: () => connections };
  }
  // One more distinct origin than the pool holds (64). Without eviction the
  // last connection is closed instead of parked and its second request
  // opens a new one.
  const servers = Array.from({ length: 65 }, () => makeServer());
  for (const s of servers) s.srv.listen(0, "127.0.0.1");
  await Promise.all(servers.map(s => once(s.srv, "listening")));
  try {
    const urls = servers.map(s => `http://127.0.0.1:${(s.srv.address() as import("net").AddressInfo).port}/x`);
    for (const url of urls) expect(await (await fetch(url)).text()).toBe("ok");
    expect(await (await fetch(urls[64])).text()).toBe("ok");
    expect(servers[64].connections()).toBe(1);
  } finally {
    for (const s of servers) s.srv.close();
  }
});

// More concurrent requests to one origin than the pool holds (64). The origin
// answers none of them until all have arrived, so each request gets its own
// connection. When the responses complete, 64 connections are parked and the
// rest are evicted. The origin must see each evicted one end with a clean EOF
// ('end'), not ECONNRESET. Subprocess so the pool starts empty.
test.concurrent.each(["http", "https"])(
  "a full keep-alive pool closes the %s connections it evicts with FIN, not RST",
  async scheme => {
    const total = 80;
    const evicted = total - 64;
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
      import net from "node:net";
      import tls from "node:tls";
      const total = ${total};
      const outcome = { connections: 0, ended: 0, reset: 0, other: [] };
      const waiting = [];
      const onConnection = sock => {
        outcome.connections++;
        let settled = false;
        const settle = fn => { if (!settled) { settled = true; fn(); } };
        sock.on("end", () => settle(() => outcome.ended++));
        sock.on("error", err => settle(() => (err.code === "ECONNRESET" ? outcome.reset++ : outcome.other.push(String(err.code)))));
        let buf = "";
        sock.on("data", d => {
          buf += d.toString("latin1");
          let i;
          while ((i = buf.indexOf("\\r\\n\\r\\n")) >= 0) {
            buf = buf.slice(i + 4);
            waiting.push(sock);
            if (waiting.length === total) {
              for (const s of waiting) s.write("HTTP/1.1 200 OK\\r\\nContent-Length: 2\\r\\n\\r\\nok");
            }
          }
        });
      };
      const server = ${scheme === "https" ? `tls.createServer(${JSON.stringify(tls)}, onConnection)` : "net.createServer(onConnection)"};
      server.listen(0, "127.0.0.1");
      await new Promise(r => server.on("listening", r));
      const origin = "${scheme}://127.0.0.1:" + server.address().port;

      const bodies = await Promise.all(
        Array.from({ length: total }, (_, i) =>
          fetch(origin + "/" + i, { tls: { rejectUnauthorized: false } }).then(r => r.text()),
        ),
      );
      if (bodies.some(b => b !== "ok")) throw new Error("unexpected body");

      // Every eviction has already issued its close by the time the last
      // response resolved; wait for the origin side to observe each one.
      while (outcome.ended + outcome.reset + outcome.other.length < ${evicted}) {
        await new Promise(r => setImmediate(r));
      }
      console.log(JSON.stringify(outcome));
      process.exit(0);
      `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const result = stdout.startsWith("{") ? JSON.parse(stdout.trim()) : { stdout, stderr };
    expect({ result, exitCode }).toEqual({
      result: { connections: total, ended: evicted, reset: 0, other: [] },
      exitCode: 0,
    });
  },
);

const NOT_A_TLS_RECORD = "not a tls record at all\r\n";
// application_data, 32 bytes that no key authenticates.
const UNAUTHENTICATED_RECORD = Buffer.concat([Buffer.from([0x17, 0x03, 0x03, 0x00, 0x20]), Buffer.alloc(32, 0x42)]);

// Calls `onRequest` for every complete request that arrives on `socket`.
function eachRequest(socket: Socket, onRequest: () => void) {
  let buf = "";
  socket.on("data", chunk => {
    buf += chunk.toString("latin1");
    let end: number;
    while ((end = buf.indexOf("\r\n\r\n")) >= 0) {
      const length = Number(/^content-length: (\d+)/im.exec(buf.slice(0, end))?.[1] ?? 0);
      if (buf.length < end + 4 + length) return;
      buf = buf.slice(end + 4 + length);
      onRequest();
    }
  });
}

test.concurrent.each([[["0\r\n\r\n"]], [["0\r", "\n\r", "\n"]], [["\r\n"]], [["\r", "\n"]]])(
  "a chunked body whose origin sends %j once the next request is out: the next response is read",
  async late => {
    let connections = 0;
    const sockets: Socket[] = [];
    const server = createServer({ noDelay: true }, socket => {
      connections++;
      sockets.push(socket);
      socket.on("error", () => {});
      let requests = 0;
      eachRequest(socket, async () => {
        if (requests++ === 0) {
          return void socket.write("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nok\r\n0\r\n\r\n");
        }
        // One write each, so that they can be reads of their own.
        for (const bytes of [...late, "HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nnext"]) {
          await new Promise(resolve => socket.write(bytes, () => setImmediate(resolve)));
        }
      });
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
      await (await fetch(url)).text();
      expect({ next: await (await fetch(url)).text(), connections }).toEqual({ next: "next", connections: 1 });
    } finally {
      for (const socket of sockets) socket.destroy();
      server.close();
    }
  },
);

// An https origin that keeps its connections alive. It leaves the second request of its first connection, the one fetch
// reuses, to `secondRequest`, which gets the TLS session and the TCP socket under it. `requests` is what arrived.
async function originWithBrokenReuse(secondRequest: (session: TLSSocket, raw: Socket) => void) {
  const secureContext = createSecureContext(tls);
  const sockets: Socket[] = [];
  const requests: string[] = [];
  const server = createServer(raw => {
    const connection = sockets.push(raw);
    let count = 0;
    const session = new TLSSocket(raw, { isServer: true, secureContext });
    for (const socket of [raw, session]) socket.on("error", () => {});
    eachRequest(session, () => {
      requests.push(`connection ${connection} request ${++count}`);
      if (connection === 1 && count === 2) return secondRequest(session, raw);
      session.write("HTTP/1.1 200 OK\r\nConnection: keep-alive\r\nContent-Length: 2\r\n\r\nok");
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    url: `https://localhost:${(server.address() as AddressInfo).port}/`,
    requests,
    async [Symbol.asyncDispose]() {
      for (const socket of sockets) socket.destroy();
      await new Promise(closed => server.close(closed));
    },
  };
}

const bodyOrCode = (url: string, init: BunFetchRequestInit) =>
  fetch(url, { tls: { ca: tls.cert }, ...init })
    .then(response => response.text())
    .catch(e => `${e.code}`);

// A reused connection can be gone by the time the request reaches the origin, so a request that can be sent twice goes
// out again on a new one when it ends before the response body, however it ends.
test.concurrent.each<[string, Parameters<typeof originWithBrokenReuse>[0]]>([
  ["bytes that are not a TLS record", (_session, raw) => raw.end(NOT_A_TLS_RECORD)],
  ["a record that does not authenticate", (_session, raw) => raw.end(UNAUTHENTICATED_RECORD)],
  [
    "half a response head, then bytes that are not a TLS record",
    (session, raw) => session.write("HTTP/1.1 200 OK\r\nContent-Le", () => raw.end(NOT_A_TLS_RECORD)),
  ],
  ["close_notify", session => session.end()],
  ["FIN", (_session, raw) => raw.end()],
  ["RST", (_session, raw) => raw.resetAndDestroy()],
  ["a late last chunk, then close_notify", session => session.end("0\r\n\r\n")],
  ["a few bytes that are no response, then close_notify", session => session.end("junk\r\n")],
])("a GET that a reused https connection answers with %s is sent again", async (_label, secondRequest) => {
  await using origin = await originWithBrokenReuse(secondRequest);
  const bodies = [await bodyOrCode(origin.url, {}), await bodyOrCode(origin.url, {})];
  expect({ bodies, requests: origin.requests }).toEqual({
    bodies: ["ok", "ok"],
    requests: ["connection 1 request 1", "connection 1 request 2", "connection 2 request 1"],
  });
});

test.concurrent.each<[string, BunFetchRequestInit, Parameters<typeof originWithBrokenReuse>[0]]>([
  ["a POST", { method: "POST", body: "x" }, (_session, raw) => raw.end(NOT_A_TLS_RECORD)],
  [
    "a GET whose response body has started",
    {},
    (session, raw) => session.write("HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nok", () => raw.end(NOT_A_TLS_RECORD)),
  ],
])(
  "%s on a reused https connection whose TLS session breaks is not sent again",
  async (_label, init, secondRequest) => {
    await using origin = await originWithBrokenReuse(secondRequest);
    const bodies = [await bodyOrCode(origin.url, init), await bodyOrCode(origin.url, init)];
    expect({ bodies, requests: origin.requests }).toEqual({
      bodies: ["ok", "EPROTO"],
      requests: ["connection 1 request 1", "connection 1 request 2"],
    });
  },
);

test.concurrent.each<[string, string]>([
  ["POST", "junk\r\n"],
  ["GET", "junk\r\nHTTP/1.1 204 No Content\r\n\r\n"],
  ["GET", "HTTP/1.1 204 No Content\r\nA : b\r\n\r\n"],
])("a %s that a reused connection answers with %j is not sent again", async (method, reply) => {
  await using origin = await originWithBrokenReuse(session => session.write(reply));
  const init = { method };
  const bodies = [await bodyOrCode(origin.url, init), await bodyOrCode(origin.url, init)];
  expect({ bodies, requests: origin.requests }).toEqual({
    bodies: ["ok", "Malformed_HTTP_Response"],
    requests: ["connection 1 request 1", "connection 1 request 2"],
  });
});

test.concurrent.each<[string, string, string]>([
  ["GET", "200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nok\r\n0\r\nA: b\r\n\r\n", "ok"],
  // https://github.com/oven-sh/bun/issues/36940
  ["GET", "200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nok\r\n0\r\n\r\n0\r\n\r\n", "ok"],
  ["HEAD", "304 Not Modified\r\nTransfer-Encoding: chunked\r\n\r\n", ""],
  // RFC 9112 6.3 rule 1: a response to HEAD ends at its header section, so it needs no Content-Length to be complete.
  ["HEAD", "200 OK\r\nConnection: keep-alive\r\n\r\n", ""],
])("a connection is reused after a %s answered with %j", async (method, reply, body) => {
  await using origin = await originWithBrokenReuse(session => session.write(`HTTP/1.1 ${reply}`));
  const bodies = [
    await bodyOrCode(origin.url, {}),
    await bodyOrCode(origin.url, { method }),
    await bodyOrCode(origin.url, {}),
  ];
  expect({ bodies, requests: origin.requests }).toEqual({
    bodies: ["ok", body, "ok"],
    requests: ["connection 1 request 1", "connection 1 request 2", "connection 1 request 3"],
  });
});

// The origin may still send the chunked body that it announced.
test.concurrent.each(["204 No Content", "304 Not Modified"])(
  "a connection is not reused after a GET answered with %s and Transfer-Encoding: chunked",
  async status => {
    await using origin = await originWithBrokenReuse(session =>
      session.write(`HTTP/1.1 ${status}\r\nTransfer-Encoding: chunked\r\n\r\n`),
    );
    const bodies = [
      await bodyOrCode(origin.url, {}),
      await bodyOrCode(origin.url, {}),
      await bodyOrCode(origin.url, {}),
    ];
    expect({ bodies, requests: origin.requests }).toEqual({
      bodies: ["ok", "", "ok"],
      requests: ["connection 1 request 1", "connection 1 request 2", "connection 2 request 1"],
    });
  },
);

test.concurrent.each([
  // They belong to no response.
  ["that bytes follow", "Connection: keep-alive\r\n\r\nHTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nstray"],
  // The origin may end its bodies with a close, and still send this one.
  ["that doesn't say keep-alive", "\r\n"],
])("a connection is not reused after a HEAD response with no Content-Length %s", async (_, rest) => {
  await using origin = await originWithBrokenReuse(session => session.write(`HTTP/1.1 200 OK\r\n${rest}`));
  const bodies = [
    await bodyOrCode(origin.url, {}),
    await bodyOrCode(origin.url, { method: "HEAD" }),
    await bodyOrCode(origin.url, {}),
  ];
  expect({ bodies, requests: origin.requests }).toEqual({
    bodies: ["ok", "", "ok"],
    requests: ["connection 1 request 1", "connection 1 request 2", "connection 2 request 1"],
  });
});

test.concurrent("a connection to Bun.serve is reused after a HEAD response with no Content-Length", async () => {
  const ports = new Set<number>();
  const inits: ResponseInit[] = [{}, { headers: { Connection: "keep-alive" } }, { status: 404 }];
  await using server = Bun.serve({
    port: 0,
    fetch: (request, server) => (ports.add(server.requestIP(request)!.port), new Response(null, inits.shift())),
  });
  const heads = [];
  while (inits.length) {
    const { headers } = await fetch(server.url, { method: "HEAD" });
    heads.push([headers.get("content-length"), headers.get("connection")]);
  }
  expect({ heads, connections: ports.size }).toEqual({ heads: Array(3).fill([null, "keep-alive"]), connections: 1 });
});

// The session with an https proxy is the one that breaks, under a CONNECT tunnel that fetch reuses.
test.concurrent(
  "a GET through a reused tunnel is sent again when the TLS session with the https proxy breaks",
  async () => {
    const secureContext = createSecureContext(tls);
    const clients: Socket[] = [];
    await using origin = await originWithBrokenReuse(() => clients[0].end(NOT_A_TLS_RECORD));
    const proxy = createServer(raw => {
      clients.push(raw);
      const session = new TLSSocket(raw, { isServer: true, secureContext });
      for (const socket of [raw, session]) socket.on("error", () => {});
      let head = "";
      session.on("data", function onHead(chunk) {
        head += chunk.toString("latin1");
        if (!head.includes("\r\n\r\n")) return;
        session.off("data", onHead);
        // fetch sends nothing more until it has the reply, so piping right after writing it misses no tunnel bytes.
        const upstream = connect(Number(new URL(origin.url).port), "127.0.0.1", () => {
          session.write("HTTP/1.1 200 Connection established\r\n\r\n");
          session.pipe(upstream).pipe(session);
        });
        upstream.on("error", () => {});
        raw.on("close", () => upstream.destroy());
      });
    });
    proxy.listen(0, "127.0.0.1");
    await once(proxy, "listening");
    try {
      const url = `https://localhost:${(proxy.address() as AddressInfo).port}`;
      const init = { proxy: { url, respectNoProxy: false } };
      const bodies = [await bodyOrCode(origin.url, init), await bodyOrCode(origin.url, init)];
      expect({ bodies, requests: origin.requests, tunnels: clients.length }).toEqual({
        bodies: ["ok", "ok"],
        requests: ["connection 1 request 1", "connection 1 request 2", "connection 2 request 1"],
        tunnels: 2,
      });
    } finally {
      for (const client of clients) client.destroy();
      await new Promise(closed => proxy.close(closed));
    }
  },
);

async function originThatSendsKeepAlive(keepAlive: string) {
  const sockets: Socket[] = [];
  const server = createServer(socket => {
    sockets.push(socket);
    socket.on("error", () => {});
    eachRequest(socket, () => {
      socket.write(`HTTP/1.1 200 OK\r\nContent-Length: 2\r\nKeep-Alive: ${keepAlive}\r\n\r\nok`);
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  return {
    sockets,
    async post() {
      expect(await (await fetch(url, { method: "POST", body: "select 1" })).text()).toBe("ok");
    },
    async [Symbol.asyncDispose]() {
      for (const socket of sockets) socket.destroy();
      await new Promise(closed => server.close(closed));
    },
  };
}

test.concurrent.each([
  ["timeout=0", 2],
  ["max=100, timeout=0", 2],
  ["timeout=0; max=100", 2],
  ["TIMEOUT = 0", 2],
  ["timeout=60\r\nKeep-Alive: timeout=0", 2],
  ["timeout=60", 1],
  ["timeout=99999999999", 1],
  ["timeout=soon", 1],
  ["max=100", 1],
])("two POSTs to an origin that sends Keep-Alive: %s use %i connection(s)", async (keepAlive, expected) => {
  await using origin = await originThatSendsKeepAlive(keepAlive);
  await origin.post();
  await origin.post();
  expect(origin.sockets.length).toBe(expected);
});

// Reuse stops 2 seconds before the timeout, but never earlier than halfway through it. A loaded machine can miss a
// window, so this only rules out a connection per request.
test.concurrent.each([1, 2])(
  "back-to-back POSTs share connections when the origin sends Keep-Alive: timeout=%i",
  async timeout => {
    await using origin = await originThatSendsKeepAlive(`timeout=${timeout}`);
    for (let i = 0; i < 10; i++) await origin.post();
    expect(origin.sockets.length).toBeLessThan(10);
  },
);

// The window of timeout=1 is half a second, and only the clock shows its end.
test.concurrent("a POST dials a new connection 600 ms after a response with Keep-Alive: timeout=1", async () => {
  await using origin = await originThatSendsKeepAlive("timeout=1");
  await origin.post();
  await Bun.sleep(600);
  await origin.post();
  expect(origin.sockets.length).toBe(2);
});

const cc = Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");

// The shim names each call on stderr. Read number FAILING_READ of SO_ERROR reports a reset, once, as the kernel does.
describe.skipIf(!isLinux || !cc)("socket calls of a kept connection", () => {
  let dir: ReturnType<typeof tempDir>;
  beforeAll(async () => {
    dir = tempDir("keepalive-socket-calls", {
      "upload.bin": Buffer.alloc(1024 * 1024, "x"),
      "ca.pem": tls.cert,
      "shim.c": /* c */ `
        #define _GNU_SOURCE
        #include <dlfcn.h>
        #include <errno.h>
        #include <netinet/in.h>
        #include <netinet/tcp.h>
        #include <stdlib.h>
        #include <string.h>
        #include <sys/socket.h>
        #include <unistd.h>
        #define REAL(name) ((__typeof__(&name)) dlsym(RTLD_NEXT, #name))

        static void note(const char *line) { (void) !write(2, line, strlen(line)); }

        int getsockopt(int fd, int level, int name, void *value, socklen_t *length) {
          static int reads;
          if (level == SOL_SOCKET && name == SO_ERROR) {
            note("SO_ERROR\\n");
            if (++reads == atoi(getenv("FAILING_READ"))) {
              *(int *) value = ECONNRESET;
              return 0;
            }
          }
          return REAL(getsockopt)(fd, level, name, value, length);
        }
        int setsockopt(int fd, int level, int name, const void *value, socklen_t length) {
          if (level == IPPROTO_TCP && name == TCP_CORK) note("TCP_CORK\\n");
          return REAL(setsockopt)(fd, level, name, value, length);
        }
        ssize_t send(int fd, const void *bytes, size_t length, int flags) {
          note(flags & MSG_MORE ? "MSG_MORE\\n" : "send\\n");
          return REAL(send)(fd, bytes, length, flags);
        }
        ssize_t sendmsg(int fd, const struct msghdr *message, int flags) {
          note(flags & MSG_MORE ? "MSG_MORE\\n" : "send\\n");
          return REAL(sendmsg)(fd, message, flags);
        }
      `,
    });
    await using compile = Bun.spawn({
      cmd: [cc!, "-shared", "-fPIC", "-o", "shim.so", "shim.c", "-ldl"],
      cwd: String(dir),
      env: bunEnv,
      stderr: "pipe",
    });
    expect({ stderr: await compile.stderr.text(), exitCode: await compile.exited }).toEqual({
      stderr: "",
      exitCode: 0,
    });
  });
  afterAll(() => dir[Symbol.dispose]());

  const kinds = ["http", "https", "http2"] as const;

  // `script` has `send(init)`, and `firstClosed()`, which waits until the origin has lost its first connection.
  async function run(kind: (typeof kinds)[number], failingRead: number, script: string) {
    await using origin = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      ...(kind !== "http" && { tls, http2: kind === "http2" }),
      fetch: async request => new Response(`${request.method} ${(await request.bytes()).length}`),
    });
    const firstClosed = Promise.withResolvers<void>();
    const sockets: Socket[] = [];
    let connections = 0;
    const relay = createServer(client => {
      if (++connections === 1) client.on("close", () => firstClosed.resolve());
      const upstream = connect(origin.port!, "127.0.0.1");
      sockets.push(client, upstream);
      for (const socket of [client, upstream]) socket.on("error", () => {});
      client.pipe(upstream).pipe(client);
    });
    await once(relay.listen(0, "127.0.0.1"), "listening");
    try {
      const shim = join(String(dir), "shim.so");
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const url = "${kind === "http" ? "http" : "https"}://127.0.0.1:${(relay.address() as AddressInfo).port}/";
           const protocol = "${kind === "http2" ? "http2" : "http1.1"}";
           const send = async init => console.log(await (await fetch(url, { protocol, ...init })).text());
           const firstClosed = () => Bun.stdin.text();
           ${script}`,
        ],
        cwd: String(dir),
        env: {
          ...bunEnv,
          LD_PRELOAD: bunEnv.LD_PRELOAD ? `${shim}:${bunEnv.LD_PRELOAD}` : shim,
          FAILING_READ: String(failingRead),
          NODE_EXTRA_CA_CERTS: join(String(dir), "ca.pem"),
        },
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      });
      firstClosed.promise.then(() => proc.stdin.end());
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      const calls: Record<string, number> = {};
      for (const line of stderr.trim().split("\n")) calls[line] = (calls[line] ?? 0) + 1;
      return { bodies: stdout.trim().split("\n"), connections, calls, exitCode };
    } finally {
      for (const socket of sockets) socket.destroy();
      relay.close();
    }
  }

  test.concurrent.each(kinds)("%s: one read of the error to park it, one to reuse it, and no cork", async kind => {
    const script = `
      await send();
      await send({ method: "PUT", body: Bun.file("upload.bin") });
      await send({ method: "PUT", body: await Bun.file("upload.bin").bytes() });
      await send({ method: "PUT", body: Bun.file("upload.bin").stream() });`;
    const result = await run(kind, 0, script);
    expect(result).toEqual({
      bodies: ["GET 0", ...Array(3).fill("PUT 1048576")],
      connections: 1,
      calls: { SO_ERROR: expect.any(Number), send: expect.any(Number) },
      exitCode: 0,
    });
    // HTTP/2 parks the connection after it reports the response, so the process can exit before the last read.
    expect(result.calls.SO_ERROR).toBeWithin(3 + 3, 4 + 3 + 1);
  });

  // A POST is not sent again, so it fails if it gets a dead connection.
  const post = `await send({ method: "POST", body: "x" });`;

  test.concurrent.each(kinds)("%s: an error behind the response closes it", async kind => {
    expect(await run(kind, 1, `await send(); await firstClosed(); ${post}`)).toMatchObject({
      bodies: ["GET 0", "POST 1"],
      connections: 2,
      exitCode: 0,
    });
  });

  test.concurrent.each(kinds)("%s: an error that comes later is seen before the next request", async kind => {
    expect(await run(kind, 2, `await send(); ${post}`)).toMatchObject({
      bodies: ["GET 0", "POST 1"],
      connections: 2,
      exitCode: 0,
    });
  });

  test.concurrent.each(["http", "https"] as const)("%s: an error closes a preconnect", async kind => {
    expect(await run(kind, 1, `fetch.preconnect(url); await firstClosed(); ${post}`)).toMatchObject({
      bodies: ["POST 1"],
      connections: 2,
      exitCode: 0,
    });
  });
});

// The shim moves clocks by JUMP seconds once the file "jumped" exists. MOVES=sleep takes the clocks that run while the
// machine sleeps, MOVES=all every clock, as a process sees them after SIGSTOP, MOVES=wall the wall clock, and MOVES=rest
// every other one.
describe.skipIf(!(isLinux || isMacOS) || !cc)("a kept connection after the clocks jump", () => {
  let dir: ReturnType<typeof tempDir>;
  beforeAll(async () => {
    dir = tempDir("keepalive-clock-jump", {
      "ca.pem": tls.cert,
      "shim.c": /* c */ `
        #define _GNU_SOURCE
        #include <stdint.h>
        #include <stdlib.h>
        #include <string.h>
        #include <sys/syscall.h>
        #include <time.h>
        #include <unistd.h>

        static long jump(clockid_t clock) {
          int wall = clock == CLOCK_REALTIME, in_sleep, awake;
        #ifdef __APPLE__
          in_sleep = clock == CLOCK_MONOTONIC || clock == CLOCK_MONOTONIC_RAW || clock == CLOCK_MONOTONIC_RAW_APPROX;
          awake = clock == CLOCK_UPTIME_RAW || clock == CLOCK_UPTIME_RAW_APPROX;
        #else
          wall |= clock == CLOCK_REALTIME_COARSE;
          in_sleep = clock == CLOCK_BOOTTIME;
          awake = clock == CLOCK_MONOTONIC || clock == CLOCK_MONOTONIC_RAW || clock == CLOCK_MONOTONIC_COARSE;
        #endif
          const char *moves = getenv("MOVES");
          int moved = wall ? strcmp(moves, "rest") : in_sleep ? strcmp(moves, "wall")
            : awake && strcmp(moves, "wall") && strcmp(moves, "sleep");
          return moved && !access("jumped", F_OK) ? atol(getenv("JUMP")) : 0;
        }

        #ifdef __APPLE__
        static int moved_gettime(clockid_t clock, struct timespec *time) {
          int result = clock_gettime(clock, time);
          if (!result) time->tv_sec += jump(clock);
          return result;
        }
        static uint64_t moved_nsec(clockid_t clock) {
          return clock_gettime_nsec_np(clock) + jump(clock) * 1000000000L;
        }
        __attribute__((used, section("__DATA,__interpose"))) static const struct {
          const void *replacement, *original;
        } interpose[] = {
          {(const void *) moved_gettime, (const void *) clock_gettime},
          {(const void *) moved_nsec, (const void *) clock_gettime_nsec_np},
        };
        #else
        int clock_gettime(clockid_t clock, struct timespec *time) {
          int result = syscall(SYS_clock_gettime, clock, time);
          if (!result) time->tv_sec += jump(clock);
          return result;
        }
        #endif
      `,
    });
    await Bun.$`${cc} -shared -fPIC -o shim.so shim.c`.cwd(String(dir)).env(bunEnv).quiet();
  });
  afterAll(() => dir[Symbol.dispose]());

  type Kind = "http" | "https" | "http2" | "tunnel" | "unix";

  /** How many connections two POSTs take, one on each side of the jump. */
  async function connections(kind: Kind, moves: string, jump: number, sender = "fetch", keepAlive?: string) {
    const ports = new Set<number>();
    await using origin = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      ...(kind !== "http" && kind !== "unix" && { tls, http2: kind === "http2" }),
      fetch(request, server) {
        ports.add(server.requestIP(request)!.port);
        return new Response("ok", { headers: keepAlive ? { "Keep-Alive": keepAlive } : {} });
      },
    });
    await using other = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
    const sockets: Socket[] = [];
    const proxy = createServer(client => {
      client.once("data", head => {
        const upstream = connect(origin.port!, "127.0.0.1", () => {
          if (kind === "unix") upstream.write(head);
          else client.write("HTTP/1.1 200 Connection established\r\n\r\n");
          client.pipe(upstream).pipe(client);
        });
        sockets.push(client, upstream);
        for (const socket of [client, upstream]) socket.on("error", () => {});
      });
    });
    using cwd = tempDir("jump", {});
    const unix = kind === "unix" ? join(String(cwd), "s") : undefined;
    await once(unix ? proxy.listen(unix) : proxy.listen(0, "127.0.0.1"), "listening");
    try {
      const init = {
        method: "POST",
        body: "x",
        unix,
        protocol: kind === "http2" ? "http2" : "http1.1",
        proxy: kind === "tunnel" && {
          url: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`,
          respectNoProxy: false,
        },
      };
      const preload = isMacOS ? "DYLD_INSERT_LIBRARIES" : "LD_PRELOAD";
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const send = ${sender};
           const post = async () => console.log(await (await send("${origin.url}", ${JSON.stringify(init)})).text());
           await post();
           // HTTP/2 parks the connection after it reports the response, and before the same thread takes another request.
           await fetch("${other.url}", { proxy: false });
           require("fs").writeFileSync("jumped", "");
           await post();`,
        ],
        cwd: String(cwd),
        env: {
          ...bunEnv,
          [preload]: [join(String(dir), "shim.so"), bunEnv[preload]].filter(Boolean).join(":"),
          MOVES: moves,
          JUMP: String(jump),
          NODE_EXTRA_CA_CERTS: join(String(dir), "ca.pem"),
        },
        stdout: "pipe",
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect({ stdout, exitCode }).toEqual({ stdout: "ok\nok\n", exitCode: 0 });
      return ports.size;
    } finally {
      for (const socket of sockets) socket.destroy();
      proxy.close();
    }
  }

  describe.each(["http", "https", "http2", "tunnel"] as const)("%s", kind => {
    test.concurrent.each([
      ["sleep", 120, 1],
      ["sleep", 301, 2],
      ["all", 120, 1],
      ["all", 301, 2],
      ["wall", -3600, 1],
      ["rest", 301, 2],
    ])("MOVES=%s by %i seconds takes %i connection(s)", async (moves, jump, expected) => {
      expect(await connections(kind, moves, jump)).toBe(expected);
    });
  });

  test.concurrent.each([
    [61, 1],
    [301, 2],
  ])("a Unix socket: a sleep of %i seconds takes %i connection(s)", async (jump, expected) => {
    expect(await connections("unix", "sleep", jump)).toBe(expected);
  });

  test.concurrent("a sleep counts toward keepAlive.idleTimeout", async () => {
    const sender = `new Bun.FetchSession({ keepAlive: { idleTimeout: 20 } }).fetch`;
    expect(await connections("http", "sleep", 30, sender)).toBe(2);
  });

  test.concurrent("a sleep counts toward Keep-Alive: timeout", async () => {
    expect(await connections("http", "sleep", 30, "fetch", "timeout=20")).toBe(2);
  });
});
