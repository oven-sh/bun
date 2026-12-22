import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";

// Each runs in a process of its own, which lists its unhandled rejections.
async function upload(body: string, status = 200) {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      process.on("unhandledRejection", error => console.log("unhandled:", error?.message));
      const lines = [];
      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        async fetch(request) {
          const query = new URL(request.url).searchParams;
          await request.bytes();
          lines.push(query.has("uploads") ? "create" : query.has("partNumber") ? "part" : request.method);
          if (${status} !== 200) return new Response("<Error><Code>AccessDenied</Code><Message>no</Message></Error>", { status: ${status} });
          if (query.has("uploads")) return new Response("<InitiateMultipartUploadResult><UploadId>id</UploadId></InitiateMultipartUploadResult>");
          return new Response(null, { headers: { ETag: "etag" } });
        },
      });
      const part = new Uint8Array(5 * 1024 * 1024);
      const boom = new Error("boom");
      const s3 = { endpoint: server.url.origin, accessKeyId: "key", secretAccessKey: "secret", retry: 0 };
      await fetch("s3://bucket/key", { method: "PUT", body: ${body}, s3 }).then(
        async response => console.log(response.status, response.statusText, await response.text()),
        error => console.log("rejects:", error === boom ? "with the error of the stream" : error.message),
      );
      // A request that is out is answered before this one.
      await new Bun.S3Client({ ...s3, bucket: "bucket" }).exists("key").catch(() => {});
      // The abort goes out behind the answer to the part.
      while (lines.includes("part") && !lines.includes("DELETE")) await Bun.sleep(1);
      console.log(lines.filter(line => line !== "HEAD").join());
      await server.stop(true);
      `,
    ],
    env: { ...bunEnv, HTTP_PROXY: undefined, http_proxy: undefined },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  return stdout.trimEnd().split("\n");
}

const oneChunk = `new ReadableStream({ start(it) { it.enqueue("new"); it.close(); } })`;

test.concurrent("a store that refuses the upload of a stream is heard once", async () => {
  expect(await upload(oneChunk, 403)).toEqual(["500 AccessDenied no", "PUT"]);
});

test.concurrent("a store that takes it answers 200", async () => {
  expect(await upload(oneChunk)).toEqual(["200  ", "PUT"]);
});

describe("fetch() rejects with the error of a stream that fails, and stores nothing:", () => {
  test.concurrent.each([
    ["at once", `new ReadableStream({ start(it) { it.error(boom); } })`, ""],
    [
      "behind a chunk",
      `new ReadableStream({ n: 0, async pull(it) { if (this.n++) throw boom; it.enqueue("new"); } })`,
      "",
    ],
    [
      "in a direct stream",
      `new ReadableStream({ type: "direct", async pull(it) { it.write("new"); await 1; throw boom; } })`,
      "",
    ],
    ["with close(error)", `new ReadableStream({ type: "direct", pull(it) { it.write("new"); it.close(boom); } })`, ""],
    ["in a generator", `(async function* () { yield "new"; throw boom; })()`, ""],
  ])("%s", async (_, body, requests) => {
    expect(await upload(body)).toEqual(["rejects: with the error of the stream", requests].filter(Boolean));
  });

  test.concurrent("behind a part", async () => {
    const body = `new ReadableStream({
      n: 0,
      async pull(it) {
        if (this.n++ === 0) return it.enqueue(part);
        while (!lines.includes("part")) await Bun.sleep(1);
        throw boom;
      },
    })`;
    expect(await upload(body)).toEqual(["rejects: with the error of the stream", "create,part,DELETE"]);
  });

  test.concurrent("with undefined", async () => {
    const body = `new ReadableStream({ start(it) { it.error(undefined); } })`;
    expect(await upload(body)).toEqual(["rejects: ReadableStream ended with an error"]);
  });
});

test.concurrent("fetch() rejects if a getter of its options cancels the stream", async () => {
  const body = `(() => {
    const stream = new ReadableStream();
    Object.defineProperty(s3, "region", { get: () => void stream.cancel() });
    return stream;
  })()`;
  expect(await upload(body)).toEqual(["rejects: ReadableStream is already disturbed"]);
});

// The body of a request that Bun.serve gets, handed on to the store.
test.concurrent.each([
  ["in front of the first part", 1024 * 1024, ""],
  ["behind a part", 12 * 1024 * 1024, "create,part,DELETE"],
])("fetch() rejects once when the client whose body it uploads leaves %s", async (_, size, requests) => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      const { connect } = require("node:net");
      process.on("unhandledRejection", error => console.log("unhandled:", error?.message));
      const lines = [];
      const partArrived = Promise.withResolvers();
      const aborted = Promise.withResolvers();
      const store = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        async fetch(request) {
          const query = new URL(request.url).searchParams;
          await request.bytes();
          lines.push(query.has("uploads") ? "create" : query.has("partNumber") ? "part" : request.method);
          if (query.has("uploads")) return new Response("<InitiateMultipartUploadResult><UploadId>id</UploadId></InitiateMultipartUploadResult>");
          if (query.has("partNumber")) partArrived.resolve();
          if (request.method === "DELETE") aborted.resolve();
          return new Response(null, { headers: { ETag: "etag" } });
        },
      });
      const s3 = { endpoint: store.url.origin, accessKeyId: "key", secretAccessKey: "secret", retry: 0 };
      const started = Promise.withResolvers();
      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch(request) {
          if (request.method === "GET") return new Response("still here");
          const uploaded = fetch("s3://bucket/key", { method: "PUT", body: request.body, s3 });
          started.resolve({ uploaded });
          return uploaded;
        },
      });
      const client = connect(server.port, "127.0.0.1");
      client.write("PUT / HTTP/1.1\\r\\nHost: a\\r\\nContent-Length: ${size}\\r\\n\\r\\n");
      client.write(Buffer.alloc(${size} / 2));
      const { uploaded } = await started.promise;
      if (${size} > 10 * 1024 * 1024) await partArrived.promise;
      client.destroy();
      await uploaded.then(
        response => console.log("answers", response.status),
        error => console.log("rejects:", error.name),
      );
      if (lines.includes("part")) await aborted.promise;
      console.log(await (await fetch(server.url)).text());
      console.log(lines.join());
      process.exit();
      `,
    ],
    env: { ...bunEnv, HTTP_PROXY: undefined, http_proxy: undefined },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect({ stdout, exitCode }).toEqual({ stdout: `rejects: AbortError\nstill here\n${requests}\n`, exitCode: 0 });
});
