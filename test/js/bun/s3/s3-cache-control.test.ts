import { S3Client, type S3Options } from "bun";
import { describe, expect, it } from "bun:test";
import { tempDir } from "harness";
import { createHash, createHmac } from "node:crypto";
import path from "node:path";

const credentials = {
  accessKeyId: "test-access-key",
  secretAccessKey: "test-secret-key",
  region: "us-east-1",
  bucket: "bucket",
} satisfies S3Options;

const cacheControl = "public, max-age=31536000, immutable";

type Kind =
  | "PutObject"
  | "CreateMultipartUpload"
  | "UploadPart"
  | "CompleteMultipartUpload"
  | "ListObjectsV2"
  | "GetObject"
  | "HeadObject"
  | "DeleteObject";

type Recorded = { kind: Kind; method: string; pathname: string; search: string; headers: Record<string, string> };

function kindOf(method: string, query: URLSearchParams): Kind {
  if (method === "POST") return query.has("uploads") ? "CreateMultipartUpload" : "CompleteMultipartUpload";
  if (method === "PUT") return query.has("partNumber") ? "UploadPart" : "PutObject";
  if (method === "GET") return query.has("list-type") ? "ListObjectsV2" : "GetObject";
  return method === "HEAD" ? "HeadObject" : "DeleteObject";
}

const xml = (body: string) => new Response(body, { headers: { "Content-Type": "application/xml" } });

/** An S3 endpoint that records each request and gives the answer that the client needs to continue. */
function recordingEndpoint() {
  const requests: Recorded[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      await req.arrayBuffer();
      const kind = kindOf(req.method, url.searchParams);
      requests.push({
        kind,
        method: req.method,
        pathname: url.pathname,
        search: url.search,
        headers: req.headers.toJSON(),
      });
      switch (kind) {
        case "CreateMultipartUpload":
          return xml("<InitiateMultipartUploadResult><UploadId>upload-1</UploadId></InitiateMultipartUploadResult>");
        case "CompleteMultipartUpload":
          return xml('<CompleteMultipartUploadResult><ETag>"etag"</ETag></CompleteMultipartUploadResult>');
        case "ListObjectsV2":
          return xml("<ListBucketResult><Name>bucket</Name><KeyCount>0</KeyCount></ListBucketResult>");
        case "DeleteObject":
          return new Response(null, { status: 204 });
        case "GetObject":
        case "HeadObject":
          return new Response("stored", { headers: { "Content-Type": "text/plain", ETag: '"etag"' } });
        default:
          return new Response("", { headers: { ETag: '"etag"' } });
      }
    },
  });
  return {
    requests,
    options: { ...credentials, endpoint: server.url.href } satisfies S3Options,
    /** The kind of each request, with the Cache-Control header that it carries. */
    sent: () => requests.map(request => [request.kind, request.headers["cache-control"] ?? null]),
    [Symbol.dispose]: () => void server.stop(true),
  };
}

/** The signature that SigV4 gives the recorded request, from the headers that its Authorization header names. */
function expectedSignature(request: Recorded) {
  const authorization = request.headers["authorization"];
  const signedHeaders = /SignedHeaders=([^,]+)/.exec(authorization)![1];
  const amzDate = request.headers["x-amz-date"];
  const day = amzDate.slice(0, 8);
  const canonicalRequest = [
    request.method,
    request.pathname,
    request.search.slice(1),
    // SigV4 signs a value with each run of whitespace as one space.
    ...signedHeaders.split(";").map(name => `${name}:${request.headers[name].trim().replace(/[ \t]+/g, " ")}`),
    "",
    signedHeaders,
    request.headers["x-amz-content-sha256"],
  ].join("\n");
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    `${day}/${credentials.region}/s3/aws4_request`,
    createHash("sha256").update(canonicalRequest).digest("hex"),
  ].join("\n");
  const hmac = (key: string | Buffer, data: string) => createHmac("sha256", key).update(data).digest();
  const signingKey = hmac(
    hmac(hmac(hmac("AWS4" + credentials.secretAccessKey, day), credentials.region), "s3"),
    "aws4_request",
  );
  return {
    signedHeaders,
    signature: /Signature=([0-9a-f]+)/.exec(authorization)![1],
    expected: hmac(signingKey, stringToSign).toString("hex"),
  };
}

/** A Response whose body the upload has to read as a stream. */
function streamed(data: string | Uint8Array) {
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(typeof data === "string" ? new TextEncoder().encode(data) : data);
        controller.close();
      },
    }),
  );
}

/** The rejected calls before this one sent nothing: the endpoint sees only the upload that this function makes. */
async function expectNoRequestBefore(endpoint: ReturnType<typeof recordingEndpoint>, client: S3Client) {
  await client.write("sentinel", "data");
  expect(endpoint.requests.map(request => [request.kind, request.pathname])).toEqual([
    ["PutObject", "/bucket/sentinel"],
  ]);
}

async function writeWith(writer: Bun.NetworkSink, data: string | Uint8Array) {
  writer.write(data);
  await writer.end();
}

describe.concurrent("s3 - cacheControl", () => {
  describe("an upload sends the option of the call", () => {
    // `options` holds the credentials and the endpoint. `headers` holds the options of the upload.
    const uploads: Record<string, (options: S3Options, headers: S3Options, dir: string) => Promise<unknown>> = {
      "S3File.write(string, options)": (options, headers) => new S3Client(options).file("key").write("data", headers),
      "S3File.write(empty string, options)": (options, headers) => new S3Client(options).file("key").write("", headers),
      "S3File.write(Blob, options)": (options, headers) =>
        new S3Client(options).file("key").write(new Blob(["data"]), headers),
      "S3File.write(Bun.file(path), options)": (options, headers, dir) =>
        new S3Client(options).file("key").write(Bun.file(path.join(dir, "source.txt")), headers),
      "S3File.write(Response, options)": (options, headers) =>
        new S3Client(options).file("key").write(new Response("data"), headers),
      "S3File.write(Response of a stream, options)": (options, headers) =>
        new S3Client(options).file("key").write(streamed("data"), headers),
      "S3File.writer(options)": (options, headers) =>
        writeWith(new S3Client(options).file("key").writer(headers), "data"),
      "S3Client#write(key, data, options)": (options, headers) => new S3Client(options).write("key", "data", headers),
      "S3Client.write(key, data, options)": (options, headers) =>
        S3Client.write("key", "data", { ...options, ...headers }),
      "Bun.write(S3File, data, options)": (options, headers) =>
        Bun.write(new S3Client(options).file("key"), "data", headers as any),
      "Bun.write(s3 url, data, options)": (options, headers) =>
        Bun.write("s3://bucket/key", "data", { ...options, ...headers } as any),
      "Bun.write(S3File, Archive, options)": (options, headers) =>
        Bun.write(new S3Client(options).file("key.tar"), new Bun.Archive({ "a.txt": "data" }), headers as any),
      "fetch(s3 url, { method: 'PUT', body: string, s3 })": (options, headers) =>
        fetch("s3://bucket/key", { method: "PUT", body: "data", s3: { ...options, ...headers } }),
      "fetch(s3 url, { method: 'PUT', body: stream, s3 })": (options, headers) =>
        fetch("s3://bucket/key", {
          method: "PUT",
          body: async function* () {
            yield "data";
          } as any,
          s3: { ...options, ...headers },
        }),
    };

    const others = {
      type: "application/x-test",
      contentDisposition: "inline",
      contentEncoding: "identity",
      acl: "public-read",
      storageClass: "STANDARD_IA",
      requestPayer: true,
    } satisfies S3Options;
    const otherHeaders: Record<string, string> = {
      "content-type": "application/x-test",
      "content-disposition": "inline",
      "content-encoding": "identity",
      "x-amz-acl": "public-read",
      "x-amz-storage-class": "STANDARD_IA",
      "x-amz-request-payer": "requester",
    };
    // The headers that an entry point does not send for the options of the call.
    const notSent: Record<string, string[]> = {
      "S3File.writer(options)": ["x-amz-acl"],
      "Bun.write(S3File, data, options)": ["content-type"],
      "Bun.write(s3 url, data, options)": ["content-type"],
      "Bun.write(S3File, Archive, options)": ["content-type"],
      "fetch(s3 url, { method: 'PUT', body: string, s3 })": Object.keys(otherHeaders),
      "fetch(s3 url, { method: 'PUT', body: stream, s3 })": ["content-type", "content-disposition", "content-encoding"],
    };

    for (const [name, upload] of Object.entries(uploads)) {
      it(name, async () => {
        using dir = tempDir("s3-cache-control", { "source.txt": "data" });
        using endpoint = recordingEndpoint();
        await upload(endpoint.options, { cacheControl }, String(dir));
        expect(endpoint.sent()).toEqual([["PutObject", cacheControl]]);
      });

      it(`${name}, with the other options of an upload`, async () => {
        using dir = tempDir("s3-cache-control", { "source.txt": "data" });
        using endpoint = recordingEndpoint();
        await upload(endpoint.options, { cacheControl, ...others }, String(dir));
        expect(endpoint.sent()).toEqual([["PutObject", cacheControl]]);
        const expected = Object.entries(otherHeaders).filter(([header]) => !notSent[name]?.includes(header));
        expect(endpoint.requests[0].headers).toMatchObject(Object.fromEntries(expected));
      });
    }
  });

  describe("an upload sends the default of its file or its client", () => {
    const uploads: Record<string, (options: S3Options) => Promise<unknown>> = {
      "new S3Client(options).file(key).write(data)": options =>
        new S3Client({ ...options, cacheControl }).file("key").write("data"),
      "new S3Client(options).write(key, data)": options =>
        new S3Client({ ...options, cacheControl }).write("key", "data"),
      "new S3Client(options).file(key).writer()": options =>
        writeWith(new S3Client({ ...options, cacheControl }).file("key").writer(), "data"),
      "new S3Client(options).file(key).writer({ retry })": options =>
        writeWith(new S3Client({ ...options, cacheControl }).file("key").writer({ retry: 1 }), "data"),
      "new S3Client(options).file(key, { acl }).write(data)": options =>
        new S3Client({ ...options, cacheControl }).file("key", { acl: "private" }).write("data"),
      "Bun.write(new S3Client(options).file(key), data)": options =>
        Bun.write(new S3Client({ ...options, cacheControl }).file("key"), "data"),
      "S3Client#file(key, options).write(data)": options =>
        new S3Client(options).file("key", { cacheControl }).write("data"),
      "S3Client#file(key, options).writer()": options =>
        writeWith(new S3Client(options).file("key", { cacheControl }).writer(), "data"),
      "S3Client#file(key, options).writer({ retry })": options =>
        writeWith(new S3Client(options).file("key", { cacheControl }).writer({ retry: 1 }), "data"),
      "S3Client.file(key, options).write(data)": options =>
        S3Client.file("key", { ...options, cacheControl }).write("data"),
      "Bun.file(s3 url, options).write(data)": options =>
        Bun.file("s3://bucket/key", { ...options, cacheControl } as any).write("data"),
      "Bun.write(S3Client#file(key, options), Response of a stream)": options =>
        Bun.write(new S3Client(options).file("key", { cacheControl }), streamed("data")),
    };

    for (const [name, upload] of Object.entries(uploads)) {
      it(name, async () => {
        using endpoint = recordingEndpoint();
        await upload(endpoint.options);
        expect(endpoint.sent()).toEqual([["PutObject", cacheControl]]);
      });
    }
  });

  it("the call wins over the file, and the file wins over the client", async () => {
    using endpoint = recordingEndpoint();
    const client = new S3Client({ ...endpoint.options, cacheControl: "max-age=1" });
    const file = client.file("key", { cacheControl: "max-age=2" });

    await client.file("key").write("data");
    await file.write("data");
    await file.write("data", { cacheControl: "max-age=3" });
    await client.write("key", "data", { cacheControl: "max-age=4" });
    await writeWith(file.writer({ cacheControl: "max-age=5" }), "data");
    // A value that is not set keeps the default, as for `acl` and `storageClass`.
    await file.write("data", { cacheControl: undefined });
    await file.write("data", { cacheControl: "" });
    // The default of the file did not change the default of its client.
    await client.write("key", "data");

    expect(endpoint.sent()).toEqual([
      ["PutObject", "max-age=1"],
      ["PutObject", "max-age=2"],
      ["PutObject", "max-age=3"],
      ["PutObject", "max-age=4"],
      ["PutObject", "max-age=5"],
      ["PutObject", "max-age=2"],
      ["PutObject", "max-age=2"],
      ["PutObject", "max-age=1"],
    ]);
  });

  describe("a multipart upload sends it when it creates the upload, and with no part", () => {
    const partSize = 5 * 1024 * 1024;
    const parts = Buffer.alloc(partSize + 1024, "a");
    const multipart = [
      ["CreateMultipartUpload", cacheControl],
      ["UploadPart", null],
      ["UploadPart", null],
      ["CompleteMultipartUpload", null],
    ];

    it("S3File.writer(options)", async () => {
      using endpoint = recordingEndpoint();
      const file = new S3Client(endpoint.options).file("key");
      await writeWith(file.writer({ cacheControl, partSize }), parts);
      expect(endpoint.sent()).toEqual(multipart);
      expect(endpoint.requests.map(request => request.headers["authorization"].includes("cache-control"))).toEqual([
        true,
        false,
        false,
        false,
      ]);
    });

    it("S3Client#file(key, options).writer({ partSize })", async () => {
      using endpoint = recordingEndpoint();
      const file = new S3Client(endpoint.options).file("key", { cacheControl });
      await writeWith(file.writer({ partSize }), parts);
      expect(endpoint.sent()).toEqual(multipart);
    });

    it("new S3Client(options).write(key, Response of a stream)", async () => {
      using endpoint = recordingEndpoint();
      const client = new S3Client({ ...endpoint.options, cacheControl, partSize });
      await client.write("key", streamed(parts));
      expect(endpoint.sent()).toEqual(multipart);
    });
  });

  it("no other request sends it", async () => {
    using endpoint = recordingEndpoint();
    const client = new S3Client({ ...endpoint.options, cacheControl });
    const file = client.file("key", { cacheControl });

    await file.stat();
    await file.exists();
    await file.text();
    await file.delete();
    await client.stat("key", { cacheControl });
    await client.size("key", { cacheControl });
    await client.exists("key", { cacheControl });
    await client.delete("key", { cacheControl });
    await client.list(undefined, { cacheControl });
    await fetch("s3://bucket/key", { s3: { ...endpoint.options, cacheControl } });
    await fetch("s3://bucket/key", { method: "DELETE", s3: { ...endpoint.options, cacheControl } });

    expect(endpoint.requests.map(request => request.kind)).toEqual([
      "HeadObject",
      "HeadObject",
      "GetObject",
      "DeleteObject",
      "HeadObject",
      "HeadObject",
      "HeadObject",
      "DeleteObject",
      "ListObjectsV2",
      "GetObject",
      "DeleteObject",
    ]);
    for (const request of endpoint.requests) {
      expect(request.headers["cache-control"]).toBeUndefined();
      expect(request.headers["authorization"]).not.toContain("cache-control");
    }
  });

  it("a presigned URL does not name it", () => {
    const client = new S3Client({ ...credentials, endpoint: "https://s3.example.com", cacheControl });
    const urls = [
      client.presign("key"),
      client.presign("key", { method: "PUT", cacheControl }),
      client.file("key", { cacheControl }).presign({ method: "PUT" }),
      client.file("key").presign({ method: "PUT", cacheControl }),
    ];
    for (const url of urls) {
      expect(url.toLowerCase()).not.toContain("cache-control");
      expect(new URL(url).searchParams.get("X-Amz-SignedHeaders")).toBe("host");
    }
  });

  describe("the signature covers it", () => {
    it("on PutObject, sorted before the other headers", async () => {
      using endpoint = recordingEndpoint();
      await new S3Client(endpoint.options).file("key").write("data", {
        cacheControl,
        contentDisposition: 'attachment; filename="report.pdf"',
        contentEncoding: "identity",
        acl: "public-read",
        storageClass: "STANDARD_IA",
        requestPayer: true,
      });

      const [request] = endpoint.requests;
      const { signedHeaders, signature, expected } = expectedSignature(request);
      expect(signedHeaders).toBe(
        "cache-control;content-disposition;content-encoding;host;x-amz-acl;x-amz-content-sha256;x-amz-date;x-amz-request-payer;x-amz-storage-class",
      );
      expect(signature).toBe(expected);
    });

    it("on PutObject, alone", async () => {
      using endpoint = recordingEndpoint();
      await new S3Client({ ...endpoint.options, cacheControl }).write("key", "data");

      const [request] = endpoint.requests;
      const { signedHeaders, signature, expected } = expectedSignature(request);
      expect(signedHeaders).toBe("cache-control;host;x-amz-content-sha256;x-amz-date");
      expect(signature).toBe(expected);
    });

    it("on CreateMultipartUpload", async () => {
      using endpoint = recordingEndpoint();
      const partSize = 5 * 1024 * 1024;
      const file = new S3Client(endpoint.options).file("key");
      await writeWith(file.writer({ cacheControl, partSize }), Buffer.alloc(partSize + 1024, "a"));

      const signatures = endpoint.requests.map(expectedSignature);
      expect(signatures.map(it => it.signedHeaders)).toEqual([
        "cache-control;host;x-amz-content-sha256;x-amz-date",
        "host;x-amz-content-sha256;x-amz-date",
        "host;x-amz-content-sha256;x-amz-date",
        "host;x-amz-content-sha256;x-amz-date",
      ]);
      expect(signatures.map(it => it.signature)).toEqual(signatures.map(it => it.expected));
    });
  });

  describe("validation", () => {
    const invalid = {
      "a line feed": "max-age=60\nx-amz-acl: public-read",
      "a carriage return": "max-age=60\rx-amz-acl: public-read",
      "a null byte": "max-age=60\0",
    };
    const notAString = 'The "cacheControl" argument must be of type string';
    const notAHeaderValue = "cacheControl must not contain newline characters (CR/LF) or null bytes";

    for (const [name, value] of Object.entries(invalid)) {
      it(`rejects ${name}`, async () => {
        using endpoint = recordingEndpoint();
        const client = new S3Client(endpoint.options);
        const file = client.file("key");

        expect(() => new S3Client({ ...endpoint.options, cacheControl: value })).toThrow(notAHeaderValue);
        expect(() => client.file("key", { cacheControl: value })).toThrow(notAHeaderValue);
        expect(() => file.writer({ cacheControl: value })).toThrow(notAHeaderValue);
        expect(() => client.write("key", "data", { cacheControl: value })).toThrow(notAHeaderValue);
        await expect(file.write("data", { cacheControl: value })).rejects.toThrow(notAHeaderValue);
        await expectNoRequestBefore(endpoint, client);
      });
    }

    it("rejects a value that is not a string", async () => {
      using endpoint = recordingEndpoint();
      const client = new S3Client(endpoint.options);
      const file = client.file("key");
      const value = 60 as unknown as string;

      expect(() => new S3Client({ ...endpoint.options, cacheControl: value })).toThrow(notAString);
      expect(() => client.file("key", { cacheControl: value })).toThrow(notAString);
      expect(() => file.writer({ cacheControl: value })).toThrow(notAString);
      expect(() => client.write("key", "data", { cacheControl: value })).toThrow(notAString);
      await expect(file.write("data", { cacheControl: value })).rejects.toThrow(notAString);
      await expectNoRequestBefore(endpoint, client);
    });

    it("drops the whitespace at the ends of the value", async () => {
      using endpoint = recordingEndpoint();
      const client = new S3Client({ ...endpoint.options, cacheControl: "max-age=1" });

      await client.write("key", "data", { cacheControl: " \tmax-age=60 " });
      // A value of only whitespace is an empty value: the default stays.
      await client.write("key", "data", { cacheControl: " \t " });

      expect(endpoint.sent()).toEqual([
        ["PutObject", "max-age=60"],
        ["PutObject", "max-age=1"],
      ]);
      // The endpoint computes the signature from the value that it received, as S3 does.
      const signatures = endpoint.requests.map(expectedSignature);
      expect(signatures.map(it => it.signature)).toEqual(signatures.map(it => it.expected));
    });

    it("sends the whitespace inside the value, and signs each run of it as one space", async () => {
      using endpoint = recordingEndpoint();
      const headers = {
        cacheControl: "public,  max-age=60,\timmutable",
        contentDisposition: ' attachment;  filename="a  b.txt" ',
        contentEncoding: "\tidentity ",
      };
      const file = new S3Client(endpoint.options).file("key");

      await file.write("data", headers);
      await writeWith(file.writer(headers), "data");

      expect(
        endpoint.requests.map(({ headers }) => [
          headers["cache-control"],
          headers["content-disposition"],
          headers["content-encoding"],
        ]),
      ).toEqual(Array(2).fill(["public,  max-age=60,\timmutable", 'attachment;  filename="a  b.txt"', "identity"]));
      const signatures = endpoint.requests.map(expectedSignature);
      expect(signatures.map(it => it.signature)).toEqual(signatures.map(it => it.expected));
    });
  });
});
