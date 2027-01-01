import { S3Client, type S3Options } from "bun";
import { describe, expect, it } from "bun:test";
import { serve, SigningClient, type S3Server } from "s3-server";

describe("s3 - Requester Pays", () => {
  const s3Options: S3Options = {
    accessKeyId: "test",
    secretAccessKey: "test",
    region: "eu-west-3",
    bucket: "my_bucket",
  };

  it("should include x-amz-request-payer header when requestPayer is true", async () => {
    let reqHeaders: Headers | undefined = undefined;
    using server = Bun.serve({
      port: 0,
      async fetch(req) {
        reqHeaders = req.headers;
        return new Response("", {
          headers: {
            "Content-Type": "text/plain",
          },
          status: 200,
        });
      },
    });

    await S3Client.file("test_file", {
      ...s3Options,
      endpoint: server.url.href,
      requestPayer: true,
    }).write("Test content");

    expect(reqHeaders!.get("authorization")).toInclude("x-amz-request-payer");
    expect(reqHeaders!.get("x-amz-request-payer")).toBe("requester");
  });

  it("should NOT include x-amz-request-payer header when requestPayer is false", async () => {
    let reqHeaders: Headers | undefined = undefined;
    using server = Bun.serve({
      port: 0,
      async fetch(req) {
        reqHeaders = req.headers;
        return new Response("", {
          headers: {
            "Content-Type": "text/plain",
          },
          status: 200,
        });
      },
    });

    await S3Client.file("test_file", {
      ...s3Options,
      endpoint: server.url.href,
      requestPayer: false,
    }).write("Test content");

    expect(reqHeaders!.get("authorization")).not.toInclude("x-amz-request-payer");
    expect(reqHeaders!.get("x-amz-request-payer")).toBeNull();
  });

  it("should NOT include x-amz-request-payer header by default", async () => {
    let reqHeaders: Headers | undefined = undefined;
    using server = Bun.serve({
      port: 0,
      async fetch(req) {
        reqHeaders = req.headers;
        return new Response("", {
          headers: {
            "Content-Type": "text/plain",
          },
          status: 200,
        });
      },
    });

    await S3Client.file("test_file", {
      ...s3Options,
      endpoint: server.url.href,
    }).write("Test content");

    expect(reqHeaders!.get("authorization")).not.toInclude("x-amz-request-payer");
    expect(reqHeaders!.get("x-amz-request-payer")).toBeNull();
  });

  it("should work with S3Client instance", async () => {
    let reqHeaders: Headers | undefined = undefined;
    using server = Bun.serve({
      port: 0,
      async fetch(req) {
        reqHeaders = req.headers;
        return new Response("", {
          headers: {
            "Content-Type": "text/plain",
          },
          status: 200,
        });
      },
    });

    const client = new S3Client({
      ...s3Options,
      endpoint: server.url.href,
      requestPayer: true,
    });

    await client.file("test_file").write("Test content");

    expect(reqHeaders!.get("authorization")).toInclude("x-amz-request-payer");
    expect(reqHeaders!.get("x-amz-request-payer")).toBe("requester");
  });

  it("should work with file-level options overriding client options", async () => {
    let reqHeaders: Headers | undefined = undefined;
    using server = Bun.serve({
      port: 0,
      async fetch(req) {
        reqHeaders = req.headers;
        return new Response("", {
          headers: {
            "Content-Type": "text/plain",
          },
          status: 200,
        });
      },
    });

    // Client has requestPayer: false, but file overrides with true
    const client = new S3Client({
      ...s3Options,
      endpoint: server.url.href,
      requestPayer: false,
    });

    await client.file("test_file", { requestPayer: true }).write("Test content");

    expect(reqHeaders!.get("authorization")).toInclude("x-amz-request-payer");
    expect(reqHeaders!.get("x-amz-request-payer")).toBe("requester");
  });

  it("should include x-amz-request-payer in read operations", async () => {
    let reqHeaders: Headers | undefined = undefined;
    const body = "Test content from requester pays bucket";
    using server = Bun.serve({
      port: 0,
      async fetch(req) {
        reqHeaders = req.headers;
        return new Response(body, {
          headers: {
            "Content-Type": "text/plain",
            "Content-Length": String(body.length),
          },
          status: 200,
        });
      },
    });

    const file = S3Client.file("test_file", {
      ...s3Options,
      endpoint: server.url.href,
      requestPayer: true,
    });

    await file.text();

    expect(reqHeaders!.get("authorization")).toInclude("x-amz-request-payer");
    expect(reqHeaders!.get("x-amz-request-payer")).toBe("requester");
  });

  it("should include x-amz-request-payer in HEAD requests (exists/size/stat)", async () => {
    let reqHeaders: Headers | undefined = undefined;
    let reqMethod = undefined as string | undefined;
    using server = Bun.serve({
      port: 0,
      async fetch(req) {
        reqHeaders = req.headers;
        reqMethod = req.method;
        return new Response("", {
          headers: {
            "Content-Type": "text/plain",
            "Content-Length": "100",
          },
          status: 200,
        });
      },
    });

    const file = S3Client.file("test_file", {
      ...s3Options,
      endpoint: server.url.href,
      requestPayer: true,
    });

    await file.exists();

    expect(reqMethod).toBe("HEAD");
    expect(reqHeaders!.get("authorization")).toInclude("x-amz-request-payer");
    expect(reqHeaders!.get("x-amz-request-payer")).toBe("requester");
  });

  it("should include x-amz-request-payer in DELETE requests", async () => {
    let reqHeaders: Headers | undefined = undefined;
    let reqMethod = undefined as string | undefined;
    using server = Bun.serve({
      port: 0,
      async fetch(req) {
        reqHeaders = req.headers;
        reqMethod = req.method;
        return new Response("", {
          status: 204,
        });
      },
    });

    const file = S3Client.file("test_file", {
      ...s3Options,
      endpoint: server.url.href,
      requestPayer: true,
    });

    await file.delete();

    expect(reqMethod).toBe("DELETE");
    expect(reqHeaders!.get("authorization")).toInclude("x-amz-request-payer");
    expect(reqHeaders!.get("x-amz-request-payer")).toBe("requester");
  });

  describe("in the bucket of another account", () => {
    const owner = { accessKeyId: "owner", secretAccessKey: "secret" };
    const guest = { accessKeyId: "guest", secretAccessKey: "secret", owner: { id: "guest" } };

    async function createBucket(server: S3Server) {
      const admin = new SigningClient({ ...owner, endpoint: server.url });
      const headers = { "x-amz-acl": "public-read" };
      await admin.fetch("PUT", "/bucket", { headers });
      await admin.fetch("PUT", "/bucket/key", { headers, body: "content" });
      await admin.fetch("PUT", "/bucket", {
        query: { requestPayment: "" },
        body: "<RequestPaymentConfiguration><Payer>Requester</Payer></RequestPaymentConfiguration>",
      });
    }

    it("list() follows requestPayer", async () => {
      await using server = serve({ credentials: [owner, guest] });
      await createBucket(server);
      const options = { ...server.clientOptions("bucket"), ...guest };
      const paying = new S3Client({ ...options, requestPayer: true });
      const lists = [
        paying.list(),
        new S3Client(options).list(null, { requestPayer: true }),
        S3Client.list(null, { ...options, requestPayer: true }),
        new S3Client(options).list(),
        paying.list(null, { requestPayer: false }),
      ];
      const results = lists.map(list => list.then(({ contents }) => contents![0].key).catch(error => error.code));
      expect(await Promise.all(results)).toEqual(["key", "key", "key", "AccessDenied", "AccessDenied"]);
    });

    it.each([
      [true, 200],
      [false, 403],
    ])("the redirect of new Response(file) follows requestPayer: %p", async (requestPayer, status) => {
      await using server = serve({ credentials: [owner, guest] });
      await createBucket(server);
      const file = S3Client.file("key", { ...server.clientOptions("bucket"), ...guest, requestPayer });
      const response = await fetch(new Response(file).headers.get("location")!);
      expect(response.status).toBe(status);
    });
  });

  it("should include x-amz-request-payer in presigned URLs", async () => {
    const file = S3Client.file("test_file", {
      ...s3Options,
      requestPayer: true,
    });

    const presignedUrl = file.presign({ expiresIn: 3600 });
    const url = new URL(presignedUrl);

    expect(url.searchParams.get("x-amz-request-payer")).toBe("requester");
  });

  it("should NOT include x-amz-request-payer in presigned URLs when requestPayer is false", async () => {
    const file = S3Client.file("test_file", {
      ...s3Options,
      requestPayer: false,
    });

    const presignedUrl = file.presign({ expiresIn: 3600 });
    const url = new URL(presignedUrl);

    expect(url.searchParams.get("x-amz-request-payer")).toBeNull();
  });
});
