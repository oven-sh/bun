import { addBlockedSPKIForTesting, canonicalizeIP, clearBlockedSPKIsForTesting } from "bun:internal-for-testing";
import { bunEnv, bunExe, tempDir } from "harness";
import { createTest } from "node-harness";
import { createHash, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import {
  connect,
  createServer,
  getCACertificates,
  rootCertificates,
  type ConnectionOptions,
  type Server,
  type TlsOptions,
  type TLSSocket,
} from "tls";
const { afterEach, describe, expect } = createTest(import.meta.path);

describe("NodeTLS.cpp", () => {
  test("canonicalizeIP", () => {
    expect(canonicalizeIP("127.0.0.1")).toBe("127.0.0.1");
    expect(canonicalizeIP("10.1.0.1")).toBe("10.1.0.1");
    expect(canonicalizeIP("::1")).toBe("::1");
    expect(canonicalizeIP("fe80:0:0:0:0:0:0:1")).toBe("fe80::1");
    expect(canonicalizeIP("fe80:0:0:0:0:0:0:0")).toBe("fe80::");
    expect(canonicalizeIP("fe80::0000:0010:0001")).toBe("fe80::10:1");
    expect(canonicalizeIP("0001:2222:3333:4444:5555:6666:7777:0088")).toBe("1:2222:3333:4444:5555:6666:7777:88");

    expect(canonicalizeIP("0001:2222:3333:4444:5555:6666::")).toBe("1:2222:3333:4444:5555:6666::");

    expect(canonicalizeIP("a002:B12:00Ba:4444:5555:6666:0:0")).toBe("a002:b12:ba:4444:5555:6666::");

    // IPv4 address represented in IPv6
    expect(canonicalizeIP("0:0:0:0:0:ffff:c0a8:101")).toBe("::ffff:192.168.1.1");

    expect(canonicalizeIP("::ffff:192.168.1.1")).toBe("::ffff:192.168.1.1");
  });

  test("canonicalizeIP shortens the first of the longest runs of zeros", () => {
    const expected: Record<string, string> = {
      "0:0:0:0:0:0:0:0": "::",
      "0:0:0:0:0:0:0:2": "::2",
      "0:0:0:0:0:0:0:ffff": "::ffff",
      "0:0:0:0:0:0:1:0": "::0.1.0.0",
      "0:0:0:0:0:0:102:304": "::1.2.3.4",
      "0:0:0:0:0:ffff:0:0": "::ffff:0.0.0.0",
      "0:0:0:0:0:ffff:ffff:ffff": "::ffff:255.255.255.255",
      "0:0:0:0:0:fffe:102:304": "::fffe:102:304",
      "0:0:0:0:ffff:0:102:304": "::ffff:0:102:304",
      "1:0:0:0:0:ffff:102:304": "1::ffff:102:304",
      "0:1:2:3:4:5:6:7": "0:1:2:3:4:5:6:7",
      "1:0:2:0:3:0:4:0": "1:0:2:0:3:0:4:0",
      "1:0:0:2:0:0:3:4": "1::2:0:0:3:4",
      "1:0:0:2:0:0:0:3": "1:0:0:2::3",
      "0:0:1:0:0:0:2:0": "0:0:1::2:0",
      "000f:0010:00ff:0100:0fff:1000:FFFF:0": "f:10:ff:100:fff:1000:ffff:0",
      "ffff:ffff:ffff:ffff:ffff:ffff:255.255.255.255": "ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff",
      "0.9.10.99": "0.9.10.99",
      "100.109.200.255": "100.109.200.255",
    };
    expect(Object.fromEntries(Object.keys(expected).map(text => [text, canonicalizeIP(text)]))).toEqual(expected);
  });

  // Node.js parses with libuv's uv_inet_pton: a dotted quad, or an IPv6 address
  // up to the first "%". The zone id is not in the result and is not checked.
  // The text is a C string there, so it ends at a NUL. Every expected value
  // was taken from Node.js v26.3.0.
  test("canonicalizeIP reads an address in the strict form and drops a zone id", () => {
    const long = `fe80::1%${Buffer.alloc(64, "z").toString()}`;
    const expected: Record<string, string | null> = {
      "::1%lo": "::1",
      "fe80::1%eth0": "fe80::1",
      "FE80:0:0:0:0:0:0:1%eth0": "fe80::1",
      "::ffff:1.2.3.4%lo": "::ffff:1.2.3.4",
      "1:2:3:4:5:6:7::%lo": "1:2:3:4:5:6:7:0",
      "fe80::1%12": "fe80::1",
      "fe80::1%": "fe80::1",
      "fe80::1%eth0%eth1": "fe80::1",
      "fe80::1%br_lan": "fe80::1",
      "fe80::1%eth0/64": "fe80::1",
      "fe80::1%et\0h0": "fe80::1",
      "::1\0": "::1",
      "::1\0%lo": "::1",
      "1.2.3.4\0/8": "1.2.3.4",
      [long]: "fe80::1",
      // An IPv4 address takes no zone, and the address before the zone is in the strict form.
      "1.2.3.4%lo": null,
      "::1.2.3%lo": null,
      "::01.2.3.4%lo": null,
      "fe80::12345%lo": null,
      "fe80::1 %eth0": null,
      "fe80::1/64%eth0": null,
      "10.0.0\0%a/b": null,
      "%lo": null,
      // ares_inet_pton reads each of these: "127.1" as 127.1.0.0, "10" as 10.0.0.0.
      "127.1": null,
      "10": null,
      "0x7f000001": null,
      "127.000.000.001": null,
      "1.2.3": null,
      "01.2.3.4": null,
      "::1.2.3": null,
      "::01.2.3.4": null,
      "1.2.3.4/8": null,
      "::1/64": null,
      "127.1\0": null,
    };
    const actual = Object.keys(expected).map(text => [text, canonicalizeIP(text) ?? null]);
    expect(Object.fromEntries(actual)).toEqual(expected);
  });

  test("rootCertificates", () => {
    expect(rootCertificates).toBeInstanceOf(Array);
    expect(rootCertificates.length).toBeGreaterThan(0);
    expect(typeof rootCertificates[0]).toBe("string");

    for (const cert of rootCertificates) {
      expect(cert).toStartWith("-----BEGIN CERTIFICATE-----");
      expect(cert).toEndWith("-----END CERTIFICATE-----");
    }
  });

  // The bundled roots are embedded as DER and tls.rootCertificates re-encodes
  // them; the strings must stay exactly what they were when they were embedded
  // as PEM text (72-column body, trailing newline before the END line, none
  // after), and each must be the certificate it claims to be.
  test("rootCertificates are the DER roots re-encoded in the historical format", () => {
    for (const pem of rootCertificates) {
      const lines = pem.split("\n");
      expect(lines[0]).toBe("-----BEGIN CERTIFICATE-----");
      expect(lines.at(-1)).toBe("-----END CERTIFICATE-----");
      const body = lines.slice(1, -1);
      expect(body.length).toBeGreaterThan(0);
      for (let i = 0; i < body.length - 1; i++) expect(body[i].length).toBe(72);
      expect(body.at(-1)!.length).toBeGreaterThan(0);
      expect(body.at(-1)!.length).toBeLessThanOrEqual(72);
      const der = new X509Certificate(pem).raw;
      expect(body.join("")).toBe(der.toString("base64"));
    }
    expect(new Set(rootCertificates).size).toBe(rootCertificates.length);
  });

  // The binary under test must embed exactly the packages/bun-usockets/root_certs.der in this checkout (format:
  // u32 count, u32 offsets[count + 1], DER certificates back to back; little-endian), listed by root_certs.txt.
  test("rootCertificates are this checkout's root_certs.der, in order", () => {
    const usockets = join(import.meta.dir, "../../../../packages/bun-usockets");
    const blob = readFileSync(join(usockets, "root_certs.der"));
    const names = readFileSync(join(usockets, "root_certs.txt"), "utf8")
      .split("\n")
      .filter(line => line && !line.startsWith("#"));
    const count = blob.readUInt32LE(0);
    const offset = (i: number) => blob.readUInt32LE(4 + 4 * i);
    const data = blob.subarray(4 + 4 * (count + 1));
    expect(data.length).toBe(offset(count));
    expect(names.length).toBe(count);

    expect(rootCertificates.length).toBe(count);
    expect(getCACertificates("bundled")).toEqual<readonly string[]>(rootCertificates);
    for (let i = 0; i < count; i++) {
      const der = data.subarray(offset(i), offset(i + 1));
      const cert = new X509Certificate(rootCertificates[i]);
      expect(cert.raw.equals(der)).toBe(true);
      // Every entry is a self-issued CA certificate.
      expect(cert.ca).toBe(true);
      expect(cert.issuer).toBe(cert.subject);
    }
  });

  // root_certs.der is binary, so a diff cannot be reviewed; certdata.txt (Mozilla's list) can.
  test("every bundled root is a certificate certdata.txt trusts for server auth", () => {
    const lines = readFileSync(join(import.meta.dir, "../../../../packages/bun-usockets/certdata.txt"), "latin1").split(
      "\n",
    );
    const trusted: string[] = [];
    let sha1 = "";
    for (let i = 0; i < lines.length; i++) {
      if (lines[i] === "CKA_CERT_SHA1_HASH MULTILINE_OCTAL") {
        sha1 = "";
        while (lines[++i] !== "END")
          for (const octal of lines[i].split("\\").slice(1)) sha1 += parseInt(octal, 8).toString(16).padStart(2, "0");
      } else if (lines[i] === "CKA_TRUST_SERVER_AUTH CK_TRUST CKT_NSS_TRUSTED_DELEGATOR") trusted.push(sha1);
    }
    const bundled = rootCertificates.map(pem => createHash("sha1").update(new X509Certificate(pem).raw).digest("hex"));
    expect(bundled.toSorted()).toEqual(trusted.toSorted());
  });
});

// Port of node's test/parallel/test-tls-spki-blocklist.js. The chain is agent6 -> ca3 (intermediate) -> ca1 (root), and
// agent6-cert.pem bundles ca3. ca1 signs agent1 directly. ca2 is unrelated to both.
describe("blocked public keys", () => {
  const readKey = (name: string) => readFileSync(join(import.meta.dir, "../test/fixtures/keys", name), "utf8");
  const spkiSha256 = (pem: string) =>
    createHash("sha256")
      .update(new X509Certificate(pem).publicKey.export({ type: "spki", format: "der" }))
      .digest();

  const rootCert = readKey("ca1-cert.pem");
  const leafKey = readKey("agent6-key.pem");
  const leafChain = readKey("agent6-cert.pem");
  const unaffectedKey = readKey("agent1-key.pem");
  const unaffectedCert = readKey("agent1-cert.pem");
  const unrelatedCert = readKey("ca2-cert.pem");

  const intermediateSpkiHash = spkiSha256(readKey("ca3-cert.pem"));
  const leafSpkiHash = spkiSha256(leafChain);
  const unrelatedSpkiHash = spkiSha256(unrelatedCert);

  const servers: Server[] = [];
  // A TLS 1.3 client is done before the server has read its certificate, so clients stay open until the test is over.
  const clients: TLSSocket[] = [];
  afterEach(() => {
    clearBlockedSPKIsForTesting();
    for (const client of clients.splice(0)) client.destroy();
    for (const server of servers.splice(0)) server.close();
  });

  async function listen(options: TlsOptions) {
    const server = createServer(options, socket => socket.resume());
    servers.push(server);
    await once(server.listen(0, "127.0.0.1"), "listening");
    return server;
  }

  const authorization = ({ authorized, authorizationError }: TLSSocket) => ({ authorized, authorizationError });

  /** What the client saw: the error that ended the handshake, or how the connection was authorized. */
  function connectTo(server: Server, options: ConnectionOptions) {
    const { promise, resolve } = Promise.withResolvers<object>();
    const client = connect({
      host: "127.0.0.1",
      port: (server.address() as AddressInfo).port,
      checkServerIdentity: () => undefined,
      ...options,
    });
    clients.push(client);
    client.once("error", err => resolve({ error: (err as NodeJS.ErrnoException).code }));
    client.once("secureConnect", () => resolve(authorization(client)));
    client.once("close", () => resolve({ closed: true }));
    return promise;
  }

  /** What the server saw of its next client: the same, from the other side. */
  function nextClientOf(server: Server) {
    const { promise, resolve } = Promise.withResolvers<object>();
    server.once("secureConnection", socket => resolve(authorization(socket)));
    server.once("tlsClientError", (err, socket) =>
      resolve({ error: (err as NodeJS.ErrnoException).code, ...authorization(socket) }),
    );
    return promise;
  }

  describe("in the server's chain", () => {
    const server = () => listen({ key: leafKey, cert: leafChain });

    test("nothing blocked: the chain is accepted", async () => {
      expect(await connectTo(await server(), { ca: rootCert })).toEqual({ authorized: true, authorizationError: null });
    });

    test("a blocked intermediate is rejected", async () => {
      addBlockedSPKIForTesting(intermediateSpkiHash);
      expect(await connectTo(await server(), { ca: rootCert })).toEqual({ error: "CERT_REVOKED" });
    });

    test("a blocked leaf is rejected", async () => {
      addBlockedSPKIForTesting(leafSpkiHash);
      expect(await connectTo(await server(), { ca: rootCert })).toEqual({ error: "CERT_REVOKED" });
    });

    test("rejectUnauthorized: false reports CERT_REVOKED", async () => {
      addBlockedSPKIForTesting(intermediateSpkiHash);
      expect(await connectTo(await server(), { ca: rootCert, rejectUnauthorized: false })).toEqual({
        authorized: false,
        authorizationError: "CERT_REVOKED",
      });
    });

    test("a blocked key takes precedence over an untrusted root", async () => {
      expect(await connectTo(await server(), { ca: unrelatedCert })).toEqual({
        error: "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
      });
      addBlockedSPKIForTesting(intermediateSpkiHash);
      expect(await connectTo(await server(), { ca: unrelatedCert })).toEqual({ error: "CERT_REVOKED" });
    });

    test("clearing the list accepts the chain again", async () => {
      addBlockedSPKIForTesting(intermediateSpkiHash);
      clearBlockedSPKIsForTesting();
      expect(await connectTo(await server(), { ca: rootCert })).toEqual({ authorized: true, authorizationError: null });
    });

    test("the hook validates its argument", () => {
      // @ts-expect-error
      expect(() => addBlockedSPKIForTesting("not a buffer")).toThrow(
        expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }),
      );
      expect(() => addBlockedSPKIForTesting(Buffer.alloc(31))).toThrow(
        expect.objectContaining({ code: "ERR_OUT_OF_RANGE" }),
      );
    });
  });

  describe("outside the verified chain", () => {
    const server = () => listen({ key: leafKey, cert: `${leafChain}\n${unrelatedCert}` });

    test("an unused certificate the peer sent is ignored when the chain verifies", async () => {
      addBlockedSPKIForTesting(unrelatedSpkiHash);
      expect(await connectTo(await server(), { ca: rootCert })).toEqual({ authorized: true, authorizationError: null });
    });

    test("every certificate the peer sent is checked when the chain does not verify", async () => {
      addBlockedSPKIForTesting(unrelatedSpkiHash);
      expect(await connectTo(await server(), { ca: unrelatedCert })).toEqual({ error: "CERT_REVOKED" });
    });
  });

  // Their cross-certificates lead to AAA Certificate Services, past both G1 roots.
  describe("eMudhra's G2A and G2A-1 intermediates", () => {
    const read = (name: string) => readFileSync(join(import.meta.dir, "fixtures/emsign", name), "utf8");
    const certificates = (name: string) => read(name).match(/-----BEGIN[^]+?-----END CERTIFICATE-----/g)!;
    const crosses = certificates("emsign-g2a-cas-aaa-cross.pem");

    test("there are six", () => expect(crosses.length).toBe(6));

    describe.each(crosses.map((pem, i) => [/CN=(.*)/.exec(new X509Certificate(pem).subject)![1], i] as const))(
      "%s",
      (name, i) => {
        const connectUnder = async (leaves: string) =>
          connectTo(await listen({ key: read("leaf.key"), cert: `${certificates(leaves)[i]}\n${crosses[i]}\n` }), {
            ca: unrelatedCert,
            rejectUnauthorized: true,
          });

        // The G2A keys are blocked, the G2A-1 keys dated.
        test("a certificate at both limits", async () => {
          expect(await connectUnder("forged-under-g2a.pem")).toEqual({
            error: expect.stringMatching(
              name.endsWith("-1") ? /^CERT_(SIGNATURE_FAILURE|HAS_EXPIRED)$/ : /^CERT_REVOKED$/,
            ),
          });
        });

        test.each(["late", "long"])("a %s certificate is refused", async kind => {
          expect(await connectUnder(`forged-under-g2a-${kind}.pem`)).toEqual({ error: "CERT_REVOKED" });
        });
      },
    );
  });

  describe("the non-TLS intermediates eMudhra revoked in June 2026", () => {
    const read = (name: string) => readFileSync(join(import.meta.dir, "fixtures/emsign", name), "utf8");
    const certificates = (name: string) => read(name).match(/-----BEGIN[^]+?-----END CERTIFICATE-----/g)!;
    const revoked = certificates("revoked-client-cas.pem");
    const leaves = certificates("forged-under-client-cas.pem");
    const key = read("leaf.key");
    const g1 = read("emsign-root-ca-g1.pem");

    test("there are four", () => expect(revoked.length).toBe(4));

    describe.each(revoked.map((pem, i) => [/CN=(.*)/.exec(new X509Certificate(pem).subject)![1], i] as const))(
      "%s",
      (_name, i) => {
        const cert = `${leaves[i]}\n${revoked[i]}\n`;

        test.each([
          ["G1", { ca: g1 }],
          ["the intermediate", { ca: revoked[i], allowPartialTrustChain: true }],
        ])("a server certificate is refused when %s is trusted", async (_anchor, trust) => {
          expect(await connectTo(await listen({ key, cert }), { ...trust, rejectUnauthorized: true })).toEqual({
            error: "CERT_REVOKED",
          });
        });

        test("a client certificate is not refused for its issuer", async () => {
          const listening = await listen({
            key: unaffectedKey,
            cert: unaffectedCert,
            ca: g1,
            requestCert: true,
            rejectUnauthorized: false,
          });
          const seen = nextClientOf(listening);
          connectTo(listening, { key, cert, ca: rootCert });
          expect(await seen).toEqual({
            authorized: false,
            authorizationError: expect.stringMatching(/^CERT_(SIGNATURE_FAILURE|HAS_EXPIRED)$/),
          });
        });
      },
    );
  });

  describe("in the client's chain", () => {
    const server = (rejectUnauthorized: boolean) =>
      listen({ key: unaffectedKey, cert: unaffectedCert, ca: rootCert, requestCert: true, rejectUnauthorized });
    const client = { key: leafKey, cert: leafChain, ca: rootCert };

    test("nothing blocked: the chain is accepted", async () => {
      const listening = await server(true);
      const seen = nextClientOf(listening);
      connectTo(listening, client);
      expect(await seen).toEqual({ authorized: true, authorizationError: null });
    });

    test("rejectUnauthorized: false reports CERT_REVOKED", async () => {
      addBlockedSPKIForTesting(intermediateSpkiHash);
      const listening = await server(false);
      const seen = nextClientOf(listening);
      connectTo(listening, client);
      expect(await seen).toEqual({ authorized: false, authorizationError: "CERT_REVOKED" });
    });

    test("rejectUnauthorized: true rejects the client", async () => {
      addBlockedSPKIForTesting(intermediateSpkiHash);
      const listening = await server(true);
      const seen = nextClientOf(listening);
      connectTo(listening, client);
      expect(await seen).toEqual({ error: "CERT_REVOKED", authorized: false, authorizationError: "CERT_REVOKED" });
    });
  });

  describe("after a date", () => {
    const rootSpkiHash = spkiSha256(rootCert);
    const issued = new X509Certificate(leafChain).validFromDate.getTime() / 1000;
    const expires = new X509Certificate(leafChain).validToDate.getTime() / 1000;
    const server = () => listen({ key: leafKey, cert: leafChain });

    describe.each([
      ["root", rootSpkiHash],
      ["intermediate", intermediateSpkiHash],
    ])("on the %s", (_name, hash) => {
      test("a certificate at the limit is accepted", async () => {
        addBlockedSPKIForTesting(hash, issued, expires);
        expect(await connectTo(await server(), { ca: rootCert })).toEqual({
          authorized: true,
          authorizationError: null,
        });
      });

      test("a certificate issued a second later is rejected", async () => {
        addBlockedSPKIForTesting(hash, issued - 1, expires);
        expect(await connectTo(await server(), { ca: rootCert })).toEqual({ error: "CERT_REVOKED" });
      });

      test("a certificate expiring a second later is rejected", async () => {
        addBlockedSPKIForTesting(hash, issued, expires - 1);
        expect(await connectTo(await server(), { ca: rootCert })).toEqual({ error: "CERT_REVOKED" });
      });
    });

    test("limits of 0 reject a server certificate", async () => {
      addBlockedSPKIForTesting(intermediateSpkiHash, 0, 0);
      expect(await connectTo(await server(), { ca: rootCert })).toEqual({ error: "CERT_REVOKED" });
    });

    test("a chain anchored below the key is accepted", async () => {
      addBlockedSPKIForTesting(rootSpkiHash, issued - 1, expires - 1);
      expect(await connectTo(await server(), { ca: readKey("ca3-cert.pem"), allowPartialTrustChain: true })).toEqual({
        authorized: true,
        authorizationError: null,
      });
    });

    test("an unused certificate the peer sent does not hide why the chain failed", async () => {
      addBlockedSPKIForTesting(unrelatedSpkiHash, issued - 1, expires - 1);
      const listening = await listen({ key: leafKey, cert: `${leafChain}\n${unrelatedCert}` });
      expect(await connectTo(listening, { ca: unrelatedCert })).toEqual({ error: "UNABLE_TO_GET_ISSUER_CERT_LOCALLY" });
    });

    test("a client certificate is accepted whatever its dates", async () => {
      addBlockedSPKIForTesting(intermediateSpkiHash, issued - 1, expires - 1);
      const listening = await listen({ key: unaffectedKey, cert: unaffectedCert, ca: rootCert, requestCert: true });
      const seen = nextClientOf(listening);
      connectTo(listening, { key: leafKey, cert: leafChain, ca: rootCert });
      expect(await seen).toEqual({ authorized: true, authorizationError: null });
    });

    test("clearing the list accepts the chain again", async () => {
      addBlockedSPKIForTesting(rootSpkiHash, issued - 1, expires - 1);
      clearBlockedSPKIsForTesting();
      expect(await connectTo(await server(), { ca: rootCert })).toEqual({ authorized: true, authorizationError: null });
    });

    test.each([[[0.5, 0]], [[0, 0.5]], [[0]]])("the hook refuses the dates %j", limits => {
      expect(() => addBlockedSPKIForTesting(rootSpkiHash, ...limits)).toThrow(
        expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }),
      );
    });
  });

  // fetch() runs its handshakes on another thread than the one that fills the list.
  describe("fetch", () => {
    const serve = () =>
      Bun.serve({ port: 0, tls: { key: leafKey, cert: leafChain }, fetch: () => new Response("reached") });
    const get = (url: URL) =>
      fetch(url, { tls: { ca: rootCert, checkServerIdentity: () => undefined } }).then(
        res => res.text(),
        err => err.code,
      );

    test("nothing blocked: the chain is accepted", async () => {
      using server = serve();
      expect(await get(server.url)).toBe("reached");
    });

    test("a blocked intermediate is rejected", async () => {
      addBlockedSPKIForTesting(intermediateSpkiHash);
      using server = serve();
      expect(await get(server.url)).toBe("CERT_REVOKED");
    });
  });
});

// fixtures/emsign/gen.sh says what the forged certificates are for.
describe("eMudhra", () => {
  const fixture = (name: string) => join(import.meta.dir, "fixtures", "emsign", name);
  const read = (...names: string[]) => names.map(name => readFileSync(fixture(name), "utf8")).join("");
  const key = read("leaf.key");

  /**
   * What every client makes of a server that sends `chain`. The host's certificates are out of the picture unless `env`
   * names some. A forged leaf whose issuer is found and not refused gets CERT_SIGNATURE_FAILURE.
   */
  async function verdicts(chain: string[], env: Record<string, string> = {}) {
    const cert = read(...chain);
    using dir = tempDir("emsign", {
      "package.json": JSON.stringify({ dependencies: { absent: "1.0.0" } }),
      "chain.pem": cert,
      "none.pem": "",
      "none": {},
    });
    using server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      // With a `ca` of its own, the server does not complete the chain from this process's default store.
      tls: { key, cert, ca: read("test-root.pem") },
      fetch(request, server) {
        if (server.upgrade(request)) return;
        return new URL(request.url).pathname === "/" ? new Response("ok") : new Response(null, { status: 404 });
      },
      websocket: { message() {} },
    });
    const options = {
      cwd: String(dir),
      env: {
        ...bunEnv,
        NODE_EXTRA_CA_CERTS: undefined,
        NODE_USE_SYSTEM_CA: undefined,
        NODE_TLS_REJECT_UNAUTHORIZED: undefined,
        SSL_CERT_FILE: join(String(dir), "none.pem"),
        SSL_CERT_DIR: join(String(dir), "none"),
        BUN_INSTALL_CACHE_DIR: join(String(dir), "cache"),
        PORT: String(server.port),
        CHAIN: join(String(dir), "chain.pem"),
        ...env,
      },
    };
    await using clients = Bun.spawn({
      cmd: [bunExe(), "--no-warnings", fixture("clients-fixture.ts")],
      stderr: "inherit",
      ...options,
    });
    await using install = Bun.spawn({
      cmd: [bunExe(), "install", `--registry=${server.url}`, ...(env.CA ? [`--cafile=${env.CA}`] : [])],
      stdout: "ignore",
      stderr: "pipe",
      ...options,
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      clients.stdout.text(),
      install.stderr.text(),
      clients.exited,
    ]);
    expect(exitCode).toBe(0);
    return {
      ...JSON.parse(stdout),
      "bun install": / - 404$/m.test(stderr) ? "ok" : (/^error: (\w+) downloading/m.exec(stderr)?.[1] ?? stderr),
    };
  }

  const everywhere = (verdict: string) => ({
    "node:tls": verdict,
    "node:tls rejectUnauthorized: false": verdict,
    "node:https": verdict,
    "fetch": verdict,
    "WebSocket": verdict,
    "Bun.connect": verdict,
    "node:quic": verdict,
    "fetch http3": verdict === "ok" ? verdict : "HTTP3HandshakeFailed",
    "bun install": verdict,
  });

  test.concurrent("a server's chain through an intermediate revoked in June 2026 is refused", async () => {
    // The first certificate is the leaf, and names the first of the four as its issuer.
    const chain = ["forged-under-client-cas.pem", "revoked-client-cas.pem"];
    expect(await verdicts(chain)).toEqual(everywhere("CERT_REVOKED"));
  });

  test.concurrent("another root's certificate is accepted", async () => {
    expect(await verdicts(["test-leaf.pem"], { NODE_EXTRA_CA_CERTS: fixture("test-root.pem") })).toEqual(
      everywhere("ok"),
    );
  });

  describe("distrusted after a date", () => {
    const cross = "emsign-root-tls-ca-g1-cross.pem";
    const underG1 = async (chain: string[], env?: Record<string, string>) => {
      const seen = await verdicts(chain, env);
      // These leaves expire in 2027, and a client that goes on after the first error reports the last one.
      for (const client in seen) if (seen[client] === "CERT_HAS_EXPIRED") seen[client] = "CERT_SIGNATURE_FAILURE";
      return seen;
    };

    describe.each<[string, string, string[], Record<string, string>]>([
      ["emSign Root CA - G1, bundled", "forged-under-g1", [], {}],
      ["emSign Root CA - G1, in `ca`", "forged-under-g1", [], { CA: fixture("emsign-root-ca-g1.pem") }],
      ["emSign Root TLS CA - G1, cross-signed", "forged-under-tls-g1", [cross], {}],
      [
        "emSign Root TLS CA - G1, in NODE_EXTRA_CA_CERTS",
        "forged-under-tls-g1",
        [],
        { NODE_EXTRA_CA_CERTS: fixture("emsign-root-tls-ca-g1.pem") },
      ],
    ])("%s", (_name, leaf, rest, env) => {
      test.concurrent(
        "valid from 2026-11-16T23:59:59Z to 2027-06-04T23:59:59Z: not refused for its dates",
        async () => {
          expect(await underG1([`${leaf}.pem`, ...rest], env)).toEqual(everywhere("CERT_SIGNATURE_FAILURE"));
        },
      );

      test.concurrent("issued a second later: refused", async () => {
        expect(await underG1([`${leaf}-late.pem`, ...rest], env)).toEqual(everywhere("CERT_REVOKED"));
      });

      test.concurrent("expiring a second later: refused", async () => {
        expect(await underG1([`${leaf}-long.pem`, ...rest], env)).toEqual(everywhere("CERT_REVOKED"));
      });
    });

    // The same with a chain that verifies. `bun install` cannot call the hook.
    const testRoot = createHash("sha256")
      .update(new X509Certificate(read("test-root.pem")).publicKey.export({ type: "spki", format: "der" }))
      .digest();
    const issued = new X509Certificate(read("test-leaf.pem")).validFromDate.getTime() / 1000;
    const expires = new X509Certificate(read("test-leaf.pem")).validToDate.getTime() / 1000;
    const distrust = (...limits: number[]) => ({
      NODE_EXTRA_CA_CERTS: fixture("test-root.pem"),
      DISTRUST: JSON.stringify([testRoot.toString("hex"), ...limits]),
    });

    test.concurrent("a certificate at both limits is accepted", async () => {
      expect(await verdicts(["test-leaf.pem"], distrust(issued, expires))).toEqual(everywhere("ok"));
    });

    test.concurrent.each([
      ["issued", issued - 1, expires],
      ["expiring", issued, expires - 1],
    ])("a certificate %s after its limit is refused", async (_name, ...limits) => {
      expect(await verdicts(["test-leaf.pem"], distrust(...limits))).toEqual({
        ...everywhere("CERT_REVOKED"),
        "bun install": "ok",
      });
    });

    test.concurrent("a leftover cross-certificate beside another root's chain is ignored", async () => {
      const env = { NODE_EXTRA_CA_CERTS: fixture("test-root.pem") };
      expect(await verdicts(["test-leaf.pem", cross], env)).toEqual(everywhere("ok"));
    });
  });
});
