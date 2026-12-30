import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import path from "path";

const runtimePath = path.join(import.meta.dir, "..", "..", "..", "packages", "bun-lambda", "runtime.ts");

// The runtime only uses aws4fetch for outgoing WebSocket messages, which these
// tests never send, so a stub keeps the test offline.
const aws4fetchStub = `export class AwsClient {
  constructor() {}
  async fetch() {
    return new Response(null, { status: 200 });
  }
}
`;

test("lambda HTTP events cannot override the request authority", async () => {
  const runtimeSource = await Bun.file(runtimePath).text();

  using dir = tempDir("bun-lambda", {
    "runtime.ts": runtimeSource,
    "handler.ts": `export default {
  async fetch(request) {
    return new Response(request.url);
  },
};
`,
    "node_modules/aws4fetch/package.json": JSON.stringify({ name: "aws4fetch", version: "1.0.0", main: "index.js" }),
    "node_modules/aws4fetch/index.js": aws4fetchStub,
  });

  const events = [
    {
      requestId: "req-v2",
      event: {
        version: "2.0",
        requestContext: {
          requestId: "req-v2",
          domainName: "api.example.com",
          http: { method: "GET", path: "//attacker.example/reset" },
        },
        headers: { "Host": "evil.example", "X-Forwarded-Proto": "https" },
        isBase64Encoded: false,
      },
    },
    {
      requestId: "req-v1",
      event: {
        requestContext: {
          requestId: "req-v1",
          domainName: "api.example.com",
          httpMethod: "GET",
          path: "//attacker.example/reset",
        },
        headers: {},
        multiValueHeaders: { "Host": ["evil.example"], "X-Forwarded-Proto": ["https"] },
        isBase64Encoded: false,
      },
    },
  ];

  let nextInvocation = 0;
  const resolvers = new Map<string, (value: any) => void>();
  const responses = new Map<string, Promise<any>>();
  for (const { requestId } of events) {
    responses.set(requestId, new Promise(resolve => resolvers.set(requestId, resolve)));
  }

  using server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/2018-06-01/runtime/invocation/next") {
        if (nextInvocation >= events.length) {
          // No more events: a non-ok status makes the runtime exit cleanly.
          return new Response(null, { status: 500 });
        }
        const { requestId, event } = events[nextInvocation++];
        return new Response(JSON.stringify(event), {
          headers: {
            "Content-Type": "application/json",
            "Lambda-Runtime-Aws-Request-Id": requestId,
            "Lambda-Runtime-Trace-Id": "trace-id",
            "Lambda-Runtime-Invoked-Function-Arn": "arn:aws:lambda:us-east-1:123456789012:function:test",
            "Lambda-Runtime-Deadline-Ms": String(Date.now() + 60_000),
          },
        });
      }
      const match = url.pathname.match(/^\/2018-06-01\/runtime\/invocation\/([^/]+)\/response$/);
      if (match) {
        resolvers.get(match[1])?.(await req.json());
        return new Response(null, { status: 202 });
      }
      // Anything else (init/invocation errors) fails the assertions with useful context.
      const failure = { unexpected: url.pathname, body: await req.text() };
      for (const resolve of resolvers.values()) {
        resolve(failure);
      }
      return new Response(null, { status: 202 });
    },
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "runtime.ts"],
    cwd: String(dir),
    env: {
      ...bunEnv,
      AWS_LAMBDA_RUNTIME_API: `localhost:${server.port}`,
      _HANDLER: "handler.fetch",
      LAMBDA_TASK_ROOT: String(dir),
    },
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
  });

  const [v2Response, v1Response] = await Promise.all([responses.get("req-v2"), responses.get("req-v1")]);

  const decodeBody = (response: any): string =>
    response.isBase64Encoded ? Buffer.from(response.body, "base64").toString("utf8") : response.body;

  // Payload format v2: the path from the event must not be able to change the
  // origin, and the authority comes from requestContext.domainName.
  expect(v2Response.unexpected).toBeUndefined();
  const v2Url = new URL(decodeBody(v2Response));
  expect(v2Url.origin).toBe("https://api.example.com");
  expect(v2Url.pathname).toBe("//attacker.example/reset");

  // Payload format v1.
  expect(v1Response.unexpected).toBeUndefined();
  const v1Url = new URL(decodeBody(v1Response));
  expect(v1Url.origin).toBe("https://api.example.com");
  expect(v1Url.pathname).toBe("//attacker.example/reset");
});

// Serves `events` to runtime.ts through a mock Runtime API. Returns every post-back
// the runtime made, in order, and the lines it logged at the ERROR level for an invocation.
async function invoke(handler: string, events: unknown[], deadlineMs = Date.now() + 60_000) {
  using dir = tempDir("bun-lambda", {
    "runtime.ts": await Bun.file(runtimePath).text(),
    "handler.ts": handler,
    "node_modules/aws4fetch/package.json": JSON.stringify({ name: "aws4fetch", version: "1.0.0", main: "index.js" }),
    "node_modules/aws4fetch/index.js": aws4fetchStub,
  });

  let next = 0;
  const posts: { path: string; type: string | null; body: unknown }[] = [];
  using server = Bun.serve({
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname.replace("/2018-06-01/runtime/", "");
      if (path !== "invocation/next") {
        const type = req.headers.get("Lambda-Runtime-Function-Error-Type");
        posts.push({ path, type, body: type === null ? await req.text() : await req.json() });
        return new Response(null, { status: 202 });
      }
      if (next >= events.length) {
        // No more events: a non-ok status makes the runtime exit.
        return new Response(null, { status: 500 });
      }
      return new Response(JSON.stringify(events[next++]), {
        headers: {
          "Lambda-Runtime-Aws-Request-Id": `r${next}`,
          "Lambda-Runtime-Trace-Id": "trace-id",
          "Lambda-Runtime-Invoked-Function-Arn": "arn:aws:lambda:us-east-1:123456789012:function:test",
          "Lambda-Runtime-Deadline-Ms": String(deadlineMs),
        },
      });
    },
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "runtime.ts"],
    cwd: String(dir),
    env: {
      ...bunEnv,
      AWS_LAMBDA_RUNTIME_API: `localhost:${server.port}`,
      _HANDLER: "handler.fetch",
      LAMBDA_TASK_ROOT: String(dir),
    },
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  // The runtime logs each value on one line. Only the lines of an invocation carry a request ID.
  const errors = stdout.split("\n").filter(line => line.startsWith("ERROR RequestId: "));
  // The runtime logs to stdout only, so stderr shows an error that escaped it. The
  // runtime exits with 1 when the mock has no more events.
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 1 });
  return { posts, errors };
}

const sqs = { Records: [{ eventSource: "aws:sqs", body: "hi" }] };
const eventBridge = { version: "0", source: "aws.events", detail: {} };
const cognito = { version: "1", triggerSource: "PreSignUp_SignUp", request: {}, response: {} };
const httpContext = { requestId: "x", domainName: "api.example.com" };
const httpV2 = {
  version: "2.0",
  requestContext: { ...httpContext, http: { method: "GET", path: "/" } },
  headers: {},
  isBase64Encoded: false,
};
const httpV1 = {
  requestContext: { ...httpContext, httpMethod: "GET", path: "/" },
  headers: {},
  multiValueHeaders: {},
  isBase64Encoded: false,
};
const webSocketConnect = {
  requestContext: {
    ...httpContext,
    apiId: "a",
    connectionId: "c",
    stage: "prod",
    eventType: "CONNECT",
    identity: { sourceIp: "127.0.0.1" },
  },
  headers: {},
  multiValueHeaders: { Upgrade: ["websocket"] },
  isBase64Encoded: false,
};

const boom = `async fetch() { throw new Error("boom"); }`;
const text = `{ headers: { "Content-Type": "text/plain" } }`;
const succeeded = (id: string, body: unknown) => ({
  path: `invocation/${id}/response`,
  type: null,
  body: typeof body === "string" ? body : JSON.stringify(body),
});
// `frame` is the file that the reported stack must point at. The error that Lambda
// records must be the one that was thrown, not one that the runtime made afterwards.
const failed = (id: string, errorType: string, errorMessage: string, frame = "handler.ts") => ({
  path: `invocation/${id}/error`,
  type: "Bun.RequestError",
  body: { errorType, errorMessage, stackTrace: expect.arrayContaining([expect.stringContaining(frame)]) },
});
const http = (statusCode: number, body = "") =>
  body === ""
    ? { statusCode, headers: {}, isBase64Encoded: true, body }
    : { statusCode, headers: { "content-type": "text/plain" }, isBase64Encoded: false, body };

test.concurrent.each([
  [
    "SQS: a throw fails the invocation",
    `export default { ${boom} };`,
    [sqs],
    [failed("r1", "Error", "boom")],
    ["error: boom"],
  ],
  [
    "EventBridge: a throw fails the invocation",
    `export default { ${boom} };`,
    [eventBridge],
    [failed("r1", "Error", "boom")],
    ["error: boom"],
  ],
  [
    "Cognito: a thrown string fails the invocation",
    `export default function () { throw "boom"; }`,
    [cognito],
    [{ path: "invocation/r1/error", type: "Bun.RequestError", body: { errorType: "Error", errorMessage: `"boom"` } }],
    ['"boom"'],
  ],
  [
    "SQS: the runtime serves the next event after a throw",
    `let n = 0;
     export default { fetch() { if (n++ === 0) throw new TypeError("first"); return new Response('{"batchItemFailures":[]}'); } };`,
    [sqs, sqs],
    [failed("r1", "TypeError", "first"), succeeded("r2", '{"batchItemFailures":[]}')],
    ["TypeError: first"],
  ],
  [
    "SQS: a handler that returns nothing does not fail the invocation",
    `export default { async fetch() {} };`,
    [sqs],
    [succeeded("r1", "")],
    ["error: fetch() did not return a Response"],
  ],
  [
    "SQS: an error hook that throws fails the invocation with the error of the handler",
    `export default { ${boom}, async error() { throw new Error("hook"); } };`,
    [sqs],
    [failed("r1", "Error", "boom")],
    ["error: boom", "error: hook"],
  ],
  [
    "SQS: the Response of the error hook is the result",
    `export default { ${boom}, error(cause) { return new Response("handled " + cause.message); } };`,
    [sqs],
    [succeeded("r1", "handled boom")],
    ["error: boom"],
  ],
  [
    "SQS: an error hook that returns an error status fails the invocation",
    `export default { ${boom}, error() { return new Response("Internal Server Error", { status: 500 }); } };`,
    [sqs],
    [failed("r1", "Error", "boom")],
    ["error: boom"],
  ],
  [
    "SQS: an error hook that returns a redirect fails the invocation",
    `export default { ${boom}, error() { return new Response(null, { status: 302 }); } };`,
    [sqs],
    [failed("r1", "Error", "boom")],
    ["error: boom"],
  ],
  [
    "SQS: an error hook that does not return a Response fails the invocation",
    `export default { ${boom}, error() {} };`,
    [sqs],
    [failed("r1", "Error", "boom")],
    ["error: boom"],
  ],
  [
    "SQS: a throw behind server.fetch() fails the invocation",
    `export default {
       fetch(request, server) {
         if (new URL(request.url).pathname === "/inner") throw new Error("boom");
         return server.fetch(new Request("https://lambda/inner"));
       },
     };`,
    [sqs],
    [failed("r1", "Error", "boom")],
    ["error: boom"],
  ],
  [
    "SQS: a returned Response with an error status does not fail the invocation",
    `export default { fetch() { return new Response("bad", { status: 500 }); } };`,
    [sqs],
    [succeeded("r1", "bad")],
    [],
  ],
  [
    "HTTP v2: a throw is a 500 response",
    `export default { ${boom} };`,
    [httpV2],
    [succeeded("r1", http(500))],
    ["error: boom"],
  ],
  [
    "HTTP v1: a throw is a 500 response",
    `export default { ${boom} };`,
    [httpV1],
    [succeeded("r1", http(500))],
    ["error: boom"],
  ],
  [
    "HTTP v2: the Response of the error hook is the result",
    `export default { ${boom}, async error() { return new Response("handled", { status: 418, ...${text} }); } };`,
    [httpV2],
    [succeeded("r1", http(418, "handled"))],
    ["error: boom"],
  ],
  [
    "HTTP v2: the error hook is called on the exported object",
    `export default new (class {
       name = "app";
       async fetch() { throw new Error("boom"); }
       error(cause) { return new Response(this.name + " handled " + cause.message, ${text}); }
     })();`,
    [httpV2],
    [succeeded("r1", http(200, "app handled boom"))],
    ["error: boom"],
  ],
  [
    "HTTP v2: an error hook that does not return a Response is a 500 response",
    `export default { ${boom}, error() {} };`,
    [httpV2],
    [succeeded("r1", http(500))],
    ["error: boom"],
  ],
  [
    "HTTP v2: a handler that returns nothing is a 500 response",
    `export default { async fetch() {} };`,
    [httpV2],
    [succeeded("r1", http(500))],
    ["error: fetch() did not return a Response"],
  ],
  [
    "HTTP v2: an error hook that throws is a 500 response",
    `export default { ${boom}, async error() { throw new Error("hook"); } };`,
    [httpV2],
    [succeeded("r1", http(500))],
    ["error: boom", "error: hook"],
  ],
  [
    "HTTP v2: server.fetch() rejects when the handler throws",
    `export default {
       async fetch(request, server) {
         if (new URL(request.url).pathname === "/inner") throw new Error("boom");
         try {
           await server.fetch(new Request("https://lambda/inner"));
         } catch (cause) {
           return new Response("rejected " + cause.message, ${text});
         }
         return new Response("resolved", ${text});
       },
     };`,
    [httpV2],
    [succeeded("r1", http(200, "rejected boom"))],
    [],
  ],
  [
    "WebSocket: a throw in fetch() is a 500 response",
    `export default { fetch(request, server) { server.upgrade(request); throw new Error("boom"); }, websocket: { open() { throw new Error("open"); } } };`,
    [webSocketConnect],
    [succeeded("r1", http(500))],
    ["error: boom"],
  ],
  [
    "WebSocket: a throw in open() fails the invocation",
    `export default {
       fetch(request, server) { if (!server.upgrade(request)) return new Response(null, { status: 400 }); },
       websocket: { open() { throw new Error("open"); } },
     };`,
    [webSocketConnect],
    [failed("r1", "Error", "open")],
    ["error: open"],
  ],
])("lambda %s", async (_, handler, events, posts, errors) => {
  const result = await invoke(handler, events);
  expect(result.posts).toEqual(posts);
  expect(result.errors).toEqual(errors.map(message => expect.stringContaining(message)));
});

test.concurrent("lambda SQS: an error hook that is still pending at the deadline does not hide the error", async () => {
  // A deadline in the past gives the invocation the minimum of 1 ms. The handler throws before that.
  const { posts, errors } = await invoke(
    `export default { ${boom}, error() { return new Promise(() => {}); } };`,
    [sqs],
    1,
  );
  expect(posts).toEqual([
    {
      path: "invocation/r1/error",
      type: "Bun.TimeoutError",
      body: { errorType: "Error", errorMessage: `"Function timed out"` },
    },
  ]);
  expect(errors).toEqual([expect.stringContaining("error: boom"), expect.stringContaining("Function timed out")]);
});
