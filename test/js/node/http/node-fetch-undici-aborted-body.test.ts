import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import nodeFetch from "node-fetch";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo, Socket } from "node:net";
import path from "node:path";
import { finished, pipeline, Readable, Writable } from "node:stream";
import { promisify } from "node:util";
import { request } from "undici";

const clients = {
  "node-fetch": async (url: string, signal: AbortSignal) =>
    (await nodeFetch(url, { signal })).body as unknown as Readable,
  undici: async (url: string, signal: AbortSignal) => (await request(url, { signal })).body as unknown as Readable,
};

// Sends the start of a body and leaves it open.
async function startServer() {
  const sockets: Socket[] = [];
  const { promise: closed, resolve: close } = Promise.withResolvers<void>();
  const server = http.createServer((request, response) => {
    sockets.push(request.socket);
    request.socket.on("close", () => close());
    response.on("error", () => {});
    if (request.url === "/answer") return void response.end();
    response.write("first");
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    sockets,
    // The connection of the request is gone.
    closed,
    [Symbol.dispose]() {
      server.closeAllConnections();
      server.close();
    },
  };
}

describe.each(["node-fetch", "undici"] as const)("%s: a body whose request the program aborted", client => {
  const get = clients[client];

  test.each(["pipe", "resume"])("ends no process that hasn't listened for 'error', after %s()", async use => {
    using server = await startServer();
    using dir = tempDir("aborted-body", {
      "index.mjs": `
        import fs from "node:fs";
        import nodeFetch from "node-fetch";
        import { request } from "undici";
        const controller = new AbortController();
        const { signal } = controller;
        const { body } = await (process.argv[2] === "undici" ? request : nodeFetch)(process.argv[3], { signal });
        body.once("data", () => setImmediate(() => controller.abort()));
        body.on("close", () => console.log("closed", body.errored === signal.reason));
        if (process.argv[4] === "pipe") body.pipe(fs.createWriteStream("out"));
        else body.resume();
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.mjs", client, server.url, use],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("closed true\n");
    expect(exitCode).toBe(0);
    if (use === "pipe") expect(readFileSync(path.join(String(dir), "out"), "utf8")).toBe("first");
  });

  describe.each([
    ["no reason", undefined],
    ["an Error", new Error("mine")],
    ["a string", "mine"],
  ])("reports it, with %s", (_, reason) => {
    const ways: Record<string, (body: Readable, abort: () => void) => Promise<unknown>> = {
      "to a listener": async (body, abort) => {
        const { promise, resolve } = Promise.withResolvers();
        body.on("error", resolve).resume();
        abort();
        return promise;
      },
      "to a listener that comes behind abort()": async (body, abort) => {
        const { promise, resolve } = Promise.withResolvers();
        body.resume();
        abort();
        body.on("error", resolve);
        return promise;
      },
      "to pipeline()": async (body, abort) => {
        const { promise, resolve } = Promise.withResolvers();
        pipeline(body, new Writable({ write: (_chunk, _encoding, callback) => callback() }), resolve);
        abort();
        return promise;
      },
      "to finished()": async (body, abort) => {
        const isFinished = promisify(finished)(body);
        body.resume();
        abort();
        return isFinished.catch(error => error);
      },
      "to for await": async (body, abort) => {
        try {
          for await (const _ of body) abort();
        } catch (error) {
          return error;
        }
      },
      "to a reader of Readable.toWeb()": async (body, abort) => {
        const reader = Readable.toWeb(body).getReader();
        await reader.read();
        abort();
        return reader.read().catch(error => error);
      },
    };
    test.each(Object.keys(ways))("%s", async way => {
      using server = await startServer();
      const controller = new AbortController();
      const body = await get(server.url, controller.signal);
      const reported = await ways[way](body, () => controller.abort(reason));
      expect(reported).toBe(controller.signal.reason);
      if (reason === undefined) expect((reported as Error).name).toBe("AbortError");
      await server.closed;
    });
  });

  test("a connection that failed before the abort reports its own failure", async () => {
    using server = await startServer();
    const controller = new AbortController();
    const body = await get(server.url, controller.signal);
    server.sockets[0].destroy();
    await server.closed;
    // Answered behind the close, so the client has seen that too.
    await (await fetch(server.url + "answer")).text();
    controller.abort();
    const { promise, resolve } = Promise.withResolvers<NodeJS.ErrnoException>();
    body.on("error", resolve).resume();
    expect((await promise).code).toBe("ECONNRESET");
  });

  test("a timeout is reported as a timeout", async () => {
    using server = await startServer();
    const controller = new AbortController();
    const body = await get(server.url, controller.signal);
    const { promise, resolve } = Promise.withResolvers<Error>();
    body.on("error", resolve).once("data", () => {
      // The reason of an AbortSignal.timeout().
      controller.abort(new DOMException("The operation timed out.", "TimeoutError"));
    });
    const error = await promise;
    expect(error).toBe(controller.signal.reason);
    expect(error.name).toBe("TimeoutError");
  });
});

test("node-fetch reads the signal of its options once", async () => {
  using server = await startServer();
  const controller = new AbortController();
  let reads = 0;
  const { body } = await nodeFetch(server.url, {
    get signal() {
      reads++;
      return controller.signal;
    },
  });
  expect(reads).toBe(1);
  const { promise, resolve } = Promise.withResolvers();
  (body as unknown as Readable).on("error", resolve).resume();
  controller.abort();
  expect(await promise).toBe(controller.signal.reason);
});
