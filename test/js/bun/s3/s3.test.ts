import type { S3File, S3Options } from "bun";
import { s3 as defaultS3, file, randomUUIDv7, S3Client } from "bun";
import { afterAll, describe, expect, it } from "bun:test";
import { createHash, createHmac, randomUUID } from "crypto";
import { bunEnv, bunExe, MAX_PATH_BYTES, tempDir, tempDirWithFiles } from "harness";
import path from "path";
import { DEFAULT_CREDENTIALS, serve, spawnServer, type CredentialOptions, type S3Server } from "s3-server";
const s3 = (...args: Parameters<typeof defaultS3.file>) => defaultS3.file(...args);
const S3 = (...args) => new S3Client(...args);

type S3Credentials = S3Options & {
  service: string;
};

// The S3 server of test/packages/s3-server, in a process of its own. It needs
// no container, so these tests run on each platform. It has a region, so it
// refuses a signature for another region, as Amazon S3 does.
const serverOptions = {
  bunExe: bunExe(),
  env: bunEnv,
  buckets: ["buntest", { name: "buntest-us-west-1", region: "us-west-1" }],
};
const [localServer, tlsServer] = await Promise.all([
  spawnServer({ ...serverOptions, region: "us-east-1" }),
  spawnServer({
    ...serverOptions,
    // What a client that is told no region signs for.
    region: process.env.S3_REGION || process.env.AWS_REGION || "auto",
    tls: {
      cert: path.join(import.meta.dir, "../http/fixtures/cert.pem"),
      key: path.join(import.meta.dir, "../http/fixtures/cert.key"),
    },
  }),
]);
const { NODE_TLS_REJECT_UNAUTHORIZED } = process.env;
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
afterAll(async () => {
  if (NODE_TLS_REJECT_UNAUTHORIZED === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  else process.env.NODE_TLS_REJECT_UNAUTHORIZED = NODE_TLS_REJECT_UNAUTHORIZED;
  await Promise.all([localServer.stop(), tlsServer.stop()]);
});
const localCredentials: S3Credentials = {
  ...localServer.clientOptions("buntest"),
  service: "s3-server" as string,
};
// Like Cloudflare R2: the client is told no region, and has to sign for "auto".
const tlsCredentials: S3Credentials = {
  ...tlsServer.clientOptions("buntest"),
  region: undefined,
  service: "s3-server with TLS" as string,
};

const allCredentials: S3Credentials[] = [tlsCredentials, localCredentials];
describe.concurrent("Virtual Hosted-Style", () => {
  const credentials: S3Options = {
    accessKeyId: tlsCredentials.accessKeyId,
    secretAccessKey: tlsCredentials.secretAccessKey,
    endpoint: `https://buntest.localhost:${tlsServer.port}/`,
    virtualHostedStyle: true,
  };

  it("basic operations", async () => {
    const client = new Bun.S3Client(credentials);
    const file = client.file(randomUUIDv7() + ".txt");
    await file.write("Hello Bun!");
    const text = await file.text();
    expect(text).toBe("Hello Bun!");
    const stat = await file.stat();
    expect(stat.size).toBe(10);
    expect(stat.type).toBe("text/plain;charset=utf-8");
    await file.unlink();
    expect(await file.exists()).toBe(false);
  });

  it("ignore bucket name in path", async () => {
    const client = new Bun.S3Client(credentials);
    const filename = randomUUIDv7() + ".txt";
    const file = client.file(filename, {
      bucket: "will-be-ignored",
    });
    await file.write("Hello Bun!");
    const text = await client.file(filename).text();
    expect(text).toBe("Hello Bun!");
    await file.unlink();
  });

  it("presign", async () => {
    {
      const client = new Bun.S3Client(credentials);
      const presigned = client.presign("filename.txt");
      const url = new URL(presigned);
      expect(url.host).toBe(`buntest.localhost:${tlsServer.port}`);
    }

    {
      const client = new Bun.S3Client({
        virtualHostedStyle: true,
        bucket: "bucket",
        accessKeyId: "test",
        secretAccessKey: "test",
        region: "us-west-1",
      });
      const presigned = client.presign("filename.txt");
      const url = new URL(presigned);
      expect(url.hostname).toBe("bucket.s3.us-west-1.amazonaws.com");
    }

    {
      const client = new Bun.S3Client({
        virtualHostedStyle: true,
        bucket: "bucket",
        accessKeyId: "test",
        secretAccessKey: "test",
      });
      const presigned = client.presign("filename.txt");
      const url = new URL(presigned);
      expect(url.hostname).toBe("bucket.s3.us-east-1.amazonaws.com");
    }
  });

  it("inspect", () => {
    const client = new Bun.S3Client({
      endpoint: "bucket.test.r2.cloudflarestorage.com",
      accessKeyId: "test",
      secretAccessKey: "test",
      virtualHostedStyle: true,
    });

    {
      expect(Bun.inspect(client)).toBe(
        'S3Client ("bucket") {\n  endpoint: "bucket.test.r2.cloudflarestorage.com",\n  region: "auto",\n  accessKeyId: "[REDACTED]",\n  secretAccessKey: "[REDACTED]",\n  partSize: 5242880,\n  queueSize: 5,\n  retry: 3\n}',
      );
    }

    {
      expect(
        Bun.inspect(
          new Bun.S3Client({
            virtualHostedStyle: true,
            bucket: "bucket",
            accessKeyId: "test",
            secretAccessKey: "test",
            region: "us-west-1",
          }),
        ),
      ).toBe(
        'S3Client ("bucket") {\n  endpoint: "https://<bucket>.s3.<region>.amazonaws.com",\n  region: "us-west-1",\n  accessKeyId: "[REDACTED]",\n  secretAccessKey: "[REDACTED]",\n  partSize: 5242880,\n  queueSize: 5,\n  retry: 3\n}',
      );
    }
    {
      const file = client.file("filename.txt");
      expect(Bun.inspect(file)).toBe(
        'S3Ref ("bucket/filename.txt") {\n  endpoint: "bucket.test.r2.cloudflarestorage.com",\n  region: "auto",\n  accessKeyId: "[REDACTED]",\n  secretAccessKey: "[REDACTED]",\n  partSize: 5242880,\n  queueSize: 5,\n  retry: 3\n}',
      );
    }
    {
      const file = client
        .file("filename.txt", {
          type: "text/plain",
        })
        .slice(10);
      expect(Bun.inspect(file)).toBe(
        'S3Ref ("bucket/filename.txt") {\n  type: "text/plain;charset=utf-8",\n  offset: 10,\n  endpoint: "bucket.test.r2.cloudflarestorage.com",\n  region: "auto",\n  accessKeyId: "[REDACTED]",\n  secretAccessKey: "[REDACTED]",\n  partSize: 5242880,\n  queueSize: 5,\n  retry: 3\n}',
      );
    }
  });
});
for (let credentials of allCredentials) {
  describe.concurrent(`${credentials.service}`, () => {
    const s3Options: S3Options = {
      accessKeyId: credentials.accessKeyId,
      secretAccessKey: credentials.secretAccessKey,
      endpoint: credentials.endpoint,
      region: credentials.region,
    };

    const S3Bucket = credentials.bucket;

    function makePayLoadFrom(text: string, size: number): string {
      return Buffer.alloc(size, text).toString();
    }

    // 10 MiB big enough to Multipart upload in more than one part
    const bigPayload = makePayLoadFrom("Bun is the best runtime ever", 10 * 1024 * 1024);
    // more than 5 MiB but less than 2 parts size
    const mediumPayload = makePayLoadFrom("Bun is the best runtime ever", 6 * 1024 * 1024);
    // less than 5 MiB
    const bigishPayload = makePayLoadFrom("Bun is the best runtime ever", 1 * 1024 * 1024);
    describe("s3", () => {
      for (let bucketInName of [true, false]) {
        describe.concurrent("fetch", () => {
          describe(bucketInName ? "bucket in path" : "bucket in options", () => {
            const options = bucketInName ? s3Options : { ...s3Options, bucket: S3Bucket };

            async function tmp() {
              const tmp_filename = bucketInName ? `s3://${S3Bucket}/${randomUUID()}` : `s3://${randomUUID()}`;
              const result = await fetch(tmp_filename, {
                method: "PUT",
                body: "Hello Bun!",
                s3: options,
              });
              expect(result.status).toBe(200);

              return {
                name: tmp_filename,
                [Symbol.asyncDispose]: async () => {
                  try {
                    const result = await fetch(tmp_filename, {
                      method: "DELETE",
                      s3: options,
                    });
                    expect([204, 200, 404]).toContain(result.status);
                  } catch (e: any) {
                    // if error with NoSuchKey, it means the file does not exist and its fine
                    expect(e?.code || e).toBe("NoSuchKey");
                  }
                },
              };
            }

            it("should download file via fetch GET", async () => {
              await using tmpfile = await tmp();
              const result = await fetch(tmpfile.name, { s3: options });
              expect(result.status).toBe(200);
              expect(await result.text()).toBe("Hello Bun!");
            });

            it("should download range", async () => {
              await using tmpfile = await tmp();
              const result = await fetch(tmpfile.name, {
                headers: { "range": "bytes=6-10" },
                s3: options,
              });
              expect(result.status).toBe(206);
              expect(await result.text()).toBe("Bun!");
            });

            it("should check if a key exists or content-length", async () => {
              await using tmpfile = await tmp();
              const result = await fetch(tmpfile.name, {
                method: "HEAD",
                s3: options,
              });
              expect(result.status).toBe(200); // 404 if do not exists
              expect(result.headers.get("content-length")).toBe("10"); // content-length
            });

            it("should check if a key does not exist", async () => {
              await using tmpfile = await tmp();
              const result = await fetch(tmpfile.name + "-does-not-exist", { s3: options });
              expect(result.status).toBe(404);
            });

            it("should be able to set content-type", async () => {
              await using tmpfile = await tmp();
              {
                const result = await fetch(tmpfile.name, {
                  method: "PUT",
                  body: "Hello Bun!",
                  headers: {
                    "Content-Type": "application/json",
                  },
                  s3: options,
                });
                expect(result.status).toBe(200);
                const response = await fetch(tmpfile.name, { s3: options });
                expect(response.headers.get("content-type")).toStartWith("application/json");
              }
              {
                const result = await fetch(tmpfile.name, {
                  method: "PUT",
                  body: "Hello Bun!",
                  headers: {
                    "Content-Type": "text/plain",
                  },
                  s3: options,
                });
                expect(result.status).toBe(200);
                const response = await fetch(tmpfile.name, { s3: options });
                expect(response.headers.get("content-type")).toStartWith("text/plain");
              }
            });

            it("should be able to upload large files", async () => {
              await using tmpfile = await tmp();
              // 10 MiB big enough to Multipart upload in more than one part
              const buffer = Buffer.alloc(1 * 1024 * 1024, "a");
              {
                await fetch(tmpfile.name, {
                  method: "PUT",
                  body: async function* () {
                    for (let i = 0; i < 10; i++) {
                      await Bun.sleep(10);
                      yield buffer;
                    }
                  },
                  s3: options,
                }).then(res => res.text());

                const result = await fetch(tmpfile.name, { method: "HEAD", s3: options });
                expect(result.status).toBe(200);
                expect(result.headers.get("content-length")).toBe((buffer.byteLength * 10).toString());
              }
            }, 20_000);
          });
        });

        describe("Bun.S3Client", () => {
          describe.concurrent(bucketInName ? "bucket in path" : "bucket in options", () => {
            const options = bucketInName ? null : { bucket: S3Bucket };

            var bucket = S3(s3Options);

            async function tmp() {
              const tmp_filename = bucketInName! ? `${S3Bucket}/${randomUUID()}` : `${randomUUID()}`;
              const file = bucket.file(tmp_filename, options!);
              await file.write("Hello Bun!");

              return {
                name: tmp_filename,
                [Symbol.asyncDispose]: async () => {
                  try {
                    const file = bucket.file(tmp_filename, options!);
                    await file.unlink();
                  } catch (e: any) {
                    // if error with NoSuchKey, it means the file does not exist and its fine
                    expect(e?.code || e).toBe("NoSuchKey");
                  }
                },
              };
            }

            it("should download file via Bun.s3().text()", async () => {
              await using tmpfile = await tmp();
              const file = bucket.file(tmpfile.name, options!);
              await file.write("Hello Bun!");
              const text = await file.text();
              expect(text).toBe("Hello Bun!");
            });

            it("should download range", async () => {
              await using tmpfile = await tmp();
              const file = bucket.file(tmpfile.name, options!);
              const text = await file.slice(6, 10).text();
              expect(text).toBe("Bun!");
            });
            it("should download range with 0 offset", async () => {
              await using tmpfile = await tmp();
              const file = bucket.file(tmpfile.name, options!);
              const text = await file.slice(0, 5).text();
              expect(text).toBe("Hello");
            });

            it("should check if a key exists or content-length", async () => {
              await using tmpfile = await tmp();
              const file = bucket.file(tmpfile.name, options!);
              const exists = await file.exists();
              expect(exists).toBe(true);
              const stat = await file.stat();
              expect(stat.size).toBe(10);
            });

            it("should check if a key does not exist", async () => {
              await using tmpfile = await tmp();
              const file = bucket.file(tmpfile.name + "-does-not-exist", options!);
              const exists = await file.exists();
              expect(exists).toBe(false);
            });

            it("should be able to set content-type", async () => {
              await using tmpfile = await tmp();
              {
                const s3file = bucket.file(tmpfile.name, options!);
                await s3file.write("Hello Bun!", { type: "text/css" });
                const response = await fetch(s3file.presign());
                expect(response.headers.get("content-type")).toStartWith("text/css");
              }
              {
                const s3file = bucket.file(tmpfile.name, options!);
                await s3file.write("Hello Bun!", { type: "text/plain" });
                const response = await fetch(s3file.presign());
                expect(response.headers.get("content-type")).toStartWith("text/plain");
              }

              {
                const s3file = bucket.file(tmpfile.name, options!);
                const writer = s3file.writer({ type: "application/json" });
                writer.write("Hello Bun!");
                await writer.end();
                const response = await fetch(s3file.presign());
                expect(response.headers.get("content-type")).toStartWith("application/json");
              }

              {
                await bucket.write(tmpfile.name, "Hello Bun!", { ...options, type: "application/xml" });
                const response = await fetch(bucket.file(tmpfile.name, options!).presign());
                expect(response.headers.get("content-type")).toStartWith("application/xml");
              }
            });

            it("should be able to set content-disposition", async () => {
              await using tmpfile = await tmp();
              {
                const s3file = bucket.file(tmpfile.name, options!);
                await s3file.write("Hello Bun!", { contentDisposition: 'attachment; filename="test.txt"' });
                const response = await fetch(s3file.presign());
                expect(response.headers.get("content-disposition")).toBe('attachment; filename="test.txt"');
              }
              {
                const s3file = bucket.file(tmpfile.name, options!);
                await s3file.write("Hello Bun!", { contentDisposition: "inline" });
                const response = await fetch(s3file.presign());
                expect(response.headers.get("content-disposition")).toBe("inline");
              }
              {
                await bucket.write(tmpfile.name, "Hello Bun!", {
                  ...options,
                  contentDisposition: 'attachment; filename="report.pdf"',
                });
                const response = await fetch(bucket.file(tmpfile.name, options!).presign());
                expect(response.headers.get("content-disposition")).toBe('attachment; filename="report.pdf"');
              }
            });
            it("should be able to set content-disposition in writer", async () => {
              await using tmpfile = await tmp();
              {
                const s3file = bucket.file(tmpfile.name, options!);
                const writer = s3file.writer({
                  contentDisposition: 'attachment; filename="test.txt"',
                });
                writer.write("Hello Bun!!");
                await writer.end();
                const response = await fetch(s3file.presign());
                expect(response.headers.get("content-disposition")).toBe('attachment; filename="test.txt"');
              }
            });

            it("should be able to set content-encoding", async () => {
              await using tmpfile = await tmp();
              {
                const s3file = bucket.file(tmpfile.name, options!);
                await s3file.write("Hello Bun!", { contentEncoding: "gzip" });
                // Use decompress: false since content isn't actually gzip-compressed
                const response = await fetch(s3file.presign(), { decompress: false });
                expect(response.headers.get("content-encoding")).toBe("gzip");
              }
              {
                const s3file = bucket.file(tmpfile.name, options!);
                await s3file.write("Hello Bun!", { contentEncoding: "br" });
                // Use decompress: false since content isn't actually br-compressed
                const response = await fetch(s3file.presign(), { decompress: false });
                expect(response.headers.get("content-encoding")).toBe("br");
              }
              {
                await bucket.write(tmpfile.name, "Hello Bun!", {
                  ...options,
                  contentEncoding: "identity",
                });
                const response = await fetch(bucket.file(tmpfile.name, options!).presign(), { decompress: false });
                expect(response.headers.get("content-encoding")).toBe("identity");
              }
            });
            it("should be able to set content-encoding in writer", async () => {
              await using tmpfile = await tmp();
              {
                const s3file = bucket.file(tmpfile.name, options!);
                const writer = s3file.writer({
                  contentEncoding: "gzip",
                });
                writer.write("Hello Bun!!");
                await writer.end();
                // Use decompress: false since content isn't actually gzip-compressed
                const response = await fetch(s3file.presign(), { decompress: false });
                expect(response.headers.get("content-encoding")).toBe("gzip");
              }
            });

            it("should be able to upload large files using bucket.write + readable Request", async () => {
              await using tmpfile = await tmp();
              {
                await bucket.write(
                  tmpfile.name,
                  new Request("https://example.com", {
                    method: "PUT",
                    body: async function* () {
                      for (let i = 0; i < 10; i++) {
                        if (i % 5 === 0) {
                          await Bun.sleep(10);
                        }
                        yield bigishPayload;
                      }
                    },
                  }),
                  options!,
                );
                expect(await bucket.size(tmpfile.name, options!)).toBe(Buffer.byteLength(bigishPayload) * 10);
              }
            }, 50_000);

            it("should be able to upload large files in one go using bucket.write", async () => {
              {
                await using tmpfile = await tmp();
                await bucket.write(tmpfile.name, bigPayload, options!);
                expect(await bucket.size(tmpfile.name, options!)).toBe(Buffer.byteLength(bigPayload));
                expect(await bucket.file(tmpfile.name, options!).text()).toBe(bigPayload);
              }
            }, 50_000);

            it("should be able to upload large files in one go using S3File.write", async () => {
              {
                await using tmpfile = await tmp();
                const s3File = bucket.file(tmpfile.name, options!);
                await s3File.write(bigPayload);
                const stat = await s3File.stat();
                expect(stat.size).toBe(Buffer.byteLength(bigPayload));
                expect(await s3File.text()).toBe(bigPayload);
              }
            }, 50_000);

            for (let queueSize of [1, 5, 7, 10, 20]) {
              for (let payloadQuantity of [1, 5, 7, 10, 20]) {
                for (let partSize of [5, 7, 10]) {
                  // the larger payload causes OOM in CI.
                  for (let payload of [bigishPayload]) {
                    // One server is enough for how the parts are cut and queued.
                    it.skipIf(credentials.service !== "s3-server")(
                      `should be able to upload large files using writer() in multiple parts with partSize=${partSize} queueSize=${queueSize} payloadQuantity=${payloadQuantity} payloadSize=${payload.length * payloadQuantity}`,
                      async () => {
                        {
                          await using tmpfile = await tmp();
                          const s3File = bucket.file(tmpfile.name, options!);
                          const writer = s3File.writer({
                            queueSize,
                            partSize: partSize * 1024 * 1024,
                          });
                          for (let i = 0; i < payloadQuantity; i++) {
                            await writer.write(payload);
                          }
                          await writer.end();
                          const stat = await s3File.stat();
                          expect(stat.size).toBe(Buffer.byteLength(payload) * payloadQuantity);
                          await s3File.delete();
                        }
                      },
                      50_000,
                    );
                  }
                }
              }
            }
          });
        });

        describe("Bun.file", () => {
          describe(bucketInName ? "bucket in path" : "bucket in options", () => {
            const options = bucketInName! ? s3Options : { ...s3Options, bucket: S3Bucket };

            async function tmp() {
              const url = bucketInName! ? `s3://${S3Bucket}/${randomUUID()}` : `s3://${randomUUID()}`;
              const s3file = file(url, options);
              await s3file.write("Hello Bun!");

              return {
                name: url,
                // async resource management: dispose when leaving scope
                async [Symbol.asyncDispose]() {
                  try {
                    await s3file.unlink();
                  } catch (e: any) {
                    // swallow "NoSuchKey", rethrow anything else
                    if ((e?.code ?? e) !== "NoSuchKey") throw e;
                  }
                },
              };
            }

            it("should download file via Bun.file().text()", async () => {
              await using tmpfile = await tmp();
              const s3file = file(tmpfile.name, options);
              const text = await s3file.text();
              expect(text).toBe("Hello Bun!");
            });

            it("should download range", async () => {
              await using tmpfile = await tmp();
              const s3file = file(tmpfile.name, options);
              const text = await s3file.slice(6, 10).text();
              expect(text).toBe("Bun!");
            });

            it("should check if a key exists or content-length", async () => {
              await using tmpfile = await tmp();
              const s3file = file(tmpfile.name, options);
              const exists = await s3file.exists();
              expect(exists).toBe(true);
              const stat = await s3file.stat();
              expect(stat.size).toBe(10);
            });

            it("should check if a key does not exist", async () => {
              await using tmpfile = await tmp();
              const s3file = file(tmpfile.name + "-does-not-exist", options);
              const exists = await s3file.exists();
              expect(exists).toBe(false);
            });

            it("should be able to set content-type", async () => {
              await using tmpfile = await tmp();
              {
                const s3file = file(tmpfile.name, { ...options, type: "text/css" }) as unknown as S3File;
                await s3file.write("Hello Bun!");
                const response = await fetch(s3file.presign());
                expect(response.headers.get("content-type")).toStartWith("text/css");
              }
              {
                const s3file = file(tmpfile.name, options) as unknown as S3File;
                await s3file.write("Hello Bun!", { type: "text/plain" });
                const response = await fetch(s3file.presign());
                expect(response.headers.get("content-type")).toStartWith("text/plain");
              }

              {
                const s3file = file(tmpfile.name, options) as unknown as S3File;
                const writer = s3file.writer({ type: "application/json" });
                writer.write("Hello Bun!");
                await writer.end();
                const response = await fetch(s3file.presign());
                expect(response.headers.get("content-type")).toStartWith("application/json");
              }
            });
            it("should be able to upload large files using writer() #16452", async () => {
              await using tmpfile = await tmp();
              const s3file = file(tmpfile.name, options);
              const writer = s3file.writer();
              writer.write(mediumPayload);
              writer.write(mediumPayload);

              await writer.end();

              // end() followed by .text() sometimes does not return a correct result.
              await Bun.sleep(10);

              expect(await s3file.text()).toBe(mediumPayload.repeat(2));
            }, 100_000);
            it("should be able to upload large files using flush and partSize", async () => {
              await using tmpfile = await tmp();
              const s3file = file(tmpfile.name, options);

              const writer = s3file.writer({
                //@ts-ignore
                partSize: mediumPayload.length,
              });
              writer.write(mediumPayload);
              writer.write(mediumPayload);
              let total = 0;
              while (true) {
                const flushed = await writer.flush();
                if (flushed === 0) break;
                expect(flushed).toBe(Buffer.byteLength(mediumPayload));
                total += flushed;
              }
              expect(total).toBe(Buffer.byteLength(mediumPayload) * 2);
              await writer.end();
              expect(await s3file.text()).toBe(mediumPayload.repeat(2));
            }, 100_000);
            it("should be able to upload large files in one go using Bun.write", async () => {
              {
                await using tmpfile = await tmp();
                await Bun.write(file(tmpfile.name, options), bigPayload);
                expect(await S3Client.size(tmpfile.name, options)).toBe(Buffer.byteLength(bigPayload));
                expect(await file(tmpfile.name, options).text()).toEqual(bigPayload);
              }
            }, 15_000);

            it("should be able to upload large files in one go using S3File.write", async () => {
              {
                await using tmpfile = await tmp();
                const s3File = file(tmpfile.name, options);
                await s3File.write(bigPayload);
                expect(s3File.size).toBeNaN();
                expect(await s3File.text()).toBe(bigPayload);
                await s3File.delete();
              }
            }, 100_000);
          });
        });

        describe("Bun.s3", () => {
          describe(bucketInName ? "bucket in path" : "bucket in options", () => {
            const options = bucketInName ? s3Options : { ...s3Options, bucket: S3Bucket };
            async function tmp() {
              const tmp_filename = bucketInName ? `${S3Bucket}/${randomUUID()}` : `${randomUUID()}`;
              const s3file = s3(tmp_filename, options);
              await s3file.write("Hello Bun!");
              return {
                name: tmp_filename,
                [Symbol.asyncDispose]: async () => {
                  try {
                    await s3file.unlink();
                  } catch (e: any) {
                    // if error with NoSuchKey, it means the file does not exist and its fine
                    expect(e?.code || e).toBe("NoSuchKey");
                  }
                },
              };
            }

            it("should download file via Bun.s3().text()", async () => {
              await using tmpfile = await tmp();
              const s3file = s3(tmpfile.name, options);
              const text = await s3file.text();
              expect(text).toBe("Hello Bun!");
            });

            it("should download range", async () => {
              await using tmpfile = await tmp();
              const s3file = s3(tmpfile.name, options);
              const text = await s3file.slice(6, 10).text();
              expect(text).toBe("Bun!");
            });

            it("should check if a key exists or content-length", async () => {
              await using tmpfile = await tmp();
              const s3file = s3(tmpfile.name, options);
              const exists = await s3file.exists();
              expect(exists).toBe(true);
              expect(s3file.size).toBeNaN();
              const stat = await s3file.stat();
              expect(stat.size).toBe(10);
              expect(stat.etag).toBeDefined();

              expect(stat.lastModified).toBeDefined();
            });

            it("should check if a key does not exist", async () => {
              await using tmpfile = await tmp();
              const s3file = s3(tmpfile.name + "-does-not-exist", options);
              const exists = await s3file.exists();
              expect(exists).toBe(false);
            });

            it("presign url", async () => {
              await using tmpfile = await tmp();
              const s3file = s3(tmpfile.name, options);
              const response = await fetch(s3file.presign());
              expect(response.status).toBe(200);
              expect(await response.text()).toBe("Hello Bun!");
            });

            it("should be able to set content-type", async () => {
              await using tmpfile = await tmp();
              {
                const s3file = s3(tmpfile.name, { ...options, type: "text/css" });
                await s3file.write("Hello Bun!");
                const response = await fetch(s3file.presign());
                expect(response.headers.get("content-type")).toStartWith("text/css");
              }
              {
                const s3file = s3(tmpfile.name, options);
                await s3file.write("Hello Bun!", { type: "text/plain" });
                const response = await fetch(s3file.presign());
                expect(response.headers.get("content-type")).toStartWith("text/plain");
              }

              {
                const s3file = s3(tmpfile.name, options);
                const writer = s3file.writer({ type: "application/json" });
                writer.write("Hello Bun!");
                await writer.end();
                const response = await fetch(s3file.presign());
                expect(response.headers.get("content-type")).toStartWith("application/json");
              }
            });

            it("should be able to upload large files in one go using Bun.write", async () => {
              {
                await using tmpfile = await tmp();
                const s3file = s3(tmpfile.name, options);
                await Bun.write(s3file, bigPayload);
                const stat = await s3file.stat();
                expect(stat.size).toBe(Buffer.byteLength(bigPayload));
                expect(stat.etag).toBeDefined();

                expect(stat.lastModified).toBeDefined();
                expect(await s3file.text()).toBe(bigPayload);
                await s3file.delete();
              }
            }, 100_000);

            it("should be able to upload large files using flush and partSize", async () => {
              await using tmpfile = await tmp();
              const s3file = s3(tmpfile.name, options);

              const writer = s3file.writer({
                partSize: mediumPayload.length,
              });
              writer.write(mediumPayload);
              writer.write(mediumPayload);
              let total = 0;
              while (true) {
                const flushed = await writer.flush();
                if (flushed === 0) break;
                expect(flushed).toBe(Buffer.byteLength(mediumPayload));
                total += flushed;
              }
              expect(total).toBe(Buffer.byteLength(mediumPayload) * 2);
              await writer.end();
              expect(await s3file.text()).toBe(mediumPayload.repeat(2));
            }, 100_000);

            it("should be able to upload large files in one go using S3File.write", async () => {
              {
                await using tmpfile = await tmp();
                const s3File = s3(tmpfile.name, options);
                await s3File.write(bigPayload);
                const stat = await s3File.stat();
                expect(stat.size).toBe(Buffer.byteLength(bigPayload));
                expect(stat.etag).toBeDefined();

                expect(stat.lastModified).toBeDefined();

                expect(await s3File.text()).toBe(bigPayload);
                await s3File.delete();
              }
            }, 100_000);

            describe("readable stream", () => {
              it("should work with small files", async () => {
                await using tmpfile = await tmp();
                const s3file = s3(tmpfile.name + "-readable-stream", options);
                await s3file.write("Hello Bun!");
                const stream = s3file.stream();
                const reader = stream.getReader();
                let bytes = 0;
                let chunks: Array<Buffer> = [];

                while (true) {
                  const { done, value } = await reader.read();
                  if (done) break;
                  bytes += value?.length ?? 0;

                  if (value) chunks.push(value as Buffer);
                }
                expect(bytes).toBe(10);
                expect(Buffer.concat(chunks)).toEqual(Buffer.from("Hello Bun!"));
              });
              it("should work with large files ", async () => {
                await using tmpfile = await tmp();
                const s3file = s3(tmpfile.name + "-readable-stream-big", options);
                await s3file.write(bigishPayload);
                const stream = s3file.stream();
                const reader = stream.getReader();
                let bytes = 0;
                let chunks: Array<Buffer> = [];
                while (true) {
                  const { done, value } = await reader.read();
                  if (done) break;
                  bytes += value?.length ?? 0;
                  if (value) chunks.push(value as Buffer);
                }

                const bigishPayloadString = Buffer.concat(chunks).toString();
                expect(bigishPayload.length).toBe(bigishPayloadString.length);

                // if this test fails, then we want to avoid printing megabytes to stderr.

                if (bigishPayloadString !== bigishPayload) {
                  const SHA1 = Bun.SHA1.hash(bigishPayloadString, "hex");
                  const SHA1_2 = Bun.SHA1.hash(bigishPayload, "hex");
                  expect(SHA1).toBe(SHA1_2);
                }
              }, 30_000);
              it("should work with sliced files (offset 0)", async () => {
                await using tmpfile = await tmp();
                const s3file = s3(tmpfile.name + "-readable-stream-slice", options);
                await s3file.write("Hello Bun!");
                const sliced = s3file.slice(0, 5);
                const stream = sliced.stream();
                const reader = stream.getReader();
                let bytes = 0;
                let chunks: Array<Buffer> = [];

                while (true) {
                  const { done, value } = await reader.read();
                  if (done) break;
                  bytes += value?.length ?? 0;
                  if (value) chunks.push(value as Buffer);
                }
                expect(bytes).toBe(5);
                expect(Buffer.concat(chunks)).toEqual(Buffer.from("Hello"));
              });
              it("should work with sliced files (non-zero offset)", async () => {
                await using tmpfile = await tmp();
                const s3file = s3(tmpfile.name + "-readable-stream-slice-offset", options);
                await s3file.write("Hello Bun!");
                const sliced = s3file.slice(6, 10);
                const stream = sliced.stream();
                const reader = stream.getReader();
                let bytes = 0;
                let chunks: Array<Buffer> = [];

                while (true) {
                  const { done, value } = await reader.read();
                  if (done) break;
                  bytes += value?.length ?? 0;
                  if (value) chunks.push(value as Buffer);
                }
                expect(bytes).toBe(4);
                expect(Buffer.concat(chunks)).toEqual(Buffer.from("Bun!"));
              });
            });
          });
        });
      }
      describe.concurrent("special characters", () => {
        it("should allow special characters in the path", async () => {
          const options = { ...s3Options, bucket: S3Bucket };
          const s3file = s3(`🌈🦄${randomUUID()}.txt`, options);
          await s3file.write("Hello Bun!");
          await s3file.exists();
          await s3file.unlink();
          expect().pass();
        });
        it("should allow forward slashes in the path", async () => {
          const options = { ...s3Options, bucket: S3Bucket };
          const s3file = s3(`${randomUUID()}/test.txt`, options);
          await s3file.write("Hello Bun!");
          await s3file.exists();
          await s3file.unlink();
          expect().pass();
        });
        it("should allow backslashes in the path", async () => {
          const options = { ...s3Options, bucket: S3Bucket };
          const s3file = s3(`${randomUUID()}\\test.txt`, options);
          await s3file.write("Hello Bun!");
          await s3file.exists();
          await s3file.unlink();
          expect().pass();
        });
        it("should allow starting with forward slash", async () => {
          const options = { ...s3Options, bucket: S3Bucket };
          const s3file = s3(`/${randomUUID()}test.txt`, options);
          await s3file.write("Hello Bun!");
          await s3file.exists();
          await s3file.unlink();
          expect().pass();
        });

        it("should allow starting with backslash", async () => {
          const options = { ...s3Options, bucket: S3Bucket };
          const s3file = s3(`\\${randomUUID()}test.txt`, options);
          await s3file.write("Hello Bun!");
          await s3file.exists();
          await s3file.unlink();
          expect().pass();
        });

        it("should allow ending with forward slash", async () => {
          const options = { ...s3Options, bucket: S3Bucket };
          const name = randomUUID();
          const s3file = s3(`${name}/`, options);
          await s3file.write("Hello Bun!");
          // The `/` is part of the key: the object without it was not written.
          const stored = { text: await s3file.text(), withoutSlash: await s3(name, options).exists() };
          await s3file.unlink();
          expect(stored).toEqual({ text: "Hello Bun!", withoutSlash: false });
        });

        it("should allow ending with backslash", async () => {
          const options = { ...s3Options, bucket: S3Bucket };
          const s3file = s3(`${randomUUID()}\\`, options);
          await s3file.write("Hello Bun!");
          await s3file.exists();
          await s3file.unlink();
          expect().pass();
        });
      });

      describe.concurrent("static methods", () => {
        it("its defined", () => {
          expect(S3Client).toBeDefined();
          expect(S3Client.write).toBeDefined();
          expect(S3Client.file).toBeDefined();
          expect(S3Client.stat).toBeDefined();
          expect(S3Client.unlink).toBeDefined();
          expect(S3Client.exists).toBeDefined();
          expect(S3Client.presign).toBeDefined();
          expect(S3Client.size).toBeDefined();
          expect(S3Client.delete).toBeDefined();
        });
        it("should work", async () => {
          const filename = randomUUID() + ".txt";
          await S3Client.write(filename, "Hello Bun!", { ...s3Options, bucket: S3Bucket });
          expect(await S3Client.file(filename, { ...s3Options, bucket: S3Bucket }).text()).toBe("Hello Bun!");
          const stat = await S3Client.stat(filename, { ...s3Options, bucket: S3Bucket });
          expect(stat.size).toBe(10);
          expect(stat.etag).toBeString();
          expect(stat.lastModified).toBeValidDate();
          expect(stat.type).toBe("text/plain;charset=utf-8");
          const url = S3Client.presign(filename, { ...s3Options, bucket: S3Bucket });
          expect(url).toBeDefined();
          const response = await fetch(url);
          expect(response.status).toBe(200);
          expect(await response.text()).toBe("Hello Bun!");
          await S3Client.unlink(filename, { ...s3Options, bucket: S3Bucket });
          expect().pass();
        });
      });
      describe.concurrent("errors", () => {
        it("Bun.write(s3file, file) should throw if the file does not exist", async () => {
          try {
            await Bun.write(s3("test.txt", { ...s3Options, bucket: S3Bucket }), file("./do-not-exist.txt"));
            expect.unreachable();
          } catch (e: any) {
            expect(e?.code).toBe("ENOENT");
            expect(e?.path).toBe("./do-not-exist.txt");
            expect(e?.syscall).toBe("open");
          }
        });

        it("Bun.write(s3file, file) should work with empty file", async () => {
          await using dir = tempDir("fsr", {
            "hello.txt": "",
          });
          const tmp_filename = `${randomUUID()}.txt`;

          await Bun.write(s3(tmp_filename, { ...s3Options, bucket: S3Bucket }), file(path.join(dir, "hello.txt")));
          await s3(tmp_filename, { ...s3Options, bucket: S3Bucket }).unlink();
        });
        it("Bun.write(s3file, file) should throw if the file does not exist", async () => {
          try {
            await Bun.write(
              s3("test.txt", { ...s3Options, bucket: S3Bucket }),
              s3("do-not-exist.txt", { ...s3Options, bucket: S3Bucket }),
            );
            expect.unreachable();
          } catch (e: any) {
            expect(e?.code).toBe("NoSuchKey");
            expect(e?.path).toBe("do-not-exist.txt");
            expect(e?.name).toBe("S3Error");
          }
        });
        it("Bun.write(s3file, file) should throw if the file does not exist", async () => {
          try {
            await Bun.write(
              s3("test.txt", { ...s3Options, bucket: S3Bucket }),
              s3("do-not-exist.txt", { ...s3Options, bucket: "does-not-exists" }),
            );
            expect.unreachable();
          } catch (e: any) {
            expect(["AccessDenied", "NoSuchBucket", "NoSuchKey"]).toContain(e?.code);
            expect(e?.path).toBe("do-not-exist.txt");
            expect(e?.name).toBe("S3Error");
          }
        });
        it("should error if bucket is missing", async () => {
          try {
            await Bun.write(s3("test.txt", s3Options), "Hello Bun!");
            expect.unreachable();
          } catch (e: any) {
            expect(e?.code).toBe("ERR_S3_INVALID_PATH");
            expect(e?.name).toBe("S3Error");
          }
        });

        it("should error if bucket is missing on payload", async () => {
          try {
            await Bun.write(s3("test.txt", { ...s3Options, bucket: S3Bucket }), s3("test2.txt", s3Options));
            expect.unreachable();
          } catch (e: any) {
            expect(e?.code).toBe("ERR_S3_INVALID_PATH");
            expect(e?.path).toBe("test2.txt");
            expect(e?.name).toBe("S3Error");
          }
        });

        it("should error when invalid method", async () => {
          await Promise.all(
            [s3, (path, ...args) => S3(...args).file(path)].map(async fn => {
              const s3file = fn("method-test", {
                ...s3Options,
                bucket: S3Bucket,
              });

              try {
                // @ts-expect-error
                await s3file.presign({ method: "OPTIONS" });
                expect.unreachable();
              } catch (e: any) {
                expect(e?.code).toBe("ERR_S3_INVALID_METHOD");
              }
            }),
          );
        });

        it("should error when path is too long", async () => {
          await Promise.all(
            [s3, (path, ...args) => S3(...args).file(path)].map(async fn => {
              try {
                const s3file = fn("test" + "a".repeat(4096), {
                  ...s3Options,
                  bucket: S3Bucket,
                });

                await s3file.write("Hello Bun!");
                expect.unreachable();
              } catch (e: any) {
                // ERR_STRING_TOO_LONG can occur when the path is too long to convert to a JS string
                expect(["ENAMETOOLONG", "ERR_S3_INVALID_PATH", "ERR_STRING_TOO_LONG"]).toContain(e?.code);
              }
            }),
          );
        });
      });
      describe.concurrent("credentials", () => {
        it("should error with invalid access key id", async () => {
          await Promise.all(
            [s3, (path, ...args) => S3(...args).file(path), file].map(async fn => {
              const s3file = fn("s3://bucket/credentials-test", {
                ...s3Options,
                accessKeyId: "invalid",
              });

              try {
                await s3file.write("Hello Bun!");
                expect.unreachable();
              } catch (e: any) {
                expect(["InvalidAccessKeyId", "InvalidArgument"]).toContain(e?.code);
              }
            }),
          );
        });
        it("should error with invalid secret key id", async () => {
          await Promise.all(
            [s3, (path, ...args) => S3(...args).file(path), file].map(async fn => {
              const s3file = fn("s3://bucket/credentials-test", {
                ...s3Options,
                secretAccessKey: "invalid",
              });
              try {
                await s3file.write("Hello Bun!");
                expect.unreachable();
              } catch (e: any) {
                expect(["SignatureDoesNotMatch", "AccessDenied"]).toContain(e?.code);
              }
            }),
          );
        });

        it("should error with invalid endpoint", async () => {
          await Promise.all(
            [s3, (path, ...args) => S3(...args).file(path), file].map(async fn => {
              try {
                const s3file = fn("s3://bucket/credentials-test", {
                  ...s3Options,
                  endpoint: "🙂.🥯",
                });
                await s3file.write("Hello Bun!");
                expect.unreachable();
              } catch (e: any) {
                expect(e?.code).toBe("ERR_INVALID_ARG_TYPE");
              }
            }),
          );
        });
        it("should error with invalid endpoint", async () => {
          await Promise.all(
            [s3, (path, ...args) => S3(...args).file(path), file].map(async fn => {
              try {
                // The bucket is in another region than the endpoint.
                const s3file = fn("s3://buntest-us-west-1/credentials-test", s3Options);
                await s3file.write("Hello Bun!");
                expect.unreachable();
              } catch (e: any) {
                expect(e?.code).toBe("PermanentRedirect");
              }
            }),
          );
        });
        it("should error with invalid endpoint", async () => {
          await Promise.all(
            [s3, (path, ...args) => S3(...args).file(path), file].map(async fn => {
              try {
                const s3file = fn("s3://bucket/credentials-test", {
                  ...s3Options,
                  endpoint: "..asd.@%&&&%%",
                });
                await s3file.write("Hello Bun!");
                expect.unreachable();
              } catch (e: any) {
                expect(e?.code).toBe("ERR_INVALID_ARG_TYPE");
              }
            }),
          );
        });

        it("should error with invalid bucket", async () => {
          await Promise.all(
            [s3, (path, ...args) => S3(...args).file(path), file].map(async fn => {
              const s3file = fn("s3://credentials-test", {
                ...s3Options,
                bucket: "invalid",
              });

              try {
                await s3file.write("Hello Bun!");
                expect.unreachable();
              } catch (e: any) {
                expect(["AccessDenied", "NoSuchBucket"]).toContain(e?.code);
                expect(e?.name).toBe("S3Error");
              }
            }),
          );
        });

        it("should error when missing credentials", async () => {
          await Promise.all(
            [s3, (path, ...args) => S3(...args).file(path), file].map(async fn => {
              const s3file = fn("s3://credentials-test", {
                bucket: "invalid",
              });

              try {
                await s3file.write("Hello Bun!");
                expect.unreachable();
              } catch (e: any) {
                expect(e?.code).toBe("ERR_S3_MISSING_CREDENTIALS");
              }
            }),
          );
        });
        it("should error when presign missing credentials", async () => {
          await Promise.all(
            [s3, (path, ...args) => S3(...args).file(path)].map(async fn => {
              const s3file = fn("method-test", {
                bucket: S3Bucket,
              });

              try {
                await s3file.presign();
                expect.unreachable();
              } catch (e: any) {
                expect(e?.code).toBe("ERR_S3_MISSING_CREDENTIALS");
              }
            }),
          );
        });

        it("should error when presign with invalid endpoint", async () => {
          await Promise.all(
            [s3, (path, ...args) => S3(...args).file(path)].map(async fn => {
              let options = { ...s3Options, bucket: S3Bucket };
              options.endpoint = Buffer.alloc(2048, "a").toString();

              try {
                const s3file = fn(randomUUID(), options);

                await s3file.write("Hello Bun!");
                expect.unreachable();
              } catch (e: any) {
                expect(e?.code).toBe("ERR_S3_INVALID_ENDPOINT");
              }
            }),
          );
        });
        it("should error when presign with invalid token", async () => {
          await Promise.all(
            [s3, (path, ...args) => S3(...args).file(path)].map(async fn => {
              let options = { ...s3Options, bucket: S3Bucket };
              options.sessionToken = Buffer.alloc(16 * 1024 + 1, "a").toString();

              try {
                const s3file = fn(randomUUID(), options);
                await s3file.presign();
                expect.unreachable();
              } catch (e: any) {
                expect(e?.code).toBe("ERR_S3_INVALID_SESSION_TOKEN");
              }
            }),
          );
        });
      });

      describe.concurrent("S3 static methods", () => {
        describe("presign", () => {
          it("should work", async () => {
            const s3file = s3("s3://bucket/credentials-test", s3Options);
            const url = s3file.presign();
            expect(url).toBeDefined();
            expect(url.includes("X-Amz-Expires=86400")).toBe(true);
            expect(url.includes("X-Amz-Date")).toBe(true);
            expect(url.includes("X-Amz-Signature")).toBe(true);
            expect(url.includes("X-Amz-Credential")).toBe(true);
            expect(url.includes("X-Amz-Algorithm")).toBe(true);
            expect(url.includes("X-Amz-SignedHeaders")).toBe(true);
          });
          it("default endpoint and region should work", async () => {
            let options = { ...s3Options };
            options.endpoint = undefined;
            options.region = undefined;
            const s3file = s3("s3://bucket/credentials-test", options);
            const url = s3file.presign();
            expect(url).toBeDefined();
            expect(url.includes("https://s3.us-east-1.amazonaws.com")).toBe(true);
            expect(url.includes("X-Amz-Expires=86400")).toBe(true);
            expect(url.includes("X-Amz-Date")).toBe(true);
            expect(url.includes("X-Amz-Signature")).toBe(true);
            expect(url.includes("X-Amz-Credential")).toBe(true);
            expect(url.includes("X-Amz-Algorithm")).toBe(true);
            expect(url.includes("X-Amz-SignedHeaders")).toBe(true);
          });
          it("default endpoint + region should work", async () => {
            let options = { ...s3Options };
            options.endpoint = undefined;
            options.region = "us-west-1";
            const s3file = s3("s3://bucket/credentials-test", options);
            const url = s3file.presign();
            expect(url).toBeDefined();
            expect(url.includes("https://s3.us-west-1.amazonaws.com")).toBe(true);
            expect(url.includes("X-Amz-Expires=86400")).toBe(true);
            expect(url.includes("X-Amz-Date")).toBe(true);
            expect(url.includes("X-Amz-Signature")).toBe(true);
            expect(url.includes("X-Amz-Credential")).toBe(true);
            expect(url.includes("X-Amz-Algorithm")).toBe(true);
            expect(url.includes("X-Amz-SignedHeaders")).toBe(true);
          });
          it("should work with expires", async () => {
            const s3file = s3("s3://bucket/credentials-test", s3Options);
            const url = s3file.presign({
              expiresIn: 10,
            });
            expect(url).toBeDefined();
            expect(url.includes("X-Amz-Expires=10")).toBe(true);
            expect(url.includes("X-Amz-Date")).toBe(true);
            expect(url.includes("X-Amz-Signature")).toBe(true);
            expect(url.includes("X-Amz-Credential")).toBe(true);
            expect(url.includes("X-Amz-Algorithm")).toBe(true);
            expect(url.includes("X-Amz-SignedHeaders")).toBe(true);
          });
          it("should work with acl", async () => {
            const s3file = s3("s3://bucket/credentials-test", s3Options);
            const url = s3file.presign({
              expiresIn: 10,
              acl: "public-read",
            });
            expect(url).toBeDefined();
            expect(url.includes("X-Amz-Expires=10")).toBe(true);
            expect(url.includes("X-Amz-Acl=public-read")).toBe(true);
            expect(url.includes("X-Amz-Date")).toBe(true);
            expect(url.includes("X-Amz-Signature")).toBe(true);
            expect(url.includes("X-Amz-Credential")).toBe(true);
            expect(url.includes("X-Amz-Algorithm")).toBe(true);
            expect(url.includes("X-Amz-SignedHeaders")).toBe(true);
          });

          it("should work with storage class", async () => {
            const s3file = s3("s3://bucket/credentials-test", s3Options);
            const url = s3file.presign({
              expiresIn: 10,
              storageClass: "GLACIER_IR",
            });
            expect(url).toBeDefined();
            expect(url.includes("X-Amz-Expires=10")).toBe(true);
            expect(url.includes("x-amz-storage-class=GLACIER_IR")).toBe(true);
            expect(url.includes("X-Amz-Date")).toBe(true);
            expect(url.includes("X-Amz-Signature")).toBe(true);
            expect(url.includes("X-Amz-Credential")).toBe(true);
            expect(url.includes("X-Amz-Algorithm")).toBe(true);
            expect(url.includes("X-Amz-SignedHeaders")).toBe(true);
          });

          it("s3().presign() should work", async () => {
            const url = s3("s3://bucket/credentials-test", s3Options).presign({
              expiresIn: 10,
            });
            expect(url).toBeDefined();
            expect(url.includes("X-Amz-Expires=10")).toBe(true);
            expect(url.includes("X-Amz-Date")).toBe(true);
            expect(url.includes("X-Amz-Signature")).toBe(true);
            expect(url.includes("X-Amz-Credential")).toBe(true);
            expect(url.includes("X-Amz-Algorithm")).toBe(true);
            expect(url.includes("X-Amz-SignedHeaders")).toBe(true);
          });

          it("s3().presign() endpoint should work", async () => {
            const url = s3("s3://bucket/credentials-test", s3Options).presign({
              expiresIn: 10,
              endpoint: "https://s3.bun.sh",
            });
            expect(url).toBeDefined();
            expect(url.includes("https://s3.bun.sh")).toBe(true);
            expect(url.includes("X-Amz-Expires=10")).toBe(true);
            expect(url.includes("X-Amz-Date")).toBe(true);
            expect(url.includes("X-Amz-Signature")).toBe(true);
            expect(url.includes("X-Amz-Credential")).toBe(true);
            expect(url.includes("X-Amz-Algorithm")).toBe(true);
            expect(url.includes("X-Amz-SignedHeaders")).toBe(true);
          });

          it("s3().presign() endpoint should work", async () => {
            const url = s3("s3://folder/credentials-test", s3Options).presign({
              expiresIn: 10,
              bucket: "my-bucket",
            });
            expect(url).toBeDefined();
            expect(url.includes("my-bucket")).toBe(true);
            expect(url.includes("X-Amz-Expires=10")).toBe(true);
            expect(url.includes("X-Amz-Date")).toBe(true);
            expect(url.includes("X-Amz-Signature")).toBe(true);
            expect(url.includes("X-Amz-Credential")).toBe(true);
            expect(url.includes("X-Amz-Algorithm")).toBe(true);
            expect(url.includes("X-Amz-SignedHeaders")).toBe(true);
          });
        });

        it("exists, write, size, unlink should work", async () => {
          const fullPath = randomUUID();
          const bucket = S3({
            ...s3Options,
            bucket: S3Bucket,
          });
          expect(await bucket.exists(fullPath)).toBe(false);

          await bucket.write(fullPath, "bun");
          expect(await bucket.exists(fullPath)).toBe(true);
          expect(await bucket.size(fullPath)).toBe(3);
          await bucket.unlink(fullPath);
          expect(await bucket.exists(fullPath)).toBe(false);
        });

        it("should be able to upload a slice", async () => {
          const filename = randomUUID();
          const fullPath = `s3://${S3Bucket}/${filename}`;
          const s3file = s3(fullPath, s3Options);
          await s3file.write("Hello Bun!");
          const slice = s3file.slice(6, 10);
          expect(await slice.text()).toBe("Bun!");
          expect(await s3file.text()).toBe("Hello Bun!");

          await s3file.write(slice);
          const text = await s3file.text();
          expect(text).toBe("Bun!");
          await s3file.unlink();
        });
      });
    });
  });
}
describe("s3-server", () => {
  const testDir = tempDirWithFiles("s3-credential-test", {
    "index.mjs": `
      import { s3, randomUUIDv7 } from "bun";
      import { expect } from "bun:test";
      const name = randomUUIDv7("hex") + ".txt";
      const s3file = s3.file(name);
      await s3file.write("Hello Bun!");
      try {
        const text = await s3file.text();
        expect(text).toBe("Hello Bun!");
        process.stdout.write(text);
      } finally {
        await s3file.unlink();
      }
    `,
  });
  describe("http endpoint should work when using env variables", () => {
    for (const endpoint of ["S3_ENDPOINT", "AWS_ENDPOINT"]) {
      it.concurrent(endpoint, async () => {
        const { stdout, stderr, exited } = Bun.spawn({
          cmd: [bunExe(), path.join(testDir, "index.mjs")],
          env: {
            ...bunEnv,
            // @ts-ignore
            [endpoint]: localCredentials.endpoint as string,
            "S3_BUCKET": localCredentials.bucket as string,
            "S3_REGION": localCredentials.region as string,
            "S3_ACCESS_KEY_ID": localCredentials.accessKeyId as string,
            "S3_SECRET_ACCESS_KEY": localCredentials.secretAccessKey as string,
          },
          stdout: "pipe",
          stderr: "pipe",
        });
        expect(await stderr.text()).toBe("");
        expect(await stdout.text()).toBe("Hello Bun!");
        expect(await exited).toBe(0);
      });
    }
  });

  describe.concurrent("should accept / or \\ in start and end of bucket name", () => {
    let bucketPrefixI = 0;
    for (let start of ["/", "\\", ""]) {
      for (let end of ["/", "\\", ""]) {
        let bucket = "buntest";
        if (start) {
          bucket = start + bucket;
        }
        if (end) {
          bucket += end;
        }
        it(`should work with ${start}${bucket}${end}`, async () => {
          const s3 = S3({
            ...localCredentials,
            bucket,
          });
          const file = s3.file(`${bucketPrefixI++} test.txt`);
          await file.write("Hello Bun!");
          const text = await file.text();
          expect(text).toBe("Hello Bun!");
          expect(await file.exists()).toBe(true);
          await file.unlink();
          expect(await file.exists()).toBe(false);
        });
      }
    }
  });

  // The ETag of a multipart object is a hash of the hashes of its parts, so it shows where they were cut.
  describe.concurrent("writer() cuts the UTF-8 bytes at partSize", () => {
    const partSize = 5 * 1024 * 1024;
    const md5 = (bytes: Uint8Array) => createHash("md5").update(bytes).digest();
    const pattern = (size: number) => Buffer.alloc(size, "0123456789abcdefghijklmnopqrstuvwxyz!");
    it.each<[string, () => (string | Uint8Array)[]]>([
      ["exactly one part", () => [pattern(partSize)]],
      ["odd sizes", () => [1, 4093, 3 << 20, 65537, (1 << 20) + 7, 3 << 20, 333, 4 << 20].map(pattern)],
      ["Latin-1 across a part", () => [pattern(partSize - 1), "é", "éa"]],
      ["UTF-16 across a part", () => [pattern(partSize - 2), "€", "€a"]],
      ["a surrogate pair across a part", () => [pattern(partSize - 3), "😀", "😀a"]],
      ["a lone surrogate across a part", () => [pattern(partSize - 1), "\ud83d", "\ude00a"]],
      ["long Latin-1 text", () => ["ab", Buffer.alloc(3 << 20, 0xe9).toString("latin1")]],
      ["long UTF-16 text", () => ["€" + Buffer.alloc(6 << 20, "😀").toString()]],
    ])("%s", async (name, makeChunks) => {
      const chunks = makeChunks();
      const file = S3(localCredentials).file(`cut ${name}`);
      const writer = file.writer({ partSize, queueSize: 2 });
      for (const chunk of chunks) writer.write(chunk);
      const written = await writer.end();

      const bytes = Buffer.concat(chunks.map(chunk => Buffer.from(chunk)));
      const parts: Buffer[] = [];
      for (let at = 0; at < bytes.length; at += partSize) parts.push(md5(bytes.subarray(at, at + partSize)));
      expect({ written, etag: (await file.stat()).etag }).toEqual({
        written: bytes.length,
        etag: `"${md5(Buffer.concat(parts)).toString("hex")}-${parts.length}"`,
      });
      await file.unlink();
    });
  });
});

describe.concurrent("s3 missing credentials", () => {
  async function assertMissingCredentials(fn: () => Promise<any>) {
    try {
      await fn();
      expect.unreachable();
    } catch (e: any) {
      expect(e?.code).toBe("ERR_S3_MISSING_CREDENTIALS");
    }
  }
  it("unlink", async () => {
    assertMissingCredentials(async () => {
      await Bun.s3.unlink("test");
    });
  });
  it("write", async () => {
    assertMissingCredentials(async () => {
      await Bun.s3.write("test", "test");
    });
  });
  it("exists", async () => {
    assertMissingCredentials(async () => {
      await Bun.s3.exists("test");
    });
  });
  it("size", async () => {
    assertMissingCredentials(async () => {
      await Bun.s3.size("test");
    });
  });
  it("stat", async () => {
    assertMissingCredentials(async () => {
      await Bun.s3.stat("test");
    });
  });
  it("presign", async () => {
    assertMissingCredentials(async () => {
      await Bun.s3.presign("test");
    });
  });
  it("file", async () => {
    assertMissingCredentials(async () => {
      await Bun.s3.file("test").text();
    });
    assertMissingCredentials(async () => {
      await Bun.s3.file("test").bytes();
    });
    assertMissingCredentials(async () => {
      await Bun.s3.file("test").json();
    });
    assertMissingCredentials(async () => {
      await Bun.s3.file("test").formData();
    });
    assertMissingCredentials(async () => {
      await Bun.s3.file("test").delete();
    });
    assertMissingCredentials(async () => {
      await Bun.s3.file("test").exists();
    });
    assertMissingCredentials(async () => {
      await Bun.s3.file("test").stat();
    });
  });
});

// Archive + S3 integration tests
describe("Archive with S3", () => {
  const credentials = localCredentials;

  it("writes archive to S3 via S3Client.write()", async () => {
    const client = new Bun.S3Client(credentials);
    const archive = new Bun.Archive({
      "hello.txt": "Hello from Archive!",
      "data.json": JSON.stringify({ test: true }),
    });

    const key = randomUUIDv7() + ".tar";
    await client.write(key, archive);

    // Verify by downloading and reading back
    const downloaded = await client.file(key).bytes();
    const readArchive = new Bun.Archive(downloaded);
    const files = await readArchive.files();

    expect(files.size).toBe(2);
    expect(await files.get("hello.txt")!.text()).toBe("Hello from Archive!");
    expect(await files.get("data.json")!.text()).toBe(JSON.stringify({ test: true }));

    // Cleanup
    await client.unlink(key);
  });

  it("writes archive to S3 via Bun.write() with s3:// URL", async () => {
    const archive = new Bun.Archive({
      "file1.txt": "content1",
      "dir/file2.txt": "content2",
    });

    const key = randomUUIDv7() + ".tar";
    const s3Url = `s3://${credentials.bucket}/${key}`;

    await Bun.write(s3Url, archive, {
      ...credentials,
    } as any);

    // Verify by downloading
    const s3File = Bun.file(s3Url, credentials);
    const downloaded = await s3File.bytes();
    const readArchive = new Bun.Archive(downloaded);
    const files = await readArchive.files();

    expect(files.size).toBe(2);
    expect(await files.get("file1.txt")!.text()).toBe("content1");
    expect(await files.get("dir/file2.txt")!.text()).toBe("content2");

    // Cleanup
    await s3File.delete();
  });

  it("writes archive with binary content to S3", async () => {
    const client = new Bun.S3Client(credentials);
    const binaryData = new Uint8Array([0x00, 0x01, 0x02, 0xff, 0xfe, 0xfd, 0x80, 0x7f]);
    const archive = new Bun.Archive({
      "binary.bin": binaryData,
    });

    const key = randomUUIDv7() + ".tar";
    await client.write(key, archive);

    // Verify binary data is preserved
    const downloaded = await client.file(key).bytes();
    const readArchive = new Bun.Archive(downloaded);
    const files = await readArchive.files();
    const extractedBinary = await files.get("binary.bin")!.bytes();

    expect(extractedBinary).toEqual(binaryData);

    // Cleanup
    await client.unlink(key);
  });

  it("writes large archive to S3", async () => {
    const client = new Bun.S3Client(credentials);

    // Create archive with multiple files
    const entries: Record<string, string> = {};
    for (let i = 0; i < 50; i++) {
      entries[`file${i.toString().padStart(3, "0")}.txt`] = `Content for file ${i}`;
    }
    const archive = new Bun.Archive(entries);

    const key = randomUUIDv7() + ".tar";
    await client.write(key, archive);

    // Verify
    const downloaded = await client.file(key).bytes();
    const readArchive = new Bun.Archive(downloaded);
    const files = await readArchive.files();

    expect(files.size).toBe(50);
    expect(await files.get("file000.txt")!.text()).toBe("Content for file 0");
    expect(await files.get("file049.txt")!.text()).toBe("Content for file 49");

    // Cleanup
    await client.unlink(key);
  });

  it("writes archive via s3File.write()", async () => {
    const client = new Bun.S3Client(credentials);
    const archive = new Bun.Archive({
      "test.txt": "Hello via s3File.write()!",
    });

    const key = randomUUIDv7() + ".tar";
    const s3File = client.file(key);
    await s3File.write(archive);

    // Verify
    const downloaded = await s3File.bytes();
    const readArchive = new Bun.Archive(downloaded);
    const files = await readArchive.files();

    expect(files.size).toBe(1);
    expect(await files.get("test.txt")!.text()).toBe("Hello via s3File.write()!");

    // Cleanup
    await s3File.delete();
  });
});

describe("s3 multipart upload id validation", () => {
  it("rejects a CreateMultipartUpload response whose upload id contains non-ASCII bytes", async () => {
    // The whole scenario runs in a subprocess so a misbehaving runtime cannot take down the test runner.
    const fixture = `
        const goodUploadId = "valid-upload-id-1234567890";
        function initiateXml(uploadIdBytes) {
          return Buffer.concat([
            Buffer.from("<InitiateMultipartUploadResult><Bucket>my_bucket</Bucket><Key>obj</Key><UploadId>"),
            uploadIdBytes,
            Buffer.from("</UploadId></InitiateMultipartUploadResult>"),
          ]);
        }
        const server = Bun.serve({
          port: 0,
          async fetch(req) {
            const isCreateMultipartUpload = req.method === "POST" && req.url.includes("?uploads=");
            if (isCreateMultipartUpload) {
              // The "malformed-id-object" key gets an upload id made entirely of bytes >= 0x80,
              // which no real S3 server returns. Everything else gets a normal ASCII upload id.
              const uploadId = req.url.includes("malformed-id-object")
                ? Buffer.alloc(1024, 0xff)
                : Buffer.from(goodUploadId);
              return new Response(initiateXml(uploadId), {
                status: 200,
                headers: { "Content-Type": "text/xml" },
              });
            }
            const isCompleteMultipartUpload = req.method === "POST" && req.url.includes("uploadId=");
            if (isCompleteMultipartUpload) {
              return new Response(
                '<CompleteMultipartUploadResult><Bucket>my_bucket</Bucket><Key>obj</Key><ETag>"etag"</ETag></CompleteMultipartUploadResult>',
                { status: 200, headers: { "Content-Type": "text/xml" } },
              );
            }
            return new Response(undefined, { status: 200, headers: { "ETag": '"etag"' } });
          },
        });

        const client = new Bun.S3Client({
          accessKeyId: "test",
          secretAccessKey: "test",
          region: "eu-west-3",
          bucket: "my_bucket",
          endpoint: server.url.href,
        });

        // One part size plus 1 MiB so the writer takes the multipart path instead of a single PUT.
        const part = Buffer.alloc(6 * 1024 * 1024, "a");

        {
          const writer = client.file("malformed-id-object").writer({ partSize: 5 * 1024 * 1024 });
          writer.write(part);
          try {
            await writer.end();
            console.log("malformed-id: resolved");
          } catch (err) {
            console.log("malformed-id: rejected", err?.code, "-", err?.message);
          }
        }

        {
          const writer = client.file("valid-id-object").writer({ partSize: 5 * 1024 * 1024 });
          writer.write(part);
          await writer.end();
          console.log("valid-id: resolved");
        }

        server.stop(true);
      `;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    // A server-supplied upload id containing non-ASCII bytes must surface as a normal S3 error
    // on the writer promise instead of terminating the process.
    expect(stdout).toContain("malformed-id: rejected UnknownError - Failed to initiate multipart upload");
    // A well-formed upload id still completes the multipart upload in the same process.
    expect(stdout).toContain("valid-id: resolved");
    expect(exitCode).toBe(0);
  }, 60_000);
});

describe("s3 upload stream body error", () => {
  // The readStreamIntoSink abrupt path dispatches a single-file PUT before
  // the pump promise rejects; the PUT's response callback must not read a
  // freed upload when fail() runs from the reject handler.
  it("does not UAF when a ReadableStream body errors after enqueue", async () => {
    const fixture = `
      const server = Bun.serve({
        port: 0,
        async fetch(req) {
          await req.arrayBuffer();
          return new Response(undefined, { status: 200, headers: { ETag: '"etag"' } });
        },
      });
      const client = new Bun.S3Client({
        accessKeyId: "test",
        secretAccessKey: "test",
        region: "eu-west-3",
        bucket: "my_bucket",
        endpoint: \`http://127.0.0.1:\${server.port}\`,
        virtualHostedStyle: false,
      });
      for (let i = 0; i < 5; i++) {
        const rs = new ReadableStream({
          async pull(controller) {
            controller.enqueue(new Uint8Array(1024));
            await Bun.sleep(1);
            controller.error(new Error("boom"));
          },
        });
        let caught = "none";
        try {
          await client.write("obj", new Request("https://example.com", { method: "PUT", body: rs }));
        } catch (e) { caught = e.message; }
        console.log("iter", i, caught);
        Bun.gc(true);
        await Bun.sleep(5);
      }
      server.stop(true);
      console.log("done");
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr }).toEqual({
      stdout: "iter 0 boom\niter 1 boom\niter 2 boom\niter 3 boom\niter 4 boom\ndone",
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });

  // A JS ReadableStream body that errors after some chunks. The pump closes the
  // sink with the error before the write() promise rejects; that close used to
  // be a clean end, which committed the buffered chunks as a complete
  // single-file PUT while the caller saw the rejection. The upload must be
  // aborted instead: no PUT for the object, and the promise rejects with the
  // source's own error.
  it.each([
    [
      "async pull",
      "await Bun.sleep(1); if (n++ < 2) controller.enqueue(new Uint8Array(1024)); else controller.error(new Error('boom'));",
      "rejected boom",
    ],
    [
      "sync pull",
      "if (n++ < 2) controller.enqueue(new Uint8Array(1024)); else controller.error(new Error('boom'));",
      "rejected boom",
    ],
    // error() with no reason still errors the stream; the sink must not read
    // the undefined reason as a clean close.
    [
      "error() without a reason",
      "if (n++ < 2) controller.enqueue(new Uint8Array(1024)); else controller.error();",
      "rejected ReadableStream ended with an error",
    ],
  ])("does not commit a PUT when a ReadableStream body errors after enqueue (%s)", async (_, pullBody, expected) => {
    const fixture = `
      const puts = {};
      const server = Bun.serve({
        port: 0,
        async fetch(req) {
          const key = new URL(req.url).pathname;
          puts[key] = (puts[key] ?? 0) + (await req.arrayBuffer()).byteLength;
          return new Response(undefined, { status: 200, headers: { ETag: '"etag"' } });
        },
      });
      const client = new Bun.S3Client({
        accessKeyId: "test",
        secretAccessKey: "test",
        region: "eu-west-3",
        bucket: "my_bucket",
        endpoint: \`http://127.0.0.1:\${server.port}\`,
        virtualHostedStyle: false,
      });
      let n = 0;
      const rs = new ReadableStream({
        async pull(controller) { ${pullBody} },
      });
      const outcome = await client.write("obj", rs).then(
        bytes => "resolved " + bytes,
        e => "rejected " + e.message,
      );
      // A healthy upload afterwards proves the client still works and, having
      // round-tripped through the same server, that no earlier PUT is pending.
      const after = await client.write("ok", "x");
      server.stop(true);
      console.log(JSON.stringify({ outcome, after, puts }));
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      // The S3 client honors the proxy environment; the stub is on loopback.
      env: { ...bunEnv, HTTP_PROXY: undefined, HTTPS_PROXY: undefined, http_proxy: undefined, https_proxy: undefined },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout.trim())).toEqual({
      outcome: expected,
      after: 1,
      puts: { "/my_bucket/ok": 1 },
    });
    expect(exitCode).toBe(0);
  });

  // A `type: "direct"` pull() ends the body through the sink controller's own
  // `close(error?)`. The argument is optional, so a falsy one is the same clean
  // close as `close()`: the bytes written so far are the object and the PUT
  // goes out. Only a truthy error aborts the upload.
  it.each([
    ["", "resolved 12", { "/my_bucket/obj": 12, "/my_bucket/ok": 1 }],
    ["undefined", "resolved 12", { "/my_bucket/obj": 12, "/my_bucket/ok": 1 }],
    ["null", "resolved 12", { "/my_bucket/obj": 12, "/my_bucket/ok": 1 }],
    ["false", "resolved 12", { "/my_bucket/obj": 12, "/my_bucket/ok": 1 }],
    ['""', "resolved 12", { "/my_bucket/obj": 12, "/my_bucket/ok": 1 }],
    ["new Error('boom')", "rejected boom", { "/my_bucket/ok": 1 }],
  ])("a direct stream body that calls controller.close(%s)", async (closeArg, expectedOutcome, expectedPuts) => {
    const fixture = `
      const puts = {};
      const server = Bun.serve({
        port: 0,
        async fetch(req) {
          const key = new URL(req.url).pathname;
          puts[key] = (puts[key] ?? 0) + (await req.arrayBuffer()).byteLength;
          return new Response(undefined, { status: 200, headers: { ETag: '"etag"' } });
        },
      });
      const client = new Bun.S3Client({
        accessKeyId: "test",
        secretAccessKey: "test",
        region: "eu-west-3",
        bucket: "my_bucket",
        endpoint: \`http://127.0.0.1:\${server.port}\`,
        virtualHostedStyle: false,
      });
      const rs = new ReadableStream({
        type: "direct",
        pull(controller) {
          controller.write("<b>hello</b>");
          controller.close(${closeArg});
        },
      });
      const outcome = await client.write("obj", new Response(rs)).then(
        bytes => "resolved " + bytes,
        e => "rejected " + e.message,
      );
      const after = await client.write("ok", "x");
      server.stop(true);
      console.log(JSON.stringify({ outcome, after, puts }));
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      // The S3 client honors the proxy environment; the stub is on loopback.
      env: { ...bunEnv, HTTP_PROXY: undefined, HTTPS_PROXY: undefined, http_proxy: undefined, https_proxy: undefined },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout.trim())).toEqual({
      outcome: expectedOutcome,
      after: 1,
      puts: expectedPuts,
    });
    expect(exitCode).toBe(0);
  });

  // A native ByteStream source (fetch response body) that errors mid-stream must
  // reject the s3.write() promise with the original JS error, not commit a
  // truncated PUT or reject with a generic UnknownError.
  it("rejects with the upstream error when a native ByteStream body fails mid-upload", async () => {
    const fixture = `
      const net = require("node:net");
      let putBytes = 0;
      const s3srv = Bun.serve({
        port: 0,
        async fetch(req) {
          if (req.method === "PUT") {
            putBytes += (await req.arrayBuffer()).byteLength;
          }
          return new Response(undefined, { status: 200, headers: { ETag: '"etag"' } });
        },
      });
      // Raw-socket source so we can drop the connection mid-body; the client's
      // fetch Response body is a native ByteStream that then errors with
      // ECONNRESET as a JS error.
      const source = net.createServer(sock => {
        sock.write(
          "HTTP/1.1 200 OK\\r\\nContent-Length: 65536\\r\\n\\r\\n" +
            Buffer.alloc(1024, 0x41).toString("latin1"),
        );
        setTimeout(() => sock.destroy(), 10);
      });
      await new Promise(r => source.listen(0, "127.0.0.1", r));
      const client = new Bun.S3Client({
        accessKeyId: "test",
        secretAccessKey: "test",
        region: "eu-west-3",
        bucket: "my_bucket",
        endpoint: \`http://127.0.0.1:\${s3srv.port}\`,
        virtualHostedStyle: false,
      });
      const upstream = await fetch(\`http://127.0.0.1:\${source.address().port}\`);
      let caught = null;
      try {
        await client.write("obj", upstream);
      } catch (e) {
        caught = { code: e.code, name: e.name };
      }
      s3srv.stop(true);
      source.close();
      console.log(JSON.stringify({ caught, putBytes }));
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    const { caught, putBytes } = JSON.parse(stdout.trim());
    // The upstream connection reset surfaces as the original error, not a
    // generic "UnknownError", and the upload is aborted rather than committed.
    expect(caught?.code).toBe("ECONNRESET");
    expect(putBytes).toBe(0);
    expect(exitCode).toBe(0);
  });

  // A fetch response body is a native ByteStream; passing it to s3.write must pipe it
  // into the S3 NetworkSink without buffering the whole object and without spinning.
  it("uploads a fetch response body via the native ByteStream -> NetworkSink path", async () => {
    const fixture = `
      const chunkSize = 64 * 1024;
      const chunkCount = 160; // ~10 MB
      const totalBytes = chunkSize * chunkCount;
      let received = 0;
      const server = Bun.serve({
        port: 0,
        async fetch(req) {
          const url = new URL(req.url);
          if (url.pathname === "/big") {
            let sent = 0;
            return new Response(
              new ReadableStream({
                type: "direct",
                async pull(controller) {
                  while (sent < chunkCount) {
                    controller.write(Buffer.alloc(chunkSize, 0x42));
                    sent++;
                    await controller.flush();
                  }
                  controller.close();
                },
              }),
            );
          }
          if (req.method === "POST" && url.search.includes("uploads")) {
            return new Response(
              '<?xml version="1.0"?><InitiateMultipartUploadResult><Bucket>my_bucket</Bucket><Key>obj</Key><UploadId>upload-1</UploadId></InitiateMultipartUploadResult>',
              { headers: { "content-type": "application/xml" } },
            );
          }
          if (req.method === "PUT") {
            const { byteLength } = await req.arrayBuffer();
            received += byteLength;
            return new Response(undefined, { status: 200, headers: { ETag: '"etag"' } });
          }
          if (req.method === "POST" && url.search.includes("uploadId")) {
            await req.arrayBuffer();
            return new Response(
              '<?xml version="1.0"?><CompleteMultipartUploadResult><ETag>"etag"</ETag></CompleteMultipartUploadResult>',
              { headers: { "content-type": "application/xml" } },
            );
          }
          return new Response(undefined, { status: 200, headers: { ETag: '"etag"' } });
        },
      });
      const client = new Bun.S3Client({
        accessKeyId: "test",
        secretAccessKey: "test",
        region: "eu-west-3",
        bucket: "my_bucket",
        endpoint: \`http://127.0.0.1:\${server.port}\`,
        virtualHostedStyle: false,
      });
      const upstream = await fetch(\`http://127.0.0.1:\${server.port}/big\`);
      // S3Client.write() does not accept a bare ReadableStream; passing the Response
      // routes BodyValue::Locked -> upload_stream(), which matches the native
      // ByteStream -> NetworkSink fast-path this test exercises.
      await client.write("obj", upstream);
      server.stop(true);
      console.log(JSON.stringify({ received, totalBytes }));
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    const { received, totalBytes } = JSON.parse(stdout.trim());
    expect(received).toBe(totalBytes);
    expect(exitCode).toBe(0);
  });
});

describe("presigned url signature", () => {
  function verifyPresignedUrl(presigned: string, credentials: { secretAccessKey: string; region: string }) {
    const url = new URL(presigned);
    const params = presigned.split("?")[1].split("&");
    const signature = params.find(p => p.startsWith("X-Amz-Signature="))!.slice("X-Amz-Signature=".length);
    const canonicalQuery = params.filter(p => !p.startsWith("X-Amz-Signature=")).join("&");
    const amzDate = params.find(p => p.startsWith("X-Amz-Date="))!.slice("X-Amz-Date=".length);
    const day = amzDate.slice(0, 8);
    const canonicalRequest = [
      "GET",
      url.pathname,
      canonicalQuery,
      `host:${url.host}\n`,
      "host",
      "UNSIGNED-PAYLOAD",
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
    const expected = createHmac("sha256", signingKey).update(stringToSign).digest("hex");
    return { signature, expected };
  }

  it("derives the signing key from each credential's own region and secret", () => {
    const commonOptions = {
      accessKeyId: "test-access-key",
      bucket: "bucket",
      endpoint: "https://s3.example.com",
    };
    const credentialsA = { ...commonOptions, region: "us-east-1", secretAccessKey: "collides3keys" };
    const credentialsB = { ...commonOptions, region: "us-east-1s3collide", secretAccessKey: "keys" };
    for (const credentials of [credentialsA, credentialsB, credentialsA, credentialsB]) {
      const client = new Bun.S3Client(credentials);
      const presigned = client.presign("credentials-test");
      const { signature, expected } = verifyPresignedUrl(presigned, credentials);
      expect(signature).toBe(expected);
    }
  });
});

// `dir/` is the folder marker of the S3 console, and another object than `dir`. Each test has a
// server of its own, which checks the SigV4 signature against the path it received.
describe("object key separators", () => {
  // `prefix` is what a path has before the key. `root` is what the request target has before it.
  const styles = {
    "path style": (server: S3Server) => ({
      options: server.clientOptions("bucket"),
      prefix: "",
      root: "/bucket/",
    }),
    "virtual hosted-style": (server: S3Server) => ({
      options: { ...server.clientOptions(), endpoint: server.virtualHostedUrl("bucket"), virtualHostedStyle: true },
      prefix: "",
      root: "/",
    }),
    "bucket in the path": (server: S3Server) => ({
      options: server.clientOptions(),
      prefix: "bucket/",
      root: "/bucket/",
    }),
    "s3:// URL": (server: S3Server) => ({
      options: server.clientOptions(),
      prefix: "s3://bucket/",
      root: "/bucket/",
    }),
  };

  /** What the server received: the request line, the key that it found there, and its error. */
  function received(server: S3Server) {
    return server.requests.map(({ operation, method, url, key, errorCode }) => ({
      request: `${operation}: ${method} ${new URL(url).pathname}`,
      key,
      error: errorCode,
    }));
  }

  describe.each(Object.keys(styles) as (keyof typeof styles)[])("%s", style => {
    // [the key as given, the key that is sent]: every trailing `/` stays, a leading `/` does not.
    it.concurrent.each([
      ["dir", "dir"],
      ["dir/", "dir/"],
      ["a/b/", "a/b/"],
      ["dir//", "dir//"],
      ["/dir/", "dir/"],
    ])("sends the key %j as %j", async (given, key) => {
      await using server = serve({ buckets: ["bucket"] });
      const { options, prefix, root } = styles[style](server);
      const client = new S3Client(options);
      const path = prefix + given;
      const url = "s3://" + (prefix && "bucket/") + given;

      await client.write(path, "value");
      const read = {
        exists: await client.exists(path),
        text: await client.file(path).text(),
        slice: await client.file(path).slice(0, 2).text(),
        stream: await new Response(client.file(path).stream()).text(),
        fetch: await (await fetch(url, { s3: options })).text(),
      };
      await fetch(url, { method: "PUT", body: "value", s3: options });
      await fetch(url, { method: "PUT", body: new Blob(["value"]).stream(), s3: options });
      await Bun.write(client.file(path), "value");
      await client.delete(path);

      const target = root + key;
      expect({ signed: new URL(client.presign(path)).pathname, read, received: received(server) }).toEqual({
        signed: target,
        read: { exists: true, text: "value", slice: "va", stream: "value", fetch: "value" },
        received: [
          { request: `PutObject: PUT ${target}`, key, error: undefined },
          { request: `HeadObject: HEAD ${target}`, key, error: undefined },
          { request: `GetObject: GET ${target}`, key, error: undefined },
          { request: `GetObject: GET ${target}`, key, error: undefined },
          { request: `GetObject: GET ${target}`, key, error: undefined },
          { request: `GetObject: GET ${target}`, key, error: undefined },
          { request: `PutObject: PUT ${target}`, key, error: undefined },
          { request: `PutObject: PUT ${target}`, key, error: undefined },
          { request: `PutObject: PUT ${target}`, key, error: undefined },
          { request: `DeleteObject: DELETE ${target}`, key, error: undefined },
        ],
      });
    });
  });

  it("delete of a folder marker leaves the object of the same name", async () => {
    await using server = serve({ buckets: ["bucket"] });
    const client = new S3Client(server.clientOptions("bucket"));
    await client.write("report", "the report");
    await client.write("report/", "");

    await client.delete("report/");
    expect({
      report: await client.file("report").text(),
      marker: await client.exists("report/"),
    }).toEqual({ report: "the report", marker: false });
  });

  it("each key that list() returns reads its own object", async () => {
    await using server = serve({ buckets: ["bucket"] });
    const client = new S3Client(server.clientOptions("bucket"));
    const objects = { "photos": "a file", "photos/": "", "photos/cat.txt": "a cat" };
    for (const [key, value] of Object.entries(objects)) await client.write(key, value);

    const listed = (await client.list()).contents!.map(entry => entry.key);
    const values = await Promise.all(listed.map(key => client.file(key).text()));
    expect(Object.fromEntries(listed.map((key, i) => [key, values[i]]))).toEqual(objects);
  });

  it("a multipart upload sends each part to the key", async () => {
    await using server = serve({ buckets: ["bucket"] });
    const client = new S3Client(server.clientOptions("bucket"));
    const partSize = 5 * 1024 * 1024;

    const writer = client.file("uploads/").writer({ partSize });
    writer.write(Buffer.alloc(partSize + 1, "a"));
    await writer.end();

    expect(received(server)).toEqual([
      { request: "CreateMultipartUpload: POST /bucket/uploads/", key: "uploads/", error: undefined },
      { request: "UploadPart: PUT /bucket/uploads/", key: "uploads/", error: undefined },
      { request: "UploadPart: PUT /bucket/uploads/", key: "uploads/", error: undefined },
      { request: "CompleteMultipartUpload: POST /bucket/uploads/", key: "uploads/", error: undefined },
    ]);
  });

  it("a leading separator and a trailing backslash are not part of the key", () => {
    // Nothing is sent to this endpoint: this test only signs.
    const client = new S3Client({
      accessKeyId: "test",
      secretAccessKey: "test",
      bucket: "bucket",
      endpoint: "https://s3.example.com",
    });
    const paths = ["/dir", "//dir", "\\dir", "dir\\"];
    expect(paths.map(path => new URL(client.presign(path)).pathname)).toEqual(paths.map(() => "/bucket/dir"));
    expect(["/dir", "\\dir", "dir\\"].map(path => client.file(path).name)).toEqual(["dir", "dir", "dir"]);
    expect(() => client.presign("/")).toThrow(expect.objectContaining({ code: "ERR_S3_INVALID_PATH" }));
  });
});

// Each test has a server of its own, which checks the SigV4 signature of each request.
describe.concurrent("long values", () => {
  const fill = (bytes: number, text: string) => Buffer.alloc(bytes, text).toString();
  const failed = (server: S3Server) =>
    server.requests.filter(it => it.errorCode).map(it => `${it.operation}: ${it.errorCode}`);
  // createBucket() stops at 63 bytes. Older buckets and those of other services have longer names.
  const addBucket = (server: S3Server, name: string) => server.buckets.set(name, server.createBucket("short-name"));

  it.each<{ name: string; key?: string; bucket?: string; credentials?: Partial<CredentialOptions> }>([
    { name: "a key of 114 CJK characters", key: fill(114 * 3, "文") },
    { name: "a key of 341 CJK characters", key: fill(341 * 3, "文") },
    { name: "a key of 1,023 bytes in folders", key: fill(1023, "a b/") },
    { name: "a key of 1,023 bytes with percent signs", key: fill(1023, "%20") },
    { name: "a bucket of 255 bytes", bucket: fill(255, "b") },
    { name: "a bucket of 255 bytes and a key of 1,023", bucket: fill(255, "b"), key: fill(1023, "k") },
    { name: "a session token of 4,096 bytes", credentials: { sessionToken: fill(4096, "abcdefghijklmnopqrst+/=") } },
    { name: "an access key of 4,096 bytes", credentials: { accessKeyId: fill(4096, "A") } },
  ])("$name", async ({ key = "key", bucket = "bucket", credentials }) => {
    await using server = serve({ credentials: { ...DEFAULT_CREDENTIALS, ...credentials } });
    addBucket(server, bucket);
    const client = new S3Client(server.clientOptions(bucket));

    await client.write(key, "value");
    const read = {
      exists: await client.exists(key),
      text: await client.file(key).text(),
      stream: await new Response(client.file(key).stream()).text(),
      list: (await client.list({ prefix: key })).contents?.map(it => it.key),
      presigned: await (await fetch(client.presign(key))).text(),
      redirect: await (await fetch(new Response(client.file(key)).headers.get("location")!)).text(),
    };
    await client.delete(key);

    expect({ read, failed: failed(server) }).toEqual({
      read: { exists: true, text: "value", stream: "value", list: [key], presigned: "value", redirect: "value" },
      failed: [],
    });
  });

  it("an endpoint with a path", async () => {
    const [bucket, key] = [fill(255, "b"), fill(1023, "k")];
    await using server = serve();
    addBucket(server, bucket);
    const endpoint = `${server.url}/${bucket}`;
    const client = new S3Client({ ...server.clientOptions(), endpoint, virtualHostedStyle: true });

    await client.write(key, "value");
    expect(await (await fetch(client.presign(key))).text()).toBe("value");
  });

  it("a bucket in the host name has 63 bytes at most", () => {
    const presign = (bucket: string) =>
      new S3Client({ ...DEFAULT_CREDENTIALS, bucket, endpoint: "", virtualHostedStyle: true }).presign("key");

    expect(new URL(presign(fill(63, "b"))).hostname).toStartWith(fill(63, "b") + ".s3.");
    expect(() => presign(fill(64, "b"))).toThrow(expect.objectContaining({ code: "ERR_S3_INVALID_PATH" }));
  });

  it("the contentDisposition and the type of a presigned URL", async () => {
    await using server = serve({ buckets: ["bucket"] });
    const client = new S3Client(server.clientOptions("bucket"));
    const contentDisposition = `attachment; filename*=UTF-8''${encodeURIComponent(fill(255, "文"))}`;
    const type = `text/plain; name="${fill(255, "n")}"`;

    await client.write("key", "value");
    const responses = await Promise.all([
      fetch(client.presign("key", { contentDisposition })),
      fetch(client.presign("key", { type })),
    ]);
    expect([responses[0].headers.get("content-disposition"), responses[1].headers.get("content-type")]).toEqual([
      contentDisposition,
      type,
    ]);
  });

  it.each([
    ["contentDisposition", "content-disposition"],
    ["contentEncoding", "content-encoding"],
  ])("the %s of an upload", async (option, header) => {
    await using server = serve({ buckets: ["bucket"] });
    const client = new S3Client(server.clientOptions("bucket"));
    const write = (value: string) => client.write("key", "value", { [option]: value }).catch(error => error.code);
    const value = fill(4096, "v");

    expect([await write(value), await write(fill(128 * 1024, "v"))]).toEqual([5, "ERR_S3_INVALID_SIGNATURE"]);
    expect(server.requests.map(it => [it.status, it.headers.get(header)])).toEqual([[200, value]]);
  });

  // A program can pass on what a client has sent, and signing copies it many times.
  const presignLimits = {
    type: "ERR_S3_INVALID_SIGNATURE",
    contentDisposition: "ERR_S3_INVALID_SIGNATURE",
    sessionToken: "ERR_S3_INVALID_SESSION_TOKEN",
    bucket: "ERR_S3_INVALID_PATH",
  };
  it.each(Object.entries(presignLimits))("the %s of a presigned URL has 16 KiB at most", (option, code) => {
    const longest = fill(16 * 1024, "a");
    const others = Object.fromEntries(Object.keys(presignLimits).map(name => [name, longest]));
    const client = new S3Client({ ...DEFAULT_CREDENTIALS, endpoint: "http://localhost" });
    const presign = (value: string) => client.presign(fill(341 * 3, "文"), { ...others, [option]: value });

    expect(presign(longest).split(longest)).toHaveLength(5);
    expect(() => presign(longest + "a")).toThrow(expect.objectContaining({ code }));
    expect(() => presign(longest.slice(2) + "!")).toThrow(expect.objectContaining({ code }));
  });

  it("the options of list()", async () => {
    await using server = serve({ buckets: ["bucket"] });
    const client = new S3Client(server.clientOptions("bucket"));
    const prefix = fill(340 * 3, "文");

    await Promise.all(["a", "b"].map(last => client.write(prefix + last, "value")));
    const { contents } = await client.list({ prefix, startAfter: prefix + "a" });
    expect(contents?.map(it => it.key)).toEqual([prefix + "b"]);
  });

  it("a multipart upload", async () => {
    const credentials = { ...DEFAULT_CREDENTIALS, sessionToken: fill(4096, "t") };
    await using server = serve({ buckets: ["bucket"], credentials });
    const client = new S3Client(server.clientOptions("bucket"));
    const partSize = 5 * 1024 * 1024;

    const writer = client.file(fill(341 * 3, "文")).writer({ partSize });
    writer.write(Buffer.alloc(partSize + 1, "a"));
    await writer.end();
    expect(server.requests.map(it => `${it.operation}: ${it.status}`)).toEqual([
      "CreateMultipartUpload: 200",
      "UploadPart: 200",
      "UploadPart: 200",
      "CompleteMultipartUpload: 200",
    ]);
  });

  // On macOS an argument of 1,024 bytes is refused as a path before it is read as a key.
  it.skipIf(MAX_PATH_BYTES <= 1024)("a key can have 1,024 bytes before it is encoded", async () => {
    await using server = serve({ buckets: ["bucket"] });
    const client = new S3Client(server.clientOptions("bucket"));
    const write = (key: string) => client.write(key, "value").catch(error => error.code);

    expect(await Promise.all([write(fill(1024, "é")), write(fill(1024, "é") + "a"), write(fill(1025, "a"))])).toEqual([
      5,
      "ERR_S3_INVALID_PATH",
      "ERR_S3_INVALID_PATH",
    ]);
  });

  // The escapes in the URL are encoded again: "文" is sent as 15 bytes, and S3 takes "%E6%96%87" for the name.
  it.each<[string, string, string, (server: S3Server) => S3Options | undefined]>([
    ["the URL", "s3://bucket/", "", () => undefined],
    ["the URL, 255 bytes", `s3://${fill(255, "b")}/`, "", () => ({})],
    ["the options", "s3://", "dir/", () => ({ bucket: "bucket" })],
    ["the endpoint", "s3://", "dir/", server => ({ endpoint: server.url + "/bucket", virtualHostedStyle: true })],
  ])("fetch() with the bucket in %s", async (_, prefix, folder, options) => {
    await using server = serve({ buckets: ["bucket"] });
    addBucket(server, fill(255, "b"));
    const fits = fill(68 * 3, "文") + fill(1024 - folder.length - 68 * 15, "a");
    const keys = [fits, fits + "a", fill(113 * 3, "文")];
    const { endpoint, accessKeyId, secretAccessKey } = server.clientOptions();
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "--no-env-file",
        "-e",
        `// A refused upload of a stream also rejects a promise that nobody holds.
        const unhandled = [];
        process.on("unhandledRejection", error => unhandled.push(error.code));
        process.on("exit", () => console.log("unhandled", ...unhandled));
        const s3 = ${JSON.stringify(options(server))};
        for (const url of ${JSON.stringify(keys.map(key => prefix + folder + key))}) {
          const stream = new Response("value").body.pipeThrough(new TransformStream());
          const results = [];
          for (const init of [{ method: "PUT", body: "value" }, { method: "PUT", body: stream }, { method: "GET" }])
            results.push(await fetch(url, { ...init, s3 }).then(it => it.status, it => it.code));
          console.log(...results);
        }`,
      ],
      env: {
        ...Object.fromEntries(Object.entries(bunEnv).filter(([name]) => !/^(S3|AWS)_/.test(name))),
        S3_ENDPOINT: endpoint,
        S3_ACCESS_KEY_ID: accessKeyId,
        S3_SECRET_ACCESS_KEY: secretAccessKey,
      },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect({ stdout: stdout.split("\n"), stderr, exitCode, sent: server.requests.map(it => it.key) }).toEqual({
      stdout: [
        "200 200 200",
        "ERR_S3_INVALID_PATH 500 ERR_S3_INVALID_PATH",
        "ERR_S3_INVALID_PATH 500 ERR_S3_INVALID_PATH",
        "unhandled ERR_S3_INVALID_PATH ERR_S3_INVALID_PATH",
        "",
      ],
      stderr: "",
      exitCode: 0,
      sent: Array(3).fill(folder + encodeURI(fits)),
    });
  });
});
