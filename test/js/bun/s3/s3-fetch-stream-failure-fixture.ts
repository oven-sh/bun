// Fixture for s3-stream-error-gc.test.ts. fetch() of a stream body to an s3:// URL reports a failed
// upload once: it resolves a 500 response. It used to reject a second promise too, which no script
// could reach.
//
// Run it with no S3 credentials and no proxy in the environment, in a scratch directory. There is
// no `unhandledRejection` listener: a rejection that nothing handles is in stderr and in the exit code.
import path from "node:path";
import { serve } from "s3-server";

const server = serve({ buckets: ["bucket"] });
const s3 = { ...server.clientOptions(), retry: 0 };

const hello = () =>
  new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("hello"));
      controller.close();
    },
  });

const put = (key: string, body: BodyInit, options: object = s3) =>
  fetch(`s3://${key}`, { method: "PUT", body, s3: options });

// A few turns of the event loop are enough for a fetch that settles without I/O. One that is
// still pending after them never settles.
async function outcome(upload: Promise<Response>, withoutIO = false) {
  let result = "pending";
  const settled = upload
    .then(
      response => `resolved ${response.status} ${response.statusText}`.trimEnd(),
      error => `rejected ${error?.code ?? error?.name}`,
    )
    .then(value => (result = value));
  if (!withoutIO) return settled;
  for (let turn = 0; turn < 10 && result === "pending"; turn++) {
    await new Promise(resolve => setImmediate(resolve));
  }
  return result;
}

const results: Record<string, string> = {};

results["the upload succeeds"] = await outcome(put("bucket/stored", hello()));

// S3 refuses the upload, or it cannot be signed.
results["the bucket does not exist"] = await outcome(put("no-such-bucket/key", hello()));
results["the secret key is wrong"] = await outcome(put("bucket/key", hello(), { ...s3, secretAccessKey: "wrong" }));
results["no credentials for the destination"] = await outcome(put("bucket/key", hello(), { endpoint: s3.endpoint }));

// The same refusal through the other ways to call fetch().
const missing = "s3://no-such-bucket/key";
const calls: Record<string, () => Promise<Response>> = {
  "POST": () => fetch(missing, { method: "POST", body: hello(), s3 }),
  "Bun.fetch": () => Bun.fetch(missing, { method: "PUT", body: hello(), s3 }),
  "FetchSession#fetch": () => new Bun.FetchSession().fetch(missing, { method: "PUT", body: hello(), s3 }),
  "a Request as the input": () => fetch(new Request(missing, { method: "PUT", body: hello() }), { s3 }),
};
for (const [name, call] of Object.entries(calls)) results[name] = await outcome(call());

// The body stream fails.
const streams: Record<string, (error: Error) => BodyInit> = {
  "controller.error(error) in start()": error => new ReadableStream({ start: controller => controller.error(error) }),
  "controller.error(error) in the first pull()": error =>
    new ReadableStream({ pull: controller => controller.error(error) }),
  "controller.error(error) after a chunk": error => {
    let pulls = 0;
    return new ReadableStream({
      pull(controller) {
        if (pulls++ === 0) controller.enqueue(new Uint8Array(1024));
        else controller.error(error);
      },
    });
  },
  "controller.error() without an error": () => new ReadableStream({ pull: controller => controller.error() }),
  "a direct stream, pull() throws": error =>
    new ReadableStream({
      type: "direct",
      pull() {
        throw error;
      },
    } as any),
  "an async generator throws": error =>
    async function* () {
      yield "hello";
      throw error;
    } as any,
  "the stream of a file that does not exist": () => Bun.file(path.resolve("missing.bin")).stream(),
  "an S3 file whose key does not exist": () => new Bun.S3Client({ ...s3, bucket: "bucket" }).file("missing"),
};
for (const [name, stream] of Object.entries(streams)) {
  results[name] = await outcome(put("bucket/key", stream(new Error(name))));
}

// fetch() checks the body stream before it reads its options, and a getter there can use the
// stream. The upload refuses such a stream and sends nothing, so the fetch settles inside the
// call. It used to stay pending for a stream that was read or cancelled.
const uses: Record<string, (stream: ReadableStream) => unknown> = {
  "cancels": stream => stream.cancel(),
  "reads": stream => stream.getReader().read(),
  "locks": stream => stream.getReader(),
};
const getters: Record<string, (body: ReadableStream, use: () => void) => BunFetchRequestInit> = {
  "an s3 getter": (body, use) => ({
    method: "PUT",
    body,
    get s3() {
      use();
      return s3;
    },
  }),
  "a headers getter": (body, use) => ({
    method: "PUT",
    body,
    s3,
    get headers() {
      use();
      return {};
    },
  }),
  "a getter inside s3": (body, use) => ({
    method: "PUT",
    body,
    s3: {
      ...s3,
      get accessKeyId() {
        use();
        return s3.accessKeyId;
      },
    },
  }),
};
for (const [where, init] of Object.entries(getters)) {
  for (const [what, use] of Object.entries(uses)) {
    const stream = hello();
    let used = false;
    const upload = fetch(
      "s3://bucket/key",
      init(stream, () => {
        if (!used) use(stream);
        used = true;
      }),
    );
    results[`${where} ${what} the stream`] = await outcome(upload, true);
  }
}

// Waits for requests in flight, so a request that went out is counted.
await server.stop();
// A stream that failed or was refused must not be stored as an object.
const requests = server.requests.map(
  request => `${request.method} /${request.bucket}/${request.key} ${request.errorCode ?? request.status}`,
);
console.log(JSON.stringify({ results, requests }, null, 2));
