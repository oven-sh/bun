import { describe, expect, test } from "bun:test";
import { readFileSync, symlinkSync } from "fs";
import { bunEnv, bunExe, bunRun, expiredTls, isWindows, tempDir, tls as tlsCert } from "harness";
import { once } from "node:events";
import net from "node:net";
import tls from "node:tls";
import { join } from "path";
import privateKey from "../../third_party/jsonwebtoken/priv.pem" with { type: "text" };
import publicKey from "../../third_party/jsonwebtoken/pub.pem" with { type: "text" };

describe("Bun.serve SSL validations", () => {
  const fixtures = [
    {
      label: "invalid key",
      tls: {
        key: privateKey.slice(100),
        cert: publicKey,
      },
    },
    {
      label: "invalid key #2",
      tls: {
        key: privateKey.slice(0, -20),
        cert: publicKey,
      },
    },
    {
      label: "invalid cert",
      tls: {
        key: privateKey,
        cert: publicKey.slice(0, -40),
      },
    },
    {
      label: "invalid cert #2",
      tls: [
        {
          key: privateKey,
          cert: publicKey,
          serverName: "error-mc-erroryface.com",
        },
        {
          key: privateKey,
          cert: publicKey.slice(0, -40),
          serverName: "error-mc-erroryface.co.uk",
        },
      ],
    },
    {
      label: "invalid serverName: missing serverName",
      tls: [
        {
          key: privateKey,
          cert: publicKey,
          serverName: "hello.com",
        },
        {
          key: privateKey,
          cert: publicKey,
        },
      ],
    },
    {
      label: "invalid serverName: empty serverName",
      tls: [
        {
          key: privateKey,
          cert: publicKey,
          serverName: "hello.com",
        },
        {
          key: privateKey,
          cert: publicKey,
          serverName: "",
        },
      ],
    },
  ];
  for (const development of [true, false]) {
    for (const fixture of fixtures) {
      test(`${fixture.label} ${development ? "development" : "production"}`, () => {
        expect(() => {
          Bun.serve({
            port: 0,
            tls: fixture.tls,
            fetch: () => new Response("Hello, world!"),
            development,
          });
        }).toThrow();
      });
    }
  }

  const validFixtures = [
    {
      label: "valid",
      tls: {
        key: privateKey,
        cert: publicKey,
      },
    },
    {
      label: "valid 2",
      tls: [
        {
          key: privateKey,
          cert: publicKey,
          serverName: "localhost",
        },
        {
          key: privateKey,
          cert: publicKey,
          serverName: "localhost2.com",
        },
      ],
    },
  ];
  for (const development of [true, false]) {
    for (const fixture of validFixtures) {
      test(`${fixture.label} ${development ? "development" : "production"}`, async () => {
        using server = Bun.serve({
          port: 0,
          tls: fixture.tls,
          fetch: () => new Response("Hello, world!"),
          development,
        });
        expect(server.url).toBeDefined();
        expect().pass();
        let serverNames = Array.isArray(fixture.tls) ? fixture.tls.map(({ serverName }) => serverName) : ["localhost"];

        for (const serverName of serverNames) {
          const res = await fetch(server.url, {
            headers: {
              Host: serverName,
            },
            tls: {
              rejectUnauthorized: false,
            },
            keepalive: false,
          });
          expect(res.status).toBe(200);
          expect(await res.text()).toBe("Hello, world!");
        }

        const res = await fetch(server.url, {
          headers: {
            Host: "badhost.com",
          },
          tls: {
            rejectUnauthorized: false,
          },
          keepalive: false,
        });
      });
    }
  }
});

test("server.reload() updates the routes for connections whose SNI matches a serverName", async () => {
  const hosts = ["localhost", "sni.example.com", "unmatched.example.com"];
  const bodies = async (path: string) =>
    Object.fromEntries(
      await Promise.all(
        hosts.map(async serverName => {
          const response = await fetch(`https://127.0.0.1:${server.port}${path}`, {
            tls: { rejectUnauthorized: false, serverName },
            keepalive: false,
          });
          return [serverName, await response.text()];
        }),
      ),
    );
  const all = (body: string) => Object.fromEntries(hosts.map(host => [host, body]));

  using server = Bun.serve({
    port: 0,
    tls: [
      { key: privateKey, cert: publicKey, serverName: "localhost" },
      { key: privateKey, cert: publicKey, serverName: "sni.example.com" },
    ],
    routes: {
      "/static-old": new Response("static-old"),
      "/fn-old": () => new Response("fn-old"),
    },
    fetch: () => new Response("fetch-old"),
  });
  expect(await bodies("/static-old")).toEqual(all("static-old"));
  expect(await bodies("/fn-old")).toEqual(all("fn-old"));

  server.reload({
    routes: {
      "/static-new": new Response("static-new"),
      "/fn-new": () => new Response("fn-new"),
    },
    fetch: () => new Response("fetch-new"),
  });
  expect(await bodies("/static-new")).toEqual(all("static-new"));
  expect(await bodies("/fn-new")).toEqual(all("fn-new"));
  expect(await bodies("/static-old")).toEqual(all("fetch-new"));
  expect(await bodies("/fn-old")).toEqual(all("fetch-new"));
});

describe("Bun.serve per-serverName client certificate policy", () => {
  const tlsFixtures = join(import.meta.dir, "..", "..", "node", "tls", "fixtures");
  const serverKey = readFileSync(join(tlsFixtures, "agent10-key.pem"), "utf8");
  const serverCert = readFileSync(join(tlsFixtures, "agent10-cert.pem"), "utf8");
  // ec10 chains to ca5; agent1 chains to ca1 and is not trusted by ca5.
  const clientCa = readFileSync(join(tlsFixtures, "ca5-cert.pem"), "utf8");
  const trustedClient = {
    key: readFileSync(join(tlsFixtures, "ec10-key.pem"), "utf8"),
    cert: readFileSync(join(tlsFixtures, "ec10-cert.pem"), "utf8"),
  };
  const untrustedClient = {
    key: readFileSync(join(tlsFixtures, "agent1-key.pem"), "utf8"),
    cert: readFileSync(join(tlsFixtures, "agent1-cert.pem"), "utf8"),
  };

  type ClientOptions = {
    key?: string;
    cert?: string;
    session?: Buffer;
    minVersion?: tls.SecureVersion;
    maxVersion?: tls.SecureVersion;
  };
  function request(port: number, servername: string, clientTls: ClientOptions = {}) {
    const { promise, resolve } = Promise.withResolvers<{ status: string; session: Buffer | undefined }>();
    const socket = tls.connect({ host: "127.0.0.1", port, servername, rejectUnauthorized: false, ...clientTls });
    let received = "";
    let session: Buffer | undefined;
    socket.on("secureConnect", () => {
      socket.write(`GET / HTTP/1.1\r\nHost: ${servername}\r\nConnection: close\r\n\r\n`);
    });
    socket.on("session", buf => (session ??= buf));
    socket.on("data", chunk => (received += chunk.toString()));
    // A rejected client sees either a clean close or a reset; both mean no response.
    socket.on("error", () => {});
    socket.on("close", () =>
      resolve({ status: received.split("\r\n")[0] || "connection closed without a response", session }),
    );
    return promise;
  }

  test("requestCert/rejectUnauthorized on a non-default serverName entry are enforced for that name only", async () => {
    using server = Bun.serve({
      port: 0,
      tls: [
        { key: serverKey, cert: serverCert },
        {
          serverName: "admin.example.com",
          key: serverKey,
          cert: serverCert,
          ca: clientCa,
          requestCert: true,
          rejectUnauthorized: true,
        },
        {
          serverName: "lenient.example.com",
          key: serverKey,
          cert: serverCert,
          ca: clientCa,
          requestCert: true,
          rejectUnauthorized: false,
        },
      ],
      fetch: req => new Response(`served ${req.headers.get("host")}`),
    });
    const { status: gatedNoCert } = await request(server.port!, "admin.example.com");
    const { status: gatedTrustedCert } = await request(server.port!, "admin.example.com", trustedClient);
    const { status: gatedUntrustedCert } = await request(server.port!, "admin.example.com", untrustedClient);
    const { status: lenientNoCert } = await request(server.port!, "lenient.example.com");
    const { status: defaultNoCert } = await request(server.port!, "localhost");
    expect({ gatedNoCert, gatedTrustedCert, gatedUntrustedCert, lenientNoCert, defaultNoCert }).toEqual({
      gatedNoCert: "connection closed without a response",
      gatedTrustedCert: "HTTP/1.1 200 OK",
      gatedUntrustedCert: "connection closed without a response",
      lenientNoCert: "HTTP/1.1 200 OK",
      defaultNoCert: "HTTP/1.1 200 OK",
    });
  });

  test("a serverName of more than 10 labels is selected at the handshake", async () => {
    // The native SNI tree used to stop matching at 10 labels, so the entry
    // was registered but the default certificate was served for it.
    const longName = "a.b.c.d.e.f.g.h.i.j.k.example";
    using server = Bun.serve({
      port: 0,
      tls: [
        { key: serverKey, cert: serverCert },
        {
          serverName: longName,
          key: serverKey,
          cert: serverCert,
          ca: clientCa,
          requestCert: true,
          rejectUnauthorized: true,
        },
      ],
      fetch: req => new Response(`served ${req.headers.get("host")}`),
    });
    const { status: noCert } = await request(server.port!, longName);
    const { status: trustedCert } = await request(server.port!, longName, trustedClient);
    expect({ noCert, trustedCert }).toEqual({
      noCert: "connection closed without a response",
      trustedCert: "HTTP/1.1 200 OK",
    });
  });

  // The client picks the SNI, so a spelling that misses the entry would skip its policy.
  test.each(["TLSv1.2", "TLSv1.3"] as const)(
    "a strict entry is enforced for every spelling of its name (%s)",
    async version => {
      const strict = { key: serverKey, cert: serverCert, ca: clientCa, requestCert: true, rejectUnauthorized: true };
      using server = Bun.serve({
        port: 0,
        tls: [
          { key: serverKey, cert: serverCert },
          { serverName: "Admin.Example.com", ...strict },
          { serverName: "*.gated.example", ...strict },
          { serverName: "\u00e9.example", ...strict },
        ],
        fetch: () => new Response("served"),
      });
      const spellings = [
        "admin.example.com",
        "ADMIN.EXAMPLE.COM",
        "aDmIn.eXaMpLe.CoM",
        "admin.example.com.",
        "ADMIN.EXAMPLE.COM.",
        "a.gated.example",
        "A.GATED.EXAMPLE",
        "a.Gated.Example.",
      ];
      const pinned = { minVersion: version, maxVersion: version };
      const outcomes = await Promise.all(
        spellings.map(async name => [
          name,
          (await request(server.port!, name, pinned)).status,
          (await request(server.port!, name, { ...pinned, ...untrustedClient })).status,
          (await request(server.port!, name, { ...pinned, ...trustedClient })).status,
        ]),
      );
      const closed = "connection closed without a response";
      expect(outcomes).toEqual(spellings.map(name => [name, closed, closed, "HTTP/1.1 200 OK"]));
      // Only A-Z folds: U+00E9 and U+00C9 differ by 0x20 in their last UTF-8 byte and stay two names.
      expect({
        registered: (await request(server.port!, "\u00e9.example", pinned)).status,
        other: (await request(server.port!, "\u00c9.example", pinned)).status,
      }).toEqual({ registered: closed, other: "HTTP/1.1 200 OK" });
    },
  );

  test.each(["TLSv1.2", "TLSv1.3"] as const)(
    "closes a refused client without waiting for its close_notify (%s)",
    async version => {
      using server = Bun.serve({
        port: 0,
        idleTimeout: 0,
        tls: { key: serverKey, cert: serverCert, ca: clientCa, requestCert: true, rejectUnauthorized: true },
        fetch: () => new Response("served"),
      });
      // allowHalfOpen keeps this side open after the server's close_notify, so the client never answers it.
      const refused = tls.connect({
        host: "127.0.0.1",
        port: server.port,
        rejectUnauthorized: false,
        allowHalfOpen: true,
        minVersion: version,
        maxVersion: version,
        ...untrustedClient,
      } as tls.ConnectionOptions);
      const closed = Promise.withResolvers<void>();
      refused.on("error", () => {});
      refused.on("close", () => closed.resolve());
      try {
        await once(refused, "end");
        // The kernel answers a write to a closed socket with a reset. As in Node, only a later write hears of it, and closes this side.
        const write = () => void refused.write("x", error => void (error || setImmediate(write)));
        write();
        await closed.promise;
      } finally {
        refused.destroy();
      }
    },
  );

  test("a session established on the open default name cannot be resumed to bypass a gated name", async () => {
    using server = Bun.serve({
      port: 0,
      tls: [
        { key: serverKey, cert: serverCert },
        {
          serverName: "admin.example.com",
          key: serverKey,
          cert: serverCert,
          ca: clientCa,
          requestCert: true,
          rejectUnauthorized: true,
        },
      ],
      fetch: req => new Response(`served ${req.headers.get("host")}`),
    });
    // Establish a resumable session on the open default name, then offer it on
    // the gated name without presenting a client certificate.
    const { status: defaultFresh, session } = await request(server.port!, "localhost");
    expect(session).toBeInstanceOf(Buffer);
    const { status: defaultResumed } = await request(server.port!, "localhost", { session });
    const { status: gatedResumed } = await request(server.port!, "admin.example.com", { session });
    expect({ defaultFresh, defaultResumed, gatedResumed }).toEqual({
      defaultFresh: "HTTP/1.1 200 OK",
      defaultResumed: "HTTP/1.1 200 OK",
      gatedResumed: "connection closed without a response",
    });
  });

  // agent3 (CN agent3) is a second certificate so a test can tell which
  // entry served the handshake.
  const otherKey = readFileSync(join(tlsFixtures, "agent3-key.pem"), "utf8");
  const otherCert = readFileSync(join(tlsFixtures, "agent3-cert.pem"), "utf8");
  const openEntry = { key: serverKey, cert: serverCert };
  const gatedEntry = {
    key: otherKey,
    cert: otherCert,
    ca: clientCa,
    requestCert: true,
    rejectUnauthorized: true,
  };

  function peerCN(port: number, servername: string) {
    const { promise, resolve, reject } = Promise.withResolvers<string>();
    const socket = tls.connect({ host: "127.0.0.1", port, servername, rejectUnauthorized: false });
    socket.on("secureConnect", () => {
      resolve((socket.getPeerCertificate()?.subject?.CN ?? "-") as string);
      socket.destroy();
    });
    socket.on("error", reject);
    socket.on("close", () => reject(new Error("closed before the handshake completed")));
    return promise;
  }

  // Each case lists two entries for admin.example.com. The later one sets a
  // client certificate policy. Like tls.Server#addContext(), the later entry
  // wins: the name serves agent3 and rejects a handshake with no client cert.
  const duplicateCases: [string, Parameters<typeof Bun.serve>[0]["tls"]][] = [
    [
      "a later entry with the same serverName replaces the earlier one",
      [
        { ...openEntry },
        { serverName: "admin.example.com", ...openEntry },
        { serverName: "admin.example.com", ...gatedEntry },
      ],
    ],
    [
      "a serverName with a trailing root dot names the same host",
      [
        { ...openEntry },
        { serverName: "admin.example.com", ...openEntry },
        { serverName: "admin.example.com.", ...gatedEntry },
      ],
    ],
    [
      "a serverName in another case names the same host",
      [
        { ...openEntry },
        { serverName: "admin.example.com", ...openEntry },
        { serverName: "ADMIN.Example.com", ...gatedEntry },
      ],
    ],
    [
      "a later entry replaces the default entry's own serverName",
      [
        { ...openEntry, serverName: "admin.example.com" },
        { serverName: "admin.example.com", ...gatedEntry },
      ],
    ],
  ];
  for (const [label, tlsConfig] of duplicateCases) {
    test(label, async () => {
      using server = Bun.serve({
        port: 0,
        tls: tlsConfig,
        fetch: req => new Response(`served ${req.headers.get("host")}`),
      });
      const servedCN = await peerCN(server.port!, "admin.example.com");
      const { status: gatedNoCert } = await request(server.port!, "admin.example.com");
      const { status: gatedTrustedCert } = await request(server.port!, "admin.example.com", trustedClient);
      const { status: defaultNoCert } = await request(server.port!, "localhost");
      expect({ servedCN, gatedNoCert, gatedTrustedCert, defaultNoCert }).toEqual({
        servedCN: "agent3",
        gatedNoCert: "connection closed without a response",
        gatedTrustedCert: "HTTP/1.1 200 OK",
        defaultNoCert: "HTTP/1.1 200 OK",
      });
    });
  }

  test("the last of three entries for one serverName wins", async () => {
    using server = Bun.serve({
      port: 0,
      tls: [
        { ...openEntry },
        { serverName: "admin.example.com", ...gatedEntry },
        { serverName: "admin.example.com", ...openEntry },
        { serverName: "admin.example.com.", key: otherKey, cert: otherCert },
      ],
      fetch: () => new Response("served"),
    });
    const servedCN = await peerCN(server.port!, "admin.example.com");
    const { status: noCert } = await request(server.port!, "admin.example.com");
    expect({ servedCN, noCert }).toEqual({ servedCN: "agent3", noCert: "HTTP/1.1 200 OK" });
  });

  test("a handshake still queued at a graceful stop() is served under its serverName entry", async () => {
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      tls: [
        { key: serverKey, cert: serverCert },
        {
          serverName: "admin.example.com",
          // A certificate of its own (CN=agent1), so the client can tell which entry answered.
          ...untrustedClient,
          ca: clientCa,
          requestCert: true,
          rejectUnauthorized: true,
        },
      ],
      fetch: () => new Response("members only"),
    });
    const raws: net.Socket[] = [];
    try {
      // The loop runs a few handshakes per iteration and queues the rest, so
      // ClientHellos sent in one go are not all processed when the first
      // handshake completes.
      for (let i = 0; i < 32; i++) raws.push(net.connect({ host: "127.0.0.1", port: server.port! }));
      for (const raw of raws) raw.on("error", () => {});
      await Promise.all(raws.map(raw => once(raw, "connect")));

      const firstHandshake = Promise.withResolvers<void>();
      // No client presents a certificate.
      const outcomes = raws.map(raw => {
        const { promise, resolve } = Promise.withResolvers<{ certificate: string; status: string }>();
        let certificate = "no handshake";
        let received = "";
        const socket = tls.connect({ socket: raw, servername: "admin.example.com", rejectUnauthorized: false }, () => {
          certificate = socket.getPeerCertificate().subject.CN as string;
          firstHandshake.resolve();
          socket.write("GET / HTTP/1.1\r\nHost: admin.example.com\r\nConnection: close\r\n\r\n");
        });
        socket.on("data", chunk => (received += chunk));
        socket.on("error", () => {});
        socket.on("close", () => resolve({ certificate, status: received.split("\r\n")[0] || "no response" }));
        return promise;
      });
      // If no handshake completes, every outcome settles and the assertions report them.
      await Promise.race([firstHandshake.promise, Promise.all(outcomes)]);
      server.stop();

      const settled = await Promise.all(outcomes);
      // Graceful stop may close a connection that has not started its
      // handshake ("no handshake"). It must not answer one under another entry.
      expect(
        settled.filter(o => o.status !== "no response" || !["agent1", "no handshake"].includes(o.certificate)),
      ).toEqual([]);
      expect(settled.filter(o => o.certificate === "agent1").length).toBeGreaterThan(0);
    } finally {
      server.stop(true);
      for (const raw of raws) raw.destroy();
    }
  });
});

test.each(["Bun.serve", "Bun.listen"] as const)("%s serves every identity of key/cert arrays", async api => {
  const read = (name: string) => readFileSync(join(import.meta.dir, "../../node/tls/fixtures", name), "utf8");
  const identities = {
    key: [read("agent1-key.pem"), read("ec10-key.pem")],
    cert: [read("agent1-cert.pem"), read("ec10-cert.pem")],
  };
  using server =
    api === "Bun.serve"
      ? Bun.serve({ port: 0, hostname: "127.0.0.1", tls: identities, fetch: () => new Response("ok") })
      : Bun.listen({ port: 0, hostname: "127.0.0.1", tls: identities, socket: { data() {} } });

  function served(options: tls.ConnectionOptions) {
    const { promise, resolve } = Promise.withResolvers<string>();
    const socket = tls.connect({ port: server.port, host: "127.0.0.1", rejectUnauthorized: false, ...options }, () => {
      resolve(socket.getPeerCertificate().subject.CN as string);
      socket.destroy();
    });
    socket.on("error", e => resolve((e as NodeJS.ErrnoException).code!));
    return promise;
  }
  expect({
    "TLS 1.2, ECDSA only": await served({ maxVersion: "TLSv1.2", ciphers: "ECDHE-ECDSA-AES128-GCM-SHA256" }),
    "TLS 1.2, RSA only": await served({ maxVersion: "TLSv1.2", ciphers: "ECDHE-RSA-AES128-GCM-SHA256" }),
    "TLS 1.3": await served({}),
    "TLS 1.3, RSA only": await served({ sigalgs: "rsa_pss_rsae_sha256" }),
  }).toEqual({
    "TLS 1.2, ECDSA only": "agent10.example.com",
    "TLS 1.2, RSA only": "agent1",
    "TLS 1.3": "agent10.example.com",
    "TLS 1.3, RSA only": "agent1",
  });
});

test.each(["Bun.serve", "Bun.listen"] as const)(
  "%s serves the last of two key/cert pairs of one key type",
  async api => {
    const read = (name: string) => readFileSync(join(import.meta.dir, "../../node/tls/fixtures", name), "utf8");
    for (const key of [
      [read("agent1-key.pem"), read("agent2-key.pem")],
      [read("agent2-key.pem"), read("agent1-key.pem")],
    ]) {
      const identities = { key, cert: [read("agent1-cert.pem"), read("agent2-cert.pem")] };
      using server =
        api === "Bun.serve"
          ? Bun.serve({ port: 0, hostname: "127.0.0.1", tls: identities, fetch: () => new Response("ok") })
          : Bun.listen({ port: 0, hostname: "127.0.0.1", tls: identities, socket: { data() {} } });
      const { promise, resolve, reject } = Promise.withResolvers<string>();
      const socket = tls.connect({ port: server.port, host: "127.0.0.1", rejectUnauthorized: false }, () =>
        resolve(socket.getPeerCertificate().subject.CN as string),
      );
      socket.on("error", reject);
      try {
        expect(await promise).toBe("agent2");
      } finally {
        socket.destroy();
      }
    }
  },
);

test("keyFile/certFile/caFile/dhParamsFile reject a path with a NUL byte instead of loading its prefix", () => {
  using dir = tempDir("bun-serve-ssl-nul", { "key.pem": tlsCert.key, "cert.pem": tlsCert.cert });
  const keyFile = join(String(dir), "key.pem");
  const certFile = join(String(dir), "cert.pem");
  const nul = "\0-does-not-exist";
  const thrown = (field: string) =>
    expect.objectContaining({
      code: "ERR_INVALID_ARG_VALUE",
      message: `TLSOptions.${field} must be a path without null bytes`,
    });
  for (const [field, options] of [
    ["keyFile", { keyFile: keyFile + nul, certFile }],
    ["certFile", { keyFile, certFile: certFile + nul }],
    ["caFile", { keyFile, certFile, caFile: certFile + nul }],
    ["dhParamsFile", { keyFile, certFile, dhParamsFile: certFile + nul }],
  ] as const) {
    expect(() => Bun.serve({ port: 0, tls: options, fetch: () => new Response("unreachable") })).toThrow(thrown(field));
    expect(() => Bun.listen({ hostname: "127.0.0.1", port: 0, tls: options, socket: { data() {} } })).toThrow(
      thrown(field),
    );
    expect(() => tls.createSecureContext(options as Bun.TLSOptions as tls.SecureContextOptions)).toThrow(thrown(field));
  }
  expect(() => Bun.serve({ port: 0, tls: { keyFile: "", certFile }, fetch: () => new Response() })).toThrow(
    "Unable to access keyFile path",
  );
});

// `linkdir/..` is `other`, where the key of the certificate is. Resolved as text it is the directory of another key.
test.skipIf(isWindows).each(["relative", "absolute"])(
  "keyFile reaches `..` through a symlink (%s path)",
  async kind => {
    using dir = tempDir("bun-serve-ssl-symlink", {
      "cert.pem": tlsCert.cert,
      "key.pem": expiredTls.key,
      "other/key.pem": tlsCert.key,
      "other/sub/.keep": "",
    });
    symlinkSync(join(String(dir), "other", "sub"), join(String(dir), "linkdir"));
    const script = `
    using server = Bun.serve({
      port: 0,
      tls: { keyFile: process.argv[1] + "linkdir/../key.pem", certFile: "./cert.pem" },
      fetch: () => new Response("served"),
    });
    console.log(await fetch(server.url, { tls: { caFile: "cert.pem" } }).then(res => res.text()));
  `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script, kind === "absolute" ? String(dir) + "/" : ""],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "served\n", stderr: "", exitCode: 0 });
  },
);

test.skipIf(isWindows)("a backslash is part of a name in keyFile, certFile and the cwd", async () => {
  using dir = tempDir("bun-serve-ssl-backslash", {
    "a\\b": {
      "key.pem": tlsCert.key,
      "c\\cert.pem": tlsCert.cert,
      "serve.js": String.raw`
        const tls = { keyFile: import.meta.dir + "/key.pem", certFile: "c\\cert.pem" };
        using server = Bun.serve({ port: 0, tls, fetch: () => new Response("served") });
        console.log(await (await fetch(server.url, { tls: { rejectUnauthorized: false } })).text());
      `,
    },
  });
  expect(await bunRun(join(String(dir), "a\\b", "serve.js"))).toSpawn("served");
});

test.skipIf(isWindows).each(["/", "\\"])("keyFile with a trailing %s is rejected", sep => {
  using dir = tempDir("bun-serve-ssl-slash", { "key.pem": tlsCert.key, "cert.pem": tlsCert.cert });
  const certFile = join(String(dir), "cert.pem");
  expect(() =>
    Bun.serve({ port: 0, tls: { keyFile: join(String(dir), "key.pem") + sep, certFile }, fetch: () => new Response() }),
  ).toThrow("Unable to access keyFile path");
});

describe.concurrent("client certificate policy", () => {
  async function run(NODE_TLS_REJECT_UNAUTHORIZED: string | undefined, policies: string[]) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), join(import.meta.dir, "tls-client-cert-policy-fixture.mjs"), ...policies],
      env: { ...bunEnv, NODE_TLS_REJECT_UNAUTHORIZED },
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    return { table: JSON.parse(stdout), exitCode };
  }
  // A client with no certificate | with one the server's `ca` did not issue | with one it issued.
  const rows = {
    "ca": ["anonymous", "anonymous", "anonymous"],
    "caFile": ["anonymous", "anonymous", "anonymous"],
    "ca, requestCert": [null, null, "agent10.example.com"],
    "ca, requestCert, rejectUnauthorized: false": ["anonymous", "agent2", "agent10.example.com"],
  };
  function everyServer(policies: (keyof typeof rows)[]) {
    const table = (namesItsPeer: boolean) =>
      Object.fromEntries(
        policies.flatMap(policy => {
          const row = rows[policy].map(peer => (peer ? `served ${namesItsPeer ? peer : "someone"}` : "refused"));
          return ["TLSv1.2", "TLSv1.3"].map(version => [`${policy} (${version})`, row.join(" | ")]);
        }),
      );
    return {
      "tls.createServer": table(true),
      "tls.createServer over a Duplex": table(true),
      "https.createServer": table(false),
      "Bun.serve": table(false),
      "Bun.serve serverName entry": table(false),
      "Bun.listen": table(true),
      "upgradeTLS({ isServer: true, tls })": table(true),
      "upgradeTLS({ isServer: true, secureContext })": table(true),
    };
  }

  test("no server asks for a certificate without requestCert", async () => {
    expect(await run(undefined, ["ca", "caFile"])).toEqual({ table: everyServer(["ca", "caFile"]), exitCode: 0 });
  }, 30_000);

  describe.each([undefined, "0"])("with NODE_TLS_REJECT_UNAUTHORIZED=%p", NODE_TLS_REJECT_UNAUTHORIZED => {
    test("every server enforces requestCert", async () => {
      const policies = ["ca, requestCert", "ca, requestCert, rejectUnauthorized: false"] as const;
      expect(await run(NODE_TLS_REJECT_UNAUTHORIZED, [...policies])).toEqual({
        table: everyServer([...policies]),
        exitCode: 0,
      });
    }, 30_000);

    test("a client that leaves rejectUnauthorized unset follows the variable", async () => {
      const off = NODE_TLS_REJECT_UNAUTHORIZED === "0";
      expect(await run(NODE_TLS_REJECT_UNAUTHORIZED, [])).toEqual({
        table: {
          "tls.connect": off ? "connected" : "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
          fetch: off ? "connected" : "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
          "Bun.connect": off ? "connected" : "closed",
        },
        exitCode: 0,
      });
    });
  });
});

// node:https passes the context it built in createServer() this way. No other server reads the key.
test("Bun.serve() ignores tls.secureContext", async () => {
  const pem = (name: string) => readFileSync(join(import.meta.dir, "../../node/test/fixtures/keys", name), "utf8");
  const secureContext = tls.createSecureContext({ key: pem("agent1-key.pem"), cert: pem("agent1-cert.pem") }).context;
  using server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    tls: { ...tlsCert, secureContext } as Bun.TLSOptions,
    fetch: () => new Response("ok"),
  });
  const client = tls.connect({ port: server.port, host: "127.0.0.1", ca: tlsCert.cert });
  await once(client, "secureConnect");
  const { CN } = client.getPeerCertificate().subject;
  client.destroy();
  expect(CN).toBe("server-bun");
});

describe("tls.minVersion and tls.maxVersion take node:tls's version names", () => {
  const serve = (bounds: Bun.TLSOptions) =>
    Bun.serve({ port: 0, hostname: "127.0.0.1", tls: { ...tlsCert, ...bounds }, fetch: () => new Response("ok") });

  test.each(["TLSv1.2", "TLSv1.3"] as const)("Bun.serve negotiates %s when it's both bounds", async version => {
    using server = serve({ minVersion: version, maxVersion: version });
    const client = tls.connect({ port: server.port, host: "127.0.0.1", ca: tlsCert.cert, servername: "localhost" });
    await once(client, "secureConnect");
    const negotiated = client.getProtocol();
    client.destroy();
    expect(negotiated).toBe(version);
  });

  test("fetch applies them", async () => {
    using server = serve({ minVersion: "TLSv1.3" });
    const request = (bounds: Bun.TLSOptions) =>
      fetch(`https://localhost:${server.port}/`, { tls: { ca: tlsCert.cert, ...bounds } }).then(
        response => response.text(),
        () => "refused",
      );
    expect([await request({ minVersion: "TLSv1.3" }), await request({ maxVersion: "TLSv1.2" })]).toEqual([
      "ok",
      "refused",
    ]);
  });

  test("a number that is no protocol code leaves the default bounds", async () => {
    const versions = ["TLSv1", "TLSv1.1", "TLSv1.2", "TLSv1.3"] as const;
    // The versions that a client pinned to one version at a time gets.
    const accepted = async (bounds: object) => {
      using server = serve(bounds);
      const got: string[] = [];
      for (const version of versions) {
        const { promise, resolve } = Promise.withResolvers<boolean>();
        const client = tls
          .connect({
            port: server.port,
            host: "127.0.0.1",
            ca: tlsCert.cert,
            servername: "localhost",
            minVersion: version,
            maxVersion: version,
            ciphers: "ALL",
          })
          .on("secureConnect", () => resolve(true))
          .on("error", () => resolve(false));
        if (await promise) got.push(version);
        client.destroy();
      }
      return got;
    };
    // The clients do speak TLS 1.0 and 1.1.
    expect(await accepted({ minVersion: "TLSv1" })).toEqual([...versions]);
    for (const code of [5, 0x0305]) {
      expect(await accepted({ minVersion: code })).toEqual(["TLSv1.2", "TLSv1.3"]);
      expect(await accepted({ maxVersion: code })).toEqual(["TLSv1.2", "TLSv1.3"]);
    }
  });

  test("another string throws ERR_TLS_INVALID_PROTOCOL_VERSION", () => {
    expect(() => serve({ minVersion: "TLSv9" as any })).toThrow(
      expect.objectContaining({
        code: "ERR_TLS_INVALID_PROTOCOL_VERSION",
        message: '"TLSv9" is not a valid minimum TLS protocol version',
      }),
    );
  });
});

// Sanitizer and debug builds do not hand freed memory back as it was, so only a release build can fail these.
test.concurrent.each([
  ["key", "{ key: latin1 }", "ERR_OSSL_PEM_NO_START_LINE"],
  ["key in a 16-bit string", "{ key: utf16 }", "ERR_OSSL_PEM_NO_START_LINE"],
  ["key in a Buffer", "{ key: bytes }", "ERR_OSSL_PEM_NO_START_LINE"],
  ["key after a NUL", "{ key: afterNul }", "ERR_OSSL_PEM_NO_START_LINE"],
  ["key in a file", `{ key: Bun.file("small") }`, "ERR_OSSL_PEM_NO_START_LINE"],
  ["key in a file larger than the first read", `{ key: Bun.file("large") }`, "ERR_OSSL_PEM_NO_START_LINE"],
  ["passphrase", `{ ...${JSON.stringify(tlsCert)}, passphrase: latin1 }`, undefined],
])("a TLS %s leaves no copy in freed memory", async (_, options, error) => {
  using dir = tempDir("tls-secret", { small: Buffer.alloc(3000, "K"), large: Buffer.alloc(300_000, "K") });
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const bytes = Buffer.alloc(3000, "K");
        // Globals, so that they are never freed themselves.
        globalThis.latin1 = bytes.toString("latin1");
        globalThis.afterNul = Buffer.alloc(3000, "K").fill(0, 1, 2);
        const utf16 = Buffer.alloc(6000, "K\\0").fill("\\u2603", 5998, 6000, "utf16le").toString("utf16le");
        function isInFreedMemory() {
          const blocks = [3000, 3001, 6000, 256 * 1024, 300_000].flatMap(size =>
            Array.from({ length: 16 }, () => Buffer.allocUnsafeSlow(size)),
          );
          return blocks.some(block => block.includes(bytes.subarray(0, 100)));
        }
        const before = isInFreedMemory();
        Bun.gc(true);
        let error;
        try {
          Bun.serve({ port: 0, fetch() {}, tls: ${options} }).stop(true);
        } catch (e) {
          error = String(e.code);
        }
        console.log(JSON.stringify({ before, error, after: isInFreedMemory() }));
      `,
    ],
    cwd: String(dir),
    env: bunEnv,
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(JSON.parse(stdout)).toEqual({ before: false, error, after: false });
  expect(exitCode).toBe(0);
});

describe("Bun.serve reload() applies single-object tls", () => {
  const tlsFixtures = join(import.meta.dir, "..", "..", "node", "tls", "fixtures");
  const pem = (name: string) => readFileSync(join(tlsFixtures, name), "utf8");
  const agent1 = { key: pem("agent1-key.pem"), cert: pem("agent1-cert.pem") };
  const agent3 = { key: pem("agent3-key.pem"), cert: pem("agent3-cert.pem") };
  const ca1 = pem("ca1-cert.pem");
  const ca2 = pem("ca2-cert.pem");

  function connect(port: number, options: tls.ConnectionOptions = {}) {
    return new Promise<tls.TLSSocket>((resolve, reject) => {
      const socket = tls.connect({ host: "127.0.0.1", port, rejectUnauthorized: false, ...options }, () =>
        resolve(socket),
      );
      socket.once("error", reject);
      socket.once("close", () => reject(new Error("closed before secureConnect")));
    });
  }

  async function peerCN(port: number, options: tls.ConnectionOptions = {}) {
    const socket = await connect(port, options);
    try {
      return socket.getPeerCertificate().subject?.CN;
    } finally {
      socket.destroy();
    }
  }

  // One request, then the status line, or "closed" when the client was rejected.
  function request(port: number, client: { key: string; cert: string }) {
    return new Promise<string>(resolve => {
      const socket = tls.connect({ host: "127.0.0.1", port, rejectUnauthorized: false, ...client });
      let received = "";
      socket.on("secureConnect", () => socket.write("GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"));
      socket.on("data", chunk => (received += chunk));
      // A rejected client sees a close or a reset; both mean no response.
      socket.on("error", () => {});
      socket.on("close", () => resolve(received.split("\r\n")[0] || "closed"));
    });
  }

  test("reload() rotates the default certificate", async () => {
    using server = Bun.serve({ port: 0, hostname: "127.0.0.1", tls: agent1, fetch: () => new Response("ok") });
    expect(await peerCN(server.port)).toBe("agent1");
    server.reload({ tls: agent3 });
    expect(await peerCN(server.port)).toBe("agent3");
    // Reloading without tls keeps the last applied certificate.
    server.reload({ fetch: () => new Response("next") });
    expect(await peerCN(server.port)).toBe("agent3");
  });

  test("reload() rotates a single-object tls with serverName", async () => {
    using server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      tls: { ...agent1, serverName: "localhost" },
      fetch: () => new Response("ok"),
    });
    expect(await peerCN(server.port, { servername: "localhost" })).toBe("agent1");
    server.reload({ tls: agent3 });
    expect(await peerCN(server.port, { servername: "localhost" })).toBe("agent3");
  });

  test("reload() with invalid tls throws and keeps the old context and handler", async () => {
    using server = Bun.serve({ port: 0, hostname: "127.0.0.1", tls: agent1, fetch: () => new Response("old") });
    expect(() => server.reload({ tls: { key: "bad", cert: "bad" }, fetch: () => new Response("new") })).toThrowWithCode(
      Error,
      "ERR_OSSL_PEM_NO_START_LINE",
    );
    expect(() => server.reload({ tls: { key: agent3.key, cert: agent1.cert } })).toThrowWithCode(
      Error,
      "ERR_OSSL_X509_KEY_VALUES_MISMATCH",
    );
    expect(await peerCN(server.port)).toBe("agent1");
    const response = await fetch(server.url, { tls: { rejectUnauthorized: false }, keepalive: false });
    expect(await response.text()).toBe("old");
  });

  test("an established connection keeps its context across a reload", async () => {
    using server = Bun.serve({ port: 0, hostname: "127.0.0.1", tls: agent1, fetch: () => new Response("ok") });
    const socket = await connect(server.port);
    try {
      expect(socket.getPeerCertificate().subject?.CN).toBe("agent1");
      server.reload({ tls: agent3 });
      const response = await new Promise<string>((resolve, reject) => {
        let received = "";
        socket.on("data", chunk => (received += chunk));
        socket.on("error", reject);
        socket.on("close", () => resolve(received));
        socket.write("GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
      });
      const [head, body] = response.split("\r\n\r\n");
      expect(head.split("\r\n")[0]).toBe("HTTP/1.1 200 OK");
      expect(body).toBe("ok");
    } finally {
      socket.destroy();
    }
    expect(await peerCN(server.port)).toBe("agent3");
  });

  test("reload() rotates the client ca for mTLS", async () => {
    using server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      tls: { ...tlsCert, ca: ca1, requestCert: true, rejectUnauthorized: true },
      fetch: () => new Response("ok"),
    });
    expect(await request(server.port, agent1)).toBe("HTTP/1.1 200 OK");
    expect(await request(server.port, agent3)).toBe("closed");
    server.reload({ tls: { ...tlsCert, ca: ca2, requestCert: true, rejectUnauthorized: true } });
    expect(await request(server.port, agent3)).toBe("HTTP/1.1 200 OK");
    expect(await request(server.port, agent1)).toBe("closed");
  });

  test("reload() rotates certificates read from files", async () => {
    using dir = tempDir("reload-tls", { "key.pem": agent1.key, "cert.pem": agent1.cert });
    const tls = { keyFile: join(String(dir), "key.pem"), certFile: join(String(dir), "cert.pem") };
    using server = Bun.serve({ port: 0, hostname: "127.0.0.1", tls, fetch: () => new Response("ok") });
    expect(await peerCN(server.port)).toBe("agent1");
    await Bun.write(join(String(dir), "key.pem"), agent3.key);
    await Bun.write(join(String(dir), "cert.pem"), agent3.cert);
    server.reload({ tls });
    expect(await peerCN(server.port)).toBe("agent3");
  });

  test("a multi-serverName tls still beats a wildcard entry with its default name", async () => {
    using server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      tls: [
        { ...agent1, serverName: "api.example.com" },
        { ...agent3, serverName: "*.example.com" },
      ],
      fetch: () => new Response("ok"),
    });
    expect(await peerCN(server.port, { servername: "api.example.com" })).toBe("agent1");
    expect(await peerCN(server.port, { servername: "other.example.com" })).toBe("agent3");
  });

  test("http2 stays negotiated after a tls reload", async () => {
    using server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      tls: agent1,
      http2: true,
      fetch: () => new Response("ok"),
    });
    const options = { ALPNProtocols: ["h2", "http/1.1"] };
    const before = await connect(server.port, options);
    try {
      expect(before.alpnProtocol).toBe("h2");
    } finally {
      before.destroy();
    }
    server.reload({ tls: agent3 });
    const after = await connect(server.port, options);
    try {
      expect(after.alpnProtocol).toBe("h2");
      expect(after.getPeerCertificate().subject?.CN).toBe("agent3");
    } finally {
      after.destroy();
    }
  });

  test("reloading tls onto a plain HTTP server warns and keeps serving plain", async () => {
    const { stdout, stderr, exitCode } = await bunRun([
      "-e",
      `using server = Bun.serve({ port: 0, fetch: () => new Response("ok") });
       server.reload({ tls: ${JSON.stringify(agent1)} });
       console.log(await (await fetch(server.url)).text());`,
    ]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "ok",
      stderr: "warn: A running HTTP server keeps its non-TLS mode. Restart it to enable `tls`.",
      exitCode: 0,
    });
  });

  test("a changed tls on a multi-serverName server warns about the pinned entries", async () => {
    const { stdout, stderr, exitCode } = await bunRun([
      "-e",
      `using server = Bun.serve({
         port: 0,
         tls: [
           { ...${JSON.stringify(agent1)}, serverName: "a.example.com" },
           { ...${JSON.stringify(agent3)}, serverName: "b.example.com" },
         ],
         fetch: () => new Response("ok"),
       });
       server.reload({ tls: ${JSON.stringify(agent3)} });
       console.log("done");`,
    ]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "done",
      stderr: "warn: A running server keeps its serverName certificates. Restart it to apply them.",
      exitCode: 0,
    });
  });

  test("repeated tls reloads do not leak contexts", async () => {
    // In a process of its own: a count taken here would include what earlier tests left for the GC.
    const script = `
      const { sslCtxLiveCount } = require("bun:internal-for-testing");
      const agent1 = ${JSON.stringify(agent1)};
      const agent3 = ${JSON.stringify(agent3)};
      let configs = 0;
      // A config no other call has, so each reload builds an SSL_CTX of its own.
      const own = options => ({ ...options, passphrase: String(configs++) });
      const turn = () => new Promise(resolve => setImmediate(resolve));
      // Wrappers of replaced contexts die on GC; wait for the count to stop moving.
      async function settled() {
        let last = sslCtxLiveCount();
        for (let i = 0; i < 100; i++) {
          Bun.gc(true);
          await turn();
          const now = sslCtxLiveCount();
          if (now === last) return now;
          last = now;
        }
        return last;
      }
      const server = Bun.serve({ port: 0, tls: own(agent1), fetch: () => new Response("ok") });
      for (let i = 0; i < 5; i++) server.reload({ tls: own(i % 2 ? agent1 : agent3) });
      const first = await settled();
      for (let i = 0; i < 20; i++) server.reload({ tls: own(i % 2 ? agent1 : agent3) });
      const second = await settled();
      server.stop(true);
      const stopped = await settled();
      console.log(JSON.stringify({ growth: second - first, droppedOnStop: second - stopped }));
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const result = JSON.parse(stdout || "null");
    expect({ stderr, growth: result?.growth }).toEqual({ stderr: "", growth: 0 });
    expect(result?.droppedOnStop).toBeGreaterThanOrEqual(1);
    expect(exitCode).toBe(0);
  });
});
