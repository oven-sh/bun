import { Blob, resolveObjectURL } from "buffer";
import { expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";
import { URL } from "url";

// https://github.com/nodejs/node/blob/2eff28fb7a93d3f672f80b582f664a7c701569fb/lib/internal/blob.js#L441
// https://nodejs.org/api/buffer.html#bufferresolveobjecturlid
// https://github.com/nodejs/node/blob/2eff28fb7a93d3f672f80b582f664a7c701569fb/test/parallel/test-blob-createobjecturl.js#L35
test("buffer.resolveObjectURL", async () => {
  const blob = new Blob(["hello"]);
  const id = URL.createObjectURL(blob);
  expect(id).toBeString();
  const otherBlob = resolveObjectURL(id)!;
  expect(otherBlob).toBeInstanceOf(Blob);
  expect(otherBlob.constructor).toStrictEqual(Blob);
  expect(otherBlob.size).toStrictEqual(5);
  expect(await otherBlob.text()).toStrictEqual("hello");
  URL.revokeObjectURL(id);

  // should do nothing
  URL.revokeObjectURL(id);

  expect(resolveObjectURL(id)).toBeUndefined();
});

test("buffer.resolveObjectURL empty blob", async () => {
  const blob = new Blob();
  const id = URL.createObjectURL(blob);
  expect(
    resolveObjectURL(
      id.slice(0, id.length - 1) + String.fromCharCode(id.slice(id.length - 1, id.length).charCodeAt(0) + 1),
    ),
  ).toBeUndefined();
  URL.revokeObjectURL(id);
  expect(await blob.text()).toBe("");
});

test("buffer.resolveObjectURL args", async () => {
  // @ts-expect-error
  expect(resolveObjectURL()).toBeUndefined();
  // @ts-expect-error
  expect(resolveObjectURL(1)).toBeUndefined();
  expect(resolveObjectURL("foo")).toBeUndefined();
  const blob = new Blob(["hello"]);
  const id = URL.createObjectURL(blob);
  expect(
    resolveObjectURL(
      id.slice(0, id.length - 1) + String.fromCharCode(id.slice(id.length - 1, id.length).charCodeAt(0) + 1),
    ),
  ).toBeUndefined();
  URL.revokeObjectURL(id);
});

test("buffer.resolveObjectURL in a Worker returns a writable S3 file", async () => {
  const uploads: string[] = [];
  using server = Bun.serve({
    port: 0,
    async fetch(req) {
      uploads.push(`${req.method} ${new URL(req.url).pathname} ${await req.text()}`);
      return new Response();
    },
  });
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      const options = { accessKeyId: "a", secretAccessKey: "b", bucket: "bucket", endpoint: "${server.url}" };
      const worker = new Worker(URL.createObjectURL(new Blob([\`onmessage = async ({ data }) => {
        const writer = require("node:buffer").resolveObjectURL(data).writer();
        writer.write("hello");
        postMessage(await writer.end());
      };\`])));
      worker.onmessage = ({ data }) => {
        console.log(data);
        worker.terminate();
      };
      worker.postMessage(URL.createObjectURL(Bun.s3.file("key", options)));
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, uploads }).toEqual({ stdout: "5\n", stderr: "", uploads: ["PUT /bucket/key hello"] });
  expect(exitCode).toBe(0);
});

test("buffer.resolveObjectURL is not a constructor", () => {
  expect(() => Reflect.construct(resolveObjectURL, ["foo"])).toThrow(TypeError);
});
