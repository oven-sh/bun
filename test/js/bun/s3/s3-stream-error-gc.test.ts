import { expect, test } from "bun:test";
import { bunEnv, bunExe, normalizeBunSnapshot, tempDir } from "harness";
import { join } from "node:path";

test.concurrent("collecting file blobs with Buffer paths does not crash during GC sweep", async () => {
  // The S3/file blob store keeps the pinned path buffer until the wrapper is
  // finalized inside the GC sweep; releasing the pin must not reach
  // JSCell::classInfo() there (validateIsNotSweeping assert in debug builds).
  const fixture = `
    const enc = new TextEncoder();
    for (let i = 0; i < 50; i++) {
      new Bun.S3Client({}).file(Buffer.from("key-" + i));
      new Bun.S3Client({}).file(new DataView(enc.encode("dv-key-" + i).buffer));
      new Bun.S3Client({}).file(enc.encode("uint8-key-" + i));
      Bun.file(Buffer.from("/tmp/buffer-path-" + i));
      Bun.file(enc.encode("/tmp/uint8-path-" + i));
      Bun.file(enc.encode("/tmp/enc-path-" + i).buffer);
      Bun.gc(true);
    }
    console.log("ok");
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", fixture],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect({
    stdout: normalizeBunSnapshot(stdout),
    stderr: normalizeBunSnapshot(stderr),
    exitCode,
  }).toMatchInlineSnapshot(`
    {
      "exitCode": 0,
      "stderr": "",
      "stdout": "ok",
    }
  `);
});

test("S3 stream error parked before consumption survives GC", async () => {
  const fixture = `
    const stream = Bun.S3Client.file("some-key").stream();
    Bun.gc(true);
    const decoys = [];
    for (let i = 0; i < 100; i++) decoys.push(new TypeError("decoy " + i));
    let err = null;
    try {
      await stream.text();
    } catch (e) {
      err = e;
    }
    if (err === null) throw new Error("expected rejection");
    if (String(err.message).includes("decoy")) throw new Error("rejected with a recycled object: " + err);
    console.log(err.code);
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", fixture],
    env: {
      ...bunEnv,
      S3_ACCESS_KEY_ID: undefined,
      S3_SECRET_ACCESS_KEY: undefined,
      S3_REGION: undefined,
      S3_ENDPOINT: undefined,
      S3_BUCKET: undefined,
      S3_SESSION_TOKEN: undefined,
      AWS_ACCESS_KEY_ID: undefined,
      AWS_SECRET_ACCESS_KEY: undefined,
      AWS_REGION: undefined,
      AWS_ENDPOINT: undefined,
      AWS_BUCKET: undefined,
      AWS_SESSION_TOKEN: undefined,
    },
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect({
    stdout: normalizeBunSnapshot(stdout),
    stderr: normalizeBunSnapshot(stderr),
    exitCode,
  }).toMatchInlineSnapshot(`
    {
      "exitCode": 0,
      "stderr": "",
      "stdout": "ERR_S3_MISSING_CREDENTIALS",
    }
  `);
});

// Runs a fixture of this directory in a scratch directory, with no S3 credentials and no proxy in the environment.
async function runFixture(fixture: string, ...args: string[]) {
  using dir = tempDir("s3-stream-error", {});
  await using proc = Bun.spawn({
    cmd: [bunExe(), join(import.meta.dir, fixture), ...args],
    env: {
      ...bunEnv,
      S3_ACCESS_KEY_ID: undefined,
      S3_SECRET_ACCESS_KEY: undefined,
      S3_REGION: undefined,
      S3_ENDPOINT: undefined,
      S3_BUCKET: undefined,
      S3_SESSION_TOKEN: undefined,
      AWS_ACCESS_KEY_ID: undefined,
      AWS_SECRET_ACCESS_KEY: undefined,
      AWS_REGION: undefined,
      AWS_ENDPOINT: undefined,
      AWS_BUCKET: undefined,
      AWS_SESSION_TOKEN: undefined,
      // An inherited proxy would hijack the requests to the stub servers.
      HTTP_PROXY: undefined,
      HTTPS_PROXY: undefined,
      http_proxy: undefined,
      https_proxy: undefined,
    },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

// An S3 stream whose download failed before anything read it holds the failure. It used to read
// as a complete, empty object: a late reader saw a clean end, a copy stored an empty object, an
// upload went out as a complete POST with no body, and Bun.serve answered an empty 200.
const runStoredErrorFixture = (mode: "stored" | "download") => runFixture("s3-stream-stored-error-fixture.ts", mode);

test.concurrent("S3 stream that failed before anything read it rejects every consumer and sink", async () => {
  const { stdout, stderr, exitCode } = await runStoredErrorFixture("stored");
  const rejected = "rejected ERR_S3_MISSING_CREDENTIALS";
  // fetch() resolves a 500 response for an upload to S3 that failed, whatever the failure is.
  const failedUpload = "resolved 500 UnknownError";
  const streamOfFetch = "fetch('s3://', { method: 'PUT', body: stream })";

  expect(stderr).toBe("");
  expect(JSON.parse(stdout)).toEqual({
    "for await": rejected,
    "getReader().read()": rejected,
    "pipeTo()": rejected,
    "tee()": rejected,
    "new Response(stream).bytes()": rejected,
    "new Response(stream).blob()": rejected,
    "Bun.write(path, new Response(stream))": rejected,
    "client.write(key, new Response(stream))": rejected,
    "Bun.write(s3file, new Response(stream))": rejected,
    // The first copy ends the stream with its failure, so nothing takes the stream again.
    "client.write(key, stream), twice": [rejected, "rejected ERR_BODY_ALREADY_USED"],
    "client.file(key).write(stream), twice": [rejected, "rejected ERR_BODY_ALREADY_USED"],
    "Bun.write(s3file, stream), twice": [rejected, "rejected ERR_BODY_ALREADY_USED"],
    [`${streamOfFetch}, twice`]: [failedUpload, "rejected TypeError"],
    // A stream that was started fails in the same way, and ends locked too.
    "client.write(key, stream), after getReader().releaseLock()": [rejected, "locked"],
    "client.file(key).write(stream), after getReader().releaseLock()": [rejected, "locked"],
    "Bun.write(s3file, stream), after getReader().releaseLock()": [rejected, "locked"],
    [`${streamOfFetch}, after getReader().releaseLock()`]: [failedUpload, "locked"],
    // A stream that an option getter locked is refused, and the failure stays with the getter's reader.
    "client.write(key, stream), an option getter takes a reader": ["rejected ERR_BODY_ALREADY_USED", rejected],
    "client.file(key).write(stream), an option getter takes a reader": ["rejected ERR_INVALID_STATE", rejected],
    "Bun.write(s3file, stream), an option getter takes a reader": ["rejected ERR_INVALID_STATE", rejected],
    [`${streamOfFetch}, an option getter takes a reader`]: [failedUpload, rejected],
    "fetch('s3://', { method: 'PUT', body: s3file })": failedUpload,
    "requests the bucket got": [],
    "fetch(url, { method: 'POST', body: stream })": rejected,
    "complete requests the receiver got": 0,
    "Bun.serve: return new Response(stream)": "500 error() got ERR_S3_MISSING_CREDENTIALS",
  });
  expect(exitCode).toBe(0);
});

test.concurrent("S3 stream read only after its download failed on the wire rejects with the failure", async () => {
  const { stdout, stderr, exitCode } = await runStoredErrorFixture("download");

  expect(stderr).toBe("");
  expect(JSON.parse(stdout)).toEqual({
    cut: "rejected ConnectionClosed",
    missing: "rejected NoSuchKey",
    denied: "rejected AccessDenied",
  });
  expect(exitCode).toBe(0);
});

// fetch("s3://", { body: stream }) reports the upload on the promise it returns, and only there.
// A failed upload also rejected a second promise, which no script could reach: an unhandled
// rejection beside the 500 response. The child has no unhandledRejection listener, so such a
// rejection is in stderr and in the exit code.
test.concurrent("fetch(s3://) with a stream body reports a failed upload once", async () => {
  const { stdout, stderr, exitCode } = await runFixture("s3-fetch-stream-failure-fixture.ts");
  const refused = "resolved 500 NoSuchBucket";
  // The stream's own error has no place in the response.
  const streamFailed = "resolved 500 UnknownError";

  expect({ ...JSON.parse(stdout || "{}"), stderr, exitCode }).toEqual({
    results: {
      "the upload succeeds": "resolved 200",
      "the bucket does not exist": refused,
      "the secret key is wrong": "resolved 500 SignatureDoesNotMatch",
      "no credentials for the destination": "resolved 500 ERR_S3_MISSING_CREDENTIALS",
      "POST": refused,
      "Bun.fetch": refused,
      "FetchSession#fetch": refused,
      "a Request as the input": refused,
      "controller.error(error) in start()": streamFailed,
      "controller.error(error) in the first pull()": streamFailed,
      "controller.error(error) after a chunk": streamFailed,
      "controller.error() without an error": streamFailed,
      "a direct stream, pull() throws": streamFailed,
      "an async generator throws": streamFailed,
      "the stream of a file that does not exist": streamFailed,
      "an S3 file whose key does not exist": streamFailed,
      "an s3 getter cancels the stream": streamFailed,
      "an s3 getter reads the stream": streamFailed,
      "an s3 getter locks the stream": streamFailed,
      "a headers getter cancels the stream": streamFailed,
      "a headers getter reads the stream": streamFailed,
      "a headers getter locks the stream": streamFailed,
      "a getter inside s3 cancels the stream": streamFailed,
      "a getter inside s3 reads the stream": streamFailed,
      "a getter inside s3 locks the stream": streamFailed,
    },
    requests: [
      "PUT /bucket/stored 200",
      "PUT /no-such-bucket/key NoSuchBucket",
      "PUT /bucket/key SignatureDoesNotMatch",
      "PUT /no-such-bucket/key NoSuchBucket",
      "PUT /no-such-bucket/key NoSuchBucket",
      "PUT /no-such-bucket/key NoSuchBucket",
      "PUT /no-such-bucket/key NoSuchBucket",
      "GET /bucket/missing NoSuchKey",
    ],
    stderr: "",
    exitCode: 0,
  });
});
