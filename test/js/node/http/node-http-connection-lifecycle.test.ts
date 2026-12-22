// Connections that are opened, cut off, half closed and taken over. Each test
// waits for events and expects what Node.js does, so it holds on every platform.
import { expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";
import { once } from "node:events";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import { text } from "node:stream/consumers";

const host = "127.0.0.1";

async function listen(server: net.Server, port = 0): Promise<number> {
  server.listen(port, host);
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
}

/** Closes a server at the end of a test that closes it itself, in case an expectation fails before that. */
function closing(server: net.Server): Disposable {
  return {
    [Symbol.dispose]() {
      if (server instanceof http.Server) server.closeAllConnections();
      server.close();
    },
  };
}

async function request(options: http.RequestOptions, body?: string) {
  const req = http.request({ host, ...options });
  req.end(body);
  const [res] = (await once(req, "response")) as [http.IncomingMessage];
  return { status: res.statusCode, headers: res.headers, text: await text(res) };
}

async function connect(port: number) {
  const socket = net.connect(port, host);
  socket.on("error", () => {});
  await once(socket, "connect");
  return socket;
}

for (const [framing, head] of [
  ["Content-Length", "Content-Length: 100000\r\n\r\nhello"],
  ["chunked", "Transfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n"],
]) {
  test(`an upload that the client cuts off fails the read of its body (${framing})`, async () => {
    const firstChunk = Promise.withResolvers<void>();
    const outcome = Promise.withResolvers<unknown>();
    await using server = http.createServer(async (req, res) => {
      if (req.url === "/whole") return void res.end(await text(req));
      const closed = new Promise(resolve => req.once("close", resolve));
      req.once("data", () => firstChunk.resolve());
      const code = await text(req).then(
        () => "read to its end",
        error => error.code,
      );
      await closed;
      outcome.resolve({ code, complete: req.complete, aborted: req.aborted });
    });
    const port = await listen(server);

    const client = await connect(port);
    client.write(`POST /cut HTTP/1.1\r\nHost: localhost\r\n${head}`);
    await firstChunk.promise;
    client.destroy();

    expect(await outcome.promise).toEqual({ code: "ECONNRESET", complete: false, aborted: true });
    expect(await request({ port, path: "/whole", method: "POST" }, "still serving")).toMatchObject({
      status: 200,
      text: "still serving",
    });
  });
}

test("a response whose client has gone is closed unfinished", async () => {
  const outcome = Promise.withResolvers<unknown>();
  await using server = http.createServer(async (req, res) => {
    res.write("first");
    await once(res, "close");
    outcome.resolve({ destroyed: res.destroyed, finished: res.writableFinished, write: res.write("second") });
  });
  const client = await connect(await listen(server));
  client.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
  await once(client, "data");
  client.destroy();
  expect(await outcome.promise).toEqual({ destroyed: true, finished: false, write: false });
});

test("server.close() ends idle keep-alive connections", async () => {
  const server = http.createServer((req, res) => res.end("hello"));
  using _ = closing(server);
  const port = await listen(server);
  const agent = new http.Agent({ keepAlive: true });
  expect((await request({ port, agent })).text).toBe("hello");
  server.close();
  await once(server, "close");
  agent.destroy();
});

test("server.close() refuses new connections and lets a running request finish", async () => {
  const arrived = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const server = http.createServer(async (req, res) => {
    arrived.resolve();
    await release.promise;
    res.end("late");
  });
  using _ = closing(server);
  const port = await listen(server);
  const running = request({ port, agent: false });
  await arrived.promise;

  const closed = once(server, "close");
  server.close();
  const [error] = await once(net.connect(port, host), "error");
  expect(error.code).toBe("ECONNREFUSED");

  release.resolve();
  expect((await running).text).toBe("late");
  await closed;
});

test("server.closeAllConnections() cuts off a request without an answer", async () => {
  const arrived = Promise.withResolvers<void>();
  const server = http.createServer(() => arrived.resolve());
  using _ = closing(server);
  const req = http.get({ host, port: await listen(server) });
  const failed = once(req, "error");
  await arrived.promise;
  server.closeAllConnections();
  expect((await failed)[0].code).toBe("ECONNRESET");
  server.close();
  await once(server, "close");
});

async function listenOnPortJustClosed(attempts = 5): Promise<{ second: http.Server; port: number }> {
  const first = http.createServer((req, res) => res.end("first"));
  using _ = closing(first);
  const port = await listen(first);
  expect((await request({ port })).text).toBe("first");
  first.close();
  first.closeAllConnections();
  await once(first, "close");

  const second = http.createServer((req, res) => res.end("second"));
  try {
    await listen(second, port);
  } catch (error: any) {
    // Another process on the host can take the port in between.
    if (error.code === "EADDRINUSE" && attempts > 1) return listenOnPortJustClosed(attempts - 1);
    throw error;
  }
  return { second, port };
}

test("a server can listen again on the port that another one has just closed", async () => {
  const { second, port } = await listenOnPortJustClosed();
  await using _ = second;
  expect((second.address() as AddressInfo).port).toBe(port);
  expect(await (await fetch(`http://${host}:${port}`)).text()).toBe("second");

  const third = http.createServer();
  third.listen(port, host);
  const [error] = await once(third, "error");
  expect({ code: error.code, syscall: error.syscall, port: error.port }).toEqual({
    code: "EADDRINUSE",
    syscall: "listen",
    port,
  });
});

test("a socket that the client has half closed still gets the whole answer", async () => {
  const answer = Buffer.alloc(1024 * 1024, "answer ").toString();
  await using server = net.createServer({ allowHalfOpen: true }, socket => {
    let question = "";
    socket.on("data", data => (question += data));
    socket.on("end", () => socket.end(question + answer));
  });
  const client = net.connect(await listen(server), host);
  client.end("question ");
  expect((await text(client)) === "question " + answer).toBe(true);
});

test("a reader that pauses gets every byte of a response larger than the socket's buffers", async () => {
  const chunk = Buffer.alloc(256 * 1024, "0123456789abcdef");
  const chunks = 128;
  await using server = http.createServer(async (req, res) => {
    for (let i = 0; i < chunks; i++) {
      if (!res.write(chunk)) await once(res, "drain");
    }
    res.end();
  });
  const req = http.get({ host, port: await listen(server) });
  const [res] = (await once(req, "response")) as [http.IncomingMessage];
  let received = 0;
  let paused = false;
  let intact = true;
  for await (const part of res as AsyncIterable<Buffer>) {
    intact &&= part[0] === chunk[received % 16];
    received += part.length;
    if (!paused) {
      paused = true;
      await new Promise(resolve => setImmediate(resolve));
    }
  }
  expect({ received, intact }).toEqual({ received: chunk.length * chunks, intact: true });
});

test.each([
  ["after one request", 1, "Connection: close\r\n", false],
  ["after a third request on the connection", 3, "", false],
  ["with destroy(), after a third request on the connection", 3, "", true],
])("req.socket has its byte counts when the server closes it %s", async (_, requests, header, destroys) => {
  const closed = Promise.withResolvers<{ bytesRead: number; bytesWritten: number }>();
  let answered = 0;
  await using server = http.createServer((req, res) => {
    const { socket } = req;
    if (++answered === 1) {
      socket.on("close", () => closed.resolve({ bytesRead: socket.bytesRead, bytesWritten: socket.bytesWritten }));
    }
    const isLast = answered === requests;
    if (isLast && !destroys) res.setHeader("Connection", "close");
    res.end("hello", () => {
      if (isLast && destroys) socket.destroy();
    });
  });
  const socket = await connect(await listen(server));
  let received = "";
  socket.on("data", chunk => (received += chunk));
  const head = `GET / HTTP/1.1\r\nHost: ${host}\r\n${header}\r\n`;
  for (let sent = 1; sent <= requests; sent++) {
    socket.write(head);
    if (sent < requests) while (received.split("hello").length <= sent) await once(socket, "data");
  }
  const { bytesRead, bytesWritten } = await closed.promise;
  expect(bytesRead).toBe(head.length * requests);
  // Node.js counts the heads of the responses too.
  expect(bytesWritten).toBeGreaterThanOrEqual("hello".length * requests);
});

test("a proxy that pipes both ways passes on the request, the answer and a refused connection", async () => {
  const upstream = http.createServer((req, res) => {
    res.writeHead(201, { "X-Method": req.method!, "Set-Cookie": ["a=1", "b=2"] });
    req.pipe(res);
  });
  using _ = closing(upstream);
  const upstreamPort = await listen(upstream);
  await using proxy = http.createServer((req, res) => {
    const { method, url: path, headers } = req;
    const outgoing = http.request({ host, port: upstreamPort, method, path, headers, agent: false }, incoming => {
      res.writeHead(incoming.statusCode!, incoming.headers);
      incoming.pipe(res);
    });
    outgoing.on("error", (error: NodeJS.ErrnoException) => {
      res.statusCode = 502;
      res.end(error.code);
    });
    req.pipe(outgoing);
  });
  const port = await listen(proxy);
  const body = Buffer.alloc(300_000, "line\n").toString();
  const answer = await request({ port, method: "PUT" }, body);
  expect(answer.text === body).toBe(true);
  expect(answer).toMatchObject({ status: 201, headers: { "x-method": "PUT", "set-cookie": ["a=1", "b=2"] } });

  upstream.close();
  upstream.closeAllConnections();
  await once(upstream, "close");
  expect(await request({ port })).toMatchObject({ status: 502, text: "ECONNREFUSED" });
});

test("a CONNECT tunnel carries a request to the target and closes with it", async () => {
  await using target = http.createServer((req, res) => res.end(`target ${req.url}`));
  const targetPort = await listen(target);
  await using proxy = http.createServer();
  proxy.on("connect", (req, client, head) => {
    const [targetHost, port] = req.url!.split(":");
    const upstream = net.connect(Number(port), targetHost, () => {
      client.write("HTTP/1.1 200 Connection established\r\n\r\n");
      upstream.write(head);
      upstream.pipe(client).pipe(upstream);
    });
  });
  const req = http.request({ host, port: await listen(proxy), method: "CONNECT", path: `${host}:${targetPort}` });
  req.end();
  const [res, socket] = (await once(req, "connect")) as [http.IncomingMessage, net.Socket];
  expect(res.statusCode).toBe(200);
  socket.write("GET /inside HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
  expect(await text(socket)).toEndWith("\r\n\r\ntarget /inside");
});

test("200 sockets at once each get back what they sent", async () => {
  let accepted = 0;
  let onAccepted = () => {};
  const server = net.createServer(socket => {
    socket.pipe(socket);
    accepted++;
    onAccepted();
  });
  using _ = closing(server);
  const port = await listen(server);
  const dial = async (from: number, to: number) => {
    const all = new Promise<void>(resolve => {
      onAccepted = () => {
        if (accepted === to) resolve();
      };
    });
    const dialed = Array.from({ length: to - from }, (_, i) => {
      const sent = Buffer.alloc(1000 + from + i, String(i % 10)).toString();
      const client = net.connect(port, host);
      client.write(sent);
      return { client, sent };
    });
    await all;
    return dialed;
  };
  // macOS lets 128 connections wait for a server by default, and resets the others.
  const clients = [...(await dial(0, 100)), ...(await dial(100, 200))];
  const results = await Promise.all(
    clients.map(async ({ client, sent }) => {
      client.end();
      return (await text(client)) === sent;
    }),
  );
  expect(results.filter(Boolean)).toHaveLength(200);
  server.close();
  await once(server, "close");
});

test("fetch() that is aborted rejects with the reason, before and during the body", async () => {
  await using server = http.createServer((req, res) => {
    if (req.url === "/body") res.write("start");
  });
  const url = `http://${host}:${await listen(server)}`;

  const beforeAnswer = new AbortController();
  const reason = new Error("not needed");
  const arrived = once(server, "request");
  const pending = fetch(`${url}/silent`, { signal: beforeAnswer.signal });
  pending.catch(() => {});
  await arrived;
  beforeAnswer.abort(reason);
  expect(await pending.catch(error => error)).toBe(reason);

  const duringBody = new AbortController();
  const response = await fetch(`${url}/body`, { signal: duringBody.signal });
  const body = response.text();
  body.catch(() => {});
  duringBody.abort();
  expect(await body.catch(error => error.name)).toBe("AbortError");
  server.closeAllConnections();
});

test("a process ends by itself after an aborted fetch() and a destroyed request", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const http = require("node:http");
        const { once } = require("node:events");
        const server = http.createServer(() => {});
        server.listen(0, "127.0.0.1", async () => {
          const { port } = server.address();
          const controller = new AbortController();
          let arrived = once(server, "request");
          const fetched = fetch("http://127.0.0.1:" + port, { signal: controller.signal }).catch(error => console.log(error.name));
          await arrived;
          arrived = once(server, "request");
          const req = http.get({ port, host: "127.0.0.1" });
          const failed = once(req, "error");
          await arrived;
          controller.abort();
          req.destroy();
          await fetched;
          console.log((await failed)[0].code);
          server.close();
          server.closeAllConnections();
        });
        process.on("exit", () => console.log("exit"));
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe("AbortError\nECONNRESET\nexit\n");
  expect(exitCode).toBe(0);
});
