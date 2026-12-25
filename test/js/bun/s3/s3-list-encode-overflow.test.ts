import { S3Client } from "bun";
import { describe, expect, it } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

describe("S3Client.list() option encoding", () => {
  it.each(["prefix", "delimiter", "continuationToken", "startAfter"])(
    "should not panic when %s is longer than 1024 bytes when encoded",
    async key => {
      // S3 keys may be up to 1024 bytes; percent-encoding can triple that.
      // Previously a fixed 1024-byte stack buffer caused `std.debug.panic` on overflow.
      const value = Buffer.alloc(1024, " ").toString();
      await expect(new S3Client().list({ [key]: value })).rejects.toThrow();
    },
  );
});

describe("S3 object keys containing '?' or '#'", () => {
  it("includes the full object key in the presigned URL path", () => {
    // Keys are signed/encoded locally by presign(); no network request is made.
    const client = new S3Client({
      accessKeyId: "test",
      secretAccessKey: "test",
      bucket: "bucket",
      region: "us-east-1",
      endpoint: "https://s3.example.com",
    });

    // A key containing '?' must be percent-encoded into the signed path,
    // not cut off at the '?'.
    {
      const presigned = client.presign("confidential-report.pdf?x=.png");
      const url = new URL(presigned);
      expect(url.pathname).toBe("/bucket/confidential-report.pdf%3Fx%3D.png");
    }

    // A key containing '#' after a '/' must also keep the remainder.
    {
      const presigned = client.presign("reports/2024#final.pdf");
      const url = new URL(presigned);
      expect(url.pathname).toBe("/bucket/reports/2024%23final.pdf");
    }

    // Ordinary keys keep working as before.
    {
      const presigned = client.presign("plain-image.png");
      const url = new URL(presigned);
      expect(url.pathname).toBe("/bucket/plain-image.png");
    }
  });
});

describe("S3Client region option", () => {
  it.each(["us-east-1/other.example.com", "us-east-1?x", "us-east-1#x", "us east 1"])(
    "rejects the region %s because it is not a valid host name component",
    region => {
      const client = new S3Client({
        accessKeyId: "test",
        secretAccessKey: "test",
        bucket: "bucket",
        region,
      });
      expect(() => client.presign("key.txt")).toThrow("Invalid S3 endpoint");
    },
  );

  it("rejects a region that is not a valid host name component when using virtual hosted style", () => {
    const client = new S3Client({
      accessKeyId: "test",
      secretAccessKey: "test",
      bucket: "bucket",
      region: "us-east-1/other.example.com",
      virtualHostedStyle: true,
    });
    expect(() => client.presign("key.txt")).toThrow("Invalid S3 endpoint");
  });

  it("uses a valid region to build the default host", () => {
    const options = {
      accessKeyId: "test",
      secretAccessKey: "test",
      bucket: "bucket",
    };

    const valid = new S3Client({ ...options, region: "eu-central-1" });
    const url = new URL(valid.presign("key.txt"));
    expect(url.hostname).toBe("s3.eu-central-1.amazonaws.com");
    expect(url.pathname).toBe("/bucket/key.txt");

    const invalid = new S3Client({ ...options, region: "eu-central-1@other.example.com" });
    expect(() => invalid.presign("key.txt")).toThrow("Invalid S3 endpoint");
  });
});

it("guesses the signing region from the end of the host name", async () => {
  const regions = {
    "my-app-s3.s3.eu-west-1.amazonaws.com": "eu-west-1",
    "com.amazonaws.comprehend.s3.eu-west-1.amazonaws.com": "eu-west-1",
    "s3.eu-west-1.amazonaws.com/com.amazonaws.comprehend": "eu-west-1",
    "logs3.s3.amazonaws.com": "us-east-1",
    "b.s3.dualstack.eu-west-1.amazonaws.com": "eu-west-1",
    "b.s3-eu-west-1.amazonaws.com": "eu-west-1",
    "bucket.vpce-1a2b.s3.eu-west-1.vpce.amazonaws.com": "eu-west-1",
    "s3.cn-north-1.amazonaws.com.cn": "cn-north-1",
    "s3.eu-west-1.amazonaws.com": "eu-west-1",
    "s3-fips.us-east-2.amazonaws.com": "us-east-2",
    "b.s3-accelerate.amazonaws.com": "auto",
    "s3-proxy-123.eu-west-1.elb.amazonaws.com": "auto",
  };
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `for (const host of ${JSON.stringify(Object.keys(regions))}) {
        const client = new Bun.S3Client({ accessKeyId: "a", secretAccessKey: "b", endpoint: "https://" + host, virtualHostedStyle: true });
        console.log(new URL(client.presign("key.txt")).searchParams.get("X-Amz-Credential").split("/")[2]);
      }`,
    ],
    env: { ...bunEnv, AWS_REGION: undefined, AWS_DEFAULT_REGION: undefined, S3_REGION: undefined },
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout.trim().split("\n")).toEqual(Object.values(regions));
  expect(exitCode).toBe(0);
});

describe("S3Client endpoint option", () => {
  const options = {
    accessKeyId: "test",
    secretAccessKey: "test",
    bucket: "bucket",
    region: "us-east-1",
  };

  // presign() builds the request URL from the stored endpoint exactly like a
  // request would, without opening a connection, so the ports below are never dialed.
  it.each([
    "http://127.0.0.1:1#@127.0.0.1:2",
    "http://127.0.0.1:1\\@127.0.0.1:2",
    "http://127.0.0.1:1?@127.0.0.1:2",
    "http://user:p@ss@127.0.0.1:1",
    "http://user:@127.0.0.1:1",
    "http://user@127.0.0.1:1",
    "http://127.0.0.1:1/x/../prefix/",
    "http://127.1:1",
    "https://acct.supabase.co/storage/v1/s3",
    "https://[::1]:9000",
  ])("signs for the origin and path that new URL(%j) names", endpoint => {
    const expected = new URL(endpoint);
    const presigned = new S3Client({ ...options, endpoint }).presign("key.txt");
    // Compared as text: new URL(presigned) would hide a leaked userinfo, a raw
    // dot-segment or a non-canonical IPv4 spelling again.
    expect(presigned.split("?")[0]).toBe(`${expected.origin}${expected.pathname.replace(/\/$/, "")}/bucket/key.txt`);
  });

  it("defaults to https when the endpoint has no scheme", () => {
    const presigned = new S3Client({ ...options, endpoint: "s3.example.com" }).presign("key.txt");
    expect(presigned.split("?")[0]).toBe("https://s3.example.com/bucket/key.txt");
  });

  // The last four have a host only as written: new URL() reads none in them.
  it.each([
    "http://",
    " http://127.0.0.1:1",
    "/127.0.0.1:1",
    "file://localhost",
    "file://localhost/prefix",
    "s3:// ",
    "x://\t",
  ])("rejects the endpoint %j, which has no host", endpoint => {
    expect(() => new S3Client({ ...options, endpoint })).toThrow(
      expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }),
    );
  });

  // The guard is for a missing host, not for the scheme.
  it.each([
    ["s3://minio:9000", "https://minio:9000/bucket/key.txt"],
    ["file://minio/prefix", "https://minio/prefix/bucket/key.txt"],
    ["file://localhost:9000", "https://localhost:9000/bucket/key.txt"],
  ])("still signs for the host of %j", (endpoint, expected) => {
    expect(new S3Client({ ...options, endpoint }).presign("key.txt").split("?")[0]).toBe(expected);
  });

  it("applies the same parsing to S3_ENDPOINT", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", `console.log(new URL(Bun.s3.presign("key.txt")).host)`],
      env: {
        ...bunEnv,
        AWS_ENDPOINT: undefined,
        S3_ENDPOINT: "http://127.0.0.1:1#@127.0.0.1:2",
        S3_ACCESS_KEY_ID: "test",
        S3_SECRET_ACCESS_KEY: "test",
        S3_BUCKET: "bucket",
        S3_REGION: "us-east-1",
      },
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stdout).toBe("127.0.0.1:1\n");
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });
});

describe("S3_ENDPOINT and AWS_ENDPOINT", () => {
  // `shown` is what the message puts between the name of the variable and "has no host".
  const refused = (variable: string, shown?: string) =>
    `ERR_S3_INVALID_ENDPOINT: Invalid S3 endpoint. ${variable} ${shown === undefined ? "" : shown + " "}has no host`;
  const quoted = JSON.stringify;
  const aws = "https://s3.us-east-1.amazonaws.com/bucket/key.txt";
  const env = {
    ...bunEnv,
    S3_ENDPOINT: undefined,
    AWS_ENDPOINT: undefined,
    S3_ACCESS_KEY_ID: "test",
    S3_SECRET_ACCESS_KEY: "test",
    S3_BUCKET: "bucket",
    S3_REGION: "us-east-1",
  };

  /** Runs `script`, which prints one line of JSON. */
  async function run(
    script: string,
    options: { env?: Record<string, string | undefined>; cwd?: string; args?: string[] },
  ) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...(options.args ?? []), "-e", script],
      env: { ...env, ...options.env },
      cwd: options.cwd,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout: exitCode === 0 ? JSON.parse(stdout) : stdout, stderr, exitCode };
  }

  const attempt = `const attempt = sign => {
    try {
      return sign().split("?")[0];
    } catch (error) {
      return error.code + ": " + error.message;
    }
  };`;
  const presign = `${attempt} console.log(JSON.stringify(attempt(() => Bun.s3.presign("key.txt"))));`;

  // presign() and new Response() sign without a connection, so a build that reads
  // these as "no endpoint" prints an amazonaws.com URL here and dials nothing.
  it.concurrent.each([
    ["http://", quoted("http://")],
    [" http://127.0.0.1:9000", quoted(" http://127.0.0.1:9000")],
    ["http:///127.0.0.1:9000", quoted("http:///127.0.0.1:9000")],
    ["/127.0.0.1:9000", quoted("/127.0.0.1:9000")],
    ["<your-endpoint>", quoted("<your-endpoint>")],
    // What `docker run --env-file` passes for a quoted line.
    ['"http://127.0.0.1:9000"', quoted('"http://127.0.0.1:9000"')],
    ["'http://127.0.0.1:9000'", quoted("'http://127.0.0.1:9000'")],
    ["   ", quoted("   ")],
    ["file://localhost", quoted("file://localhost")],
    // The message shows the first 25 bytes of a long value.
    [" http://minio.internal:9000/storage/v1", quoted(" http://minio.internal:90") + "..."],
    // A value with an "@" can hold a password, so the message leaves it out.
    ["http://user:pass@", undefined],
    [" http://user:pass@127.0.0.1:9000", undefined],
  ])("S3_ENDPOINT=%j is refused when a request is signed", async (S3_ENDPOINT, shown) => {
    const script = `${attempt}
      const { S3Client } = Bun;
      // Nothing is signed yet: a client that names its own endpoint for each call keeps working.
      const client = new S3Client();
      const hosted = new S3Client({ virtualHostedStyle: true });
      const unset = new S3Client({ endpoint: "" });
      const endpoint = "http://127.0.0.1:1";
      console.log(JSON.stringify({
        "Bun.inspect(Bun.s3)": /endpoint: "([^"]*)"/.exec(Bun.inspect(Bun.s3))[1],
        "Bun.s3.presign": attempt(() => Bun.s3.presign("key.txt")),
        "Bun.s3.file": attempt(() => Bun.s3.file("key.txt").presign()),
        "new S3Client": attempt(() => client.presign("key.txt")),
        "S3Client.presign": attempt(() => S3Client.presign("key.txt")),
        "Bun.file": attempt(() => Bun.file("s3://bucket/key.txt").presign()),
        "new Response": attempt(() => new Response(Bun.s3.file("key.txt")).headers.get("location")),
        "virtualHostedStyle": attempt(() => hosted.presign("key.txt")),
        "endpoint: ''": attempt(() => unset.presign("key.txt")),
        "endpoint in the constructor": attempt(() => new S3Client({ endpoint }).presign("key.txt")),
        "endpoint in file()": attempt(() => Bun.s3.file("key.txt", { endpoint }).presign()),
        "endpoint in presign()": attempt(() => Bun.s3.presign("key.txt", { endpoint })),
      }));`;
    const error = refused("S3_ENDPOINT", shown);

    expect(await run(script, { env: { S3_ENDPOINT } })).toEqual({
      stdout: {
        "Bun.inspect(Bun.s3)": "<no host>",
        "Bun.s3.presign": error,
        "Bun.s3.file": error,
        "new S3Client": error,
        "S3Client.presign": error,
        "Bun.file": error,
        "new Response": error,
        "virtualHostedStyle": error,
        "endpoint: ''": error,
        "endpoint in the constructor": "http://127.0.0.1:1/bucket/key.txt",
        "endpoint in file()": "http://127.0.0.1:1/bucket/key.txt",
        "endpoint in presign()": "http://127.0.0.1:1/bucket/key.txt",
      },
      stderr: "",
      exitCode: 0,
    });
  });

  it.concurrent.each([
    [
      "a refused S3_ENDPOINT does not give way to AWS_ENDPOINT",
      { S3_ENDPOINT: "http://", AWS_ENDPOINT: "http://127.0.0.1:1" },
      refused("S3_ENDPOINT", quoted("http://")),
    ],
    [
      "S3_ENDPOINT is the one that is read when both are refused",
      { S3_ENDPOINT: "http://", AWS_ENDPOINT: "https://" },
      refused("S3_ENDPOINT", quoted("http://")),
    ],
    [
      "AWS_ENDPOINT is refused like S3_ENDPOINT",
      { AWS_ENDPOINT: "http://" },
      refused("AWS_ENDPOINT", quoted("http://")),
    ],
    [
      "an S3_ENDPOINT with a host hides an AWS_ENDPOINT without one",
      { S3_ENDPOINT: "http://127.0.0.1:1", AWS_ENDPOINT: "http://" },
      "http://127.0.0.1:1/bucket/key.txt",
    ],
    // An empty value is "no endpoint". It still hides AWS_ENDPOINT.
    ["an empty S3_ENDPOINT is AWS", { S3_ENDPOINT: "", AWS_ENDPOINT: "http://127.0.0.1:1" }, aws],
    // A pair of quotes is what `docker run --env-file` passes for a quoted empty value.
    ['S3_ENDPOINT="" is empty', { S3_ENDPOINT: '""', AWS_ENDPOINT: "http://127.0.0.1:1" }, aws],
    ["AWS_ENDPOINT='' is empty", { AWS_ENDPOINT: "''" }, aws],
    ["no endpoint is AWS", {}, aws],
    // A port is enough to be read as an endpoint. It was never read as AWS.
    ["a port without a host name is still an endpoint", { S3_ENDPOINT: "http://:9000" }, "http://:9000/bucket/key.txt"],
    [
      "a host under another scheme is still an endpoint",
      { S3_ENDPOINT: "s3://minio:9000" },
      "https://minio:9000/bucket/key.txt",
    ],
  ])("%s", async (_, endpoints, expected) => {
    expect(await run(presign, { env: endpoints })).toEqual({ stdout: expected, stderr: "", exitCode: 0 });
  });

  it.concurrent.each([
    [
      "S3_ENDPOINT that expands to a scheme alone is refused",
      "S3_ENDPOINT=http://${MINIO_HOST}\n",
      refused("S3_ENDPOINT", quoted("http://")),
    ],
    // The empty string is "no endpoint", also when a reference made it.
    ["S3_ENDPOINT that expands to nothing is AWS", "S3_ENDPOINT=${MINIO_URL}\n", aws],
    // The quote closes two lines later, so the value holds the line between. The message shows none of it.
    [
      "S3_ENDPOINT with an open quote is refused",
      'S3_ENDPOINT="\nAPI_SECRET=0123456789abcdef\nLOG_LEVEL="info"\n',
      refused("S3_ENDPOINT", quoted("") + "..."),
    ],
  ])("in a .env file, %s", async (_, dotenv, expected) => {
    using dir = tempDir("s3-endpoint-dotenv", { ".env": dotenv });

    expect(await run(presign, { cwd: String(dir), env: { MINIO_HOST: undefined, MINIO_URL: undefined } })).toEqual({
      stdout: expected,
      stderr: "",
      exitCode: 0,
    });
  });

  it("the message names the variable that was read, also after .env is read again", async () => {
    // With --env-file, the development server is what reads .env, after the endpoint was read.
    using dir = tempDir("s3-endpoint-late-dotenv", {
      ".env.docker": "AWS_ENDPOINT=http://${MINIO_HOST}\n",
      ".env": "S3_ENDPOINT=http://127.0.0.1:1\n",
      "bunfig.toml": '[serve.static]\nenv = "BUN_PUBLIC_*"\n',
      "index.html": "<!doctype html><html><body></body></html>",
    });
    const script = `import html from "./index.html";
      ${attempt}
      const before = attempt(() => Bun.s3.presign("key.txt"));
      using server = Bun.serve({ port: 0, development: true, routes: { "/": html } });
      await (await fetch(server.url)).text();
      console.log(JSON.stringify({ before, after: attempt(() => Bun.s3.presign("key.txt")) }));`;
    const error = refused("AWS_ENDPOINT", quoted("http://"));

    const { stdout, exitCode } = await run(script, {
      cwd: String(dir),
      args: ["--env-file=.env.docker"],
      env: { MINIO_HOST: undefined },
    });
    expect({ stdout, exitCode }).toEqual({ stdout: { before: error, after: error }, exitCode: 0 });
  });

  describe("a refused endpoint sends no request", () => {
    const script = `const attempt = async request => {
        try {
          const response = await request();
          return response instanceof Response ? response.status + " " + response.statusText + ": " + (await response.text()) : "no error";
        } catch (error) {
          return error.code + ": " + error.message;
        }
      };
      // fetch() with a stream body also reports its failure as a rejection that nothing handles.
      process.on("unhandledRejection", () => {});
      const file = Bun.s3.file("key.txt");
      console.log(JSON.stringify({
        "text": await attempt(() => file.text()),
        "stream": await attempt(() => file.stream().text()),
        "exists": await attempt(() => file.exists()),
        "stat": await attempt(() => file.stat()),
        "write": await attempt(() => file.write("data")),
        "writer": await attempt(async () => {
          const writer = file.writer();
          writer.write("data");
          await writer.end();
        }),
        // Not awaited: writer() itself throws. A writer that fails later can end with no error.
        "writer()": await attempt(() => void file.writer().end()),
        "delete": await attempt(() => file.delete()),
        "list": await attempt(() => Bun.s3.list()),
        "Bun.file": await attempt(() => Bun.file("s3://bucket/key.txt").text()),
        "Bun.write": await attempt(() => Bun.write("s3://bucket/key.txt", "data")),
        "fetch": await attempt(() => fetch("s3://bucket/key.txt")),
        "fetch with a stream body": await attempt(() =>
          fetch("s3://bucket/key.txt", {
            method: "PUT",
            body: new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode("data"));
                controller.close();
              },
            }),
          }),
        ),
      }));`;
    const endpoint = refused("S3_ENDPOINT", quoted("http://"));
    // A response can go to another machine, so its body does not show the variable.
    const outcomes = (error: string, status: string, body: string) => ({
      "text": error,
      "stream": error,
      "exists": error,
      "stat": error,
      "write": error,
      // writer() looks at the endpoint before anything looks at the keys.
      "writer": endpoint,
      "writer()": endpoint,
      "delete": error,
      "list": error,
      "Bun.file": error,
      "Bun.write": error,
      "fetch": error,
      "fetch with a stream body": `500 ${status}: ${body}`,
    });
    const missing = "Missing S3 credentials. 'accessKeyId', 'secretAccessKey', 'bucket', and 'endpoint' are required";

    it.each([
      ["with keys", {}, outcomes(endpoint, "ERR_S3_INVALID_ENDPOINT", "Invalid S3 endpoint")],
      [
        "without keys",
        {
          S3_ACCESS_KEY_ID: undefined,
          S3_SECRET_ACCESS_KEY: undefined,
          AWS_ACCESS_KEY_ID: undefined,
          AWS_SECRET_ACCESS_KEY: undefined,
        },
        outcomes("ERR_S3_MISSING_CREDENTIALS: " + missing, "ERR_S3_MISSING_CREDENTIALS", missing),
      ],
    ])("%s", async (_, keys, expected) => {
      // Every request of the child goes to this proxy, which refuses it: nothing leaves
      // this machine, also in a build that takes the endpoint for AWS.
      const requests: string[] = [];
      using proxy = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: {
          data(socket, data) {
            requests.push(data.toString().split("\r\n")[0]);
            socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
          },
        },
      });
      const url = `http://127.0.0.1:${proxy.port}`;

      const result = await run(script, {
        env: {
          S3_ENDPOINT: "http://",
          HTTP_PROXY: url,
          HTTPS_PROXY: url,
          http_proxy: url,
          https_proxy: url,
          NO_PROXY: undefined,
          no_proxy: undefined,
          ...keys,
        },
      });

      expect({ ...result, requests }).toEqual({ stdout: expected, stderr: "", exitCode: 0, requests: [] });
    });
  });
});

describe("S3 endpoints without a region component", () => {
  it("defaults the signing region to us-east-1", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `for (const endpoint of ["https://s3.amazonaws.com", "https://mybucket.s3.amazonaws.com"]) {
          const client = new Bun.S3Client({
            accessKeyId: "test",
            secretAccessKey: "test",
            bucket: "mybucket",
            endpoint,
          });
          const url = new URL(client.presign("key.txt"));
          console.log(url.hostname + " " + url.searchParams.get("X-Amz-Credential"));
        }`,
      ],
      env: { ...bunEnv, AWS_REGION: undefined, AWS_DEFAULT_REGION: undefined, S3_REGION: undefined },
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    const lines = stdout.trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^s3\.amazonaws\.com test\/\d{8}\/us-east-1\/s3\/aws4_request$/);
    expect(lines[1]).toMatch(/^mybucket\.s3\.amazonaws\.com test\/\d{8}\/us-east-1\/s3\/aws4_request$/);
    expect(exitCode).toBe(0);
  });
});
