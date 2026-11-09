import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { bunEnv, bunExe, isASAN, isIPv6, isWindows, nodeExe, serveBothSchemes, tempDir, tmpdirSync } from "harness";
import { once } from "node:events";
import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { createSecureServer, type ServerHttp2Session } from "node:http2";
import net from "node:net";
import { join } from "node:path";
import tls from "node:tls";
import { inherits } from "node:util";

type TLSOptions = {
  cert: string;
  key: string;
  passphrase?: string;
};

import { expiredTls, invalidTls, tls as validTls } from "harness";

const CERT_LOCALHOST_IP = { ...validTls };
const CERT_EXPIRED = { ...expiredTls };
// Self-signed leaf whose only SAN is DNS:localhost (no iPAddress SAN), so a
// connection dialled to 127.0.0.1 must fail hostname verification.
const CERT_LOCALHOST_ONLY = {
  cert: readFileSync(join(import.meta.dir, "../../../regression/issue/27890-localhost-only.crt"), "utf8"),
  key: readFileSync(join(import.meta.dir, "../../../regression/issue/27890-localhost-only.key"), "utf8"),
};

// Note: Do not use bun.sh as the example domain
// Cloudflare sometimes blocks automated requests to it.
// so it will cause flaky tests.
async function createServer(cert: TLSOptions, callback: (port: number) => Promise<any>) {
  using server = Bun.serve({
    port: 0,
    tls: cert,
    fetch() {
      return new Response("Hello World");
    },
  });
  await callback(server.port!);
}

describe.concurrent("fetch-tls", () => {
  describe("client TLS identity on redirects", () => {
    const certificate = new X509Certificate(validTls.cert).raw.toString("base64");
    const identity = { ...validTls, ca: validTls.cert };

    async function server(redirect: (path: string) => string | undefined = () => undefined, persistent = false) {
      const seen: { path: string; certificate: string | null; authorization: string | null }[] = [];
      const sockets = new Set<tls.TLSSocket>();
      const connections: number[] = [];
      let nextConnection = 0;
      const instance = tls.createServer(
        { ...validTls, ca: validTls.cert, requestCert: true, rejectUnauthorized: false },
        socket => {
          sockets.add(socket);
          socket.on("close", () => sockets.delete(socket));
          const connection = ++nextConnection;
          let head = "";
          socket.on("data", data => {
            head += data.toString();
            const end = head.indexOf("\r\n\r\n");
            if (end < 0) return;
            const request = head.slice(0, end);
            head = head.slice(end + 4);
            const path = request.split(" ")[1];
            connections.push(connection);
            seen.push({
              path,
              certificate: socket.getPeerCertificate().raw?.toString("base64") ?? null,
              authorization: /\r\nauthorization: ([^\r]*)/i.exec(request)?.[1] ?? null,
            });
            const location = redirect(path);
            const connectionHeader = persistent ? "keep-alive" : "close";
            const response = location
              ? `HTTP/1.1 302 Found\r\nLocation: ${location}\r\nContent-Length: 0\r\nConnection: ${connectionHeader}\r\n\r\n`
              : `HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: ${connectionHeader}\r\n\r\nok`;
            if (persistent) socket.write(response);
            else socket.end(response);
          });
        },
      );
      instance.listen(0, "127.0.0.1");
      await once(instance, "listening");
      return {
        seen,
        connections,
        url: `https://127.0.0.1:${(instance.address() as net.AddressInfo).port}`,
        async [Symbol.asyncDispose]() {
          for (const socket of sockets) socket.destroy();
          await new Promise<void>((resolve, reject) => instance.close(error => (error ? reject(error) : resolve())));
        },
      };
    }

    it("preserves client identity on a same-origin redirect", async () => {
      await using origin = await server(path => (path === "/start" ? `${origin.url}/final` : undefined));
      const response = await fetch(`${origin.url}/start`, {
        tls: identity,
        headers: { Authorization: "Bearer redirect-test" },
      });
      expect(await response.text()).toBe("ok");
      expect(origin.seen).toEqual([
        { path: "/start", certificate, authorization: "Bearer redirect-test" },
        { path: "/final", certificate, authorization: "Bearer redirect-test" },
      ]);
    });

    it("strips client identity on a cross-origin redirect while retaining the CA", async () => {
      await using target = await server();
      await using origin = await server(() => `${target.url}/final`);
      const response = await fetch(`${origin.url}/start`, {
        tls: identity,
        headers: { Authorization: "Bearer redirect-test" },
      });
      expect(await response.text()).toBe("ok");
      expect(origin.seen).toEqual([{ path: "/start", certificate, authorization: "Bearer redirect-test" }]);
      expect(target.seen).toEqual([{ path: "/final", certificate: null, authorization: null }]);
    });

    it("does not restore client identity when a redirect returns to the original origin", async () => {
      await using target = await server(() => `${origin.url}/final`);
      await using origin = await server(path => (path === "/start" ? `${target.url}/middle` : undefined));
      const response = await fetch(`${origin.url}/start`, {
        tls: identity,
        headers: { Authorization: "Bearer redirect-test" },
      });
      expect(await response.text()).toBe("ok");
      expect(origin.seen).toEqual([
        { path: "/start", certificate, authorization: "Bearer redirect-test" },
        { path: "/final", certificate: null, authorization: null },
      ]);
      expect(target.seen).toEqual([{ path: "/middle", certificate: null, authorization: null }]);
    });

    it("does not reuse an authenticated socket after a persistent return redirect", async () => {
      await using target = await server(() => `${origin.url}/final`, true);
      await using origin = await server(path => (path === "/start" ? `${target.url}/middle` : undefined), true);
      const options = { tls: identity, headers: { Authorization: "Bearer redirect-test" } };
      expect(await (await fetch(`${origin.url}/warm`, options)).text()).toBe("ok");
      expect(await (await fetch(`${origin.url}/start`, options)).text()).toBe("ok");
      expect(origin.seen).toEqual([
        { path: "/warm", certificate, authorization: "Bearer redirect-test" },
        { path: "/start", certificate, authorization: "Bearer redirect-test" },
        { path: "/final", certificate: null, authorization: null },
      ]);
      expect(origin.connections).toEqual([1, 1, 2]);
      expect(target.seen).toEqual([{ path: "/middle", certificate: null, authorization: null }]);
    });

    it("strips client identity when only the hostname changes", async () => {
      await using origin = await server(path =>
        path === "/start" ? `${origin.url.replace("127.0.0.1", "localhost")}/final` : undefined,
      );
      const response = await fetch(`${origin.url}/start`, {
        tls: identity,
        headers: { Authorization: "Bearer redirect-test" },
      });
      expect(await response.text()).toBe("ok");
      expect(origin.seen).toEqual([
        { path: "/start", certificate, authorization: "Bearer redirect-test" },
        { path: "/final", certificate: null, authorization: null },
      ]);
    });

    it("strips client identity on an HTTP to HTTPS redirect", async () => {
      await using target = await server();
      using origin = Bun.serve({
        port: 0,
        fetch: () => Response.redirect(`${target.url}/final`, 302),
      });
      const response = await fetch(`http://127.0.0.1:${origin.port}/start`, {
        tls: identity,
        headers: { Authorization: "Bearer redirect-test" },
      });
      expect(await response.text()).toBe("ok");
      expect(target.seen).toEqual([{ path: "/final", certificate: null, authorization: null }]);
    });

    it("strips client identity on an HTTP to HTTPS upgrade on the same port", async () => {
      await using target = await server();
      using origin = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: () => Response.redirect(`https://127.0.0.1:${bothSchemes.port}/final`, 302),
      });
      await using bothSchemes = await serveBothSchemes(origin.port!, Number(new URL(target.url).port));
      const response = await fetch(`http://127.0.0.1:${bothSchemes.port}/start`, {
        tls: identity,
        headers: { Authorization: "Bearer redirect-test" },
      });
      expect(await response.text()).toBe("ok");
      expect(target.seen).toEqual([{ path: "/final", certificate: null, authorization: null }]);
    });

    it("keeps independent requests' client identity after stripping it from a redirect", async () => {
      await using target = await server();
      await using origin = await server(() => `${target.url}/final`);
      const redirected = await fetch(`${origin.url}/start`, { tls: identity });
      expect(await redirected.text()).toBe("ok");
      const direct = await fetch(`${target.url}/direct`, { tls: identity });
      expect(await direct.text()).toBe("ok");
      expect(target.seen).toEqual([
        { path: "/final", certificate: null, authorization: null },
        { path: "/direct", certificate, authorization: null },
      ]);
    });

    it("strips client identity on an HTTP2 cross-origin redirect", async () => {
      async function h2server(location?: string) {
        const seen: unknown[] = [];
        const sessions = new Set<ServerHttp2Session>();
        const instance = createSecureServer({
          ...validTls,
          ca: validTls.cert,
          requestCert: true,
          rejectUnauthorized: false,
        });
        instance.on("session", session => {
          sessions.add(session);
          session.on("close", () => sessions.delete(session));
        });
        instance.on("stream", (stream, headers) => {
          seen.push({
            protocol: stream.session!.alpnProtocol,
            certificate: (stream.session!.socket as tls.TLSSocket).getPeerCertificate().raw?.toString("base64") ?? null,
            authorization: headers.authorization ?? null,
          });
          stream.respond(location ? { ":status": 302, location } : { ":status": 200 });
          stream.end(location ? undefined : "ok");
        });
        instance.listen(0, "127.0.0.1");
        await once(instance, "listening");
        return {
          seen,
          url: `https://127.0.0.1:${(instance.address() as net.AddressInfo).port}`,
          async [Symbol.asyncDispose]() {
            for (const session of sessions) session.destroy();
            await new Promise<void>((resolve, reject) => instance.close(error => (error ? reject(error) : resolve())));
          },
        };
      }
      await using target = await h2server();
      await using origin = await h2server(`${target.url}/final`);
      const response = await fetch(`${origin.url}/start`, {
        protocol: "http2",
        tls: identity,
        headers: { Authorization: "Bearer redirect-test" },
      });
      expect(await response.text()).toBe("ok");
      expect(origin.seen).toEqual([{ protocol: "h2", certificate, authorization: "Bearer redirect-test" }]);
      expect(target.seen).toEqual([{ protocol: "h2", certificate: null, authorization: null }]);
      const direct = await fetch(`${target.url}/direct`, { protocol: "http2", tls: identity });
      expect(await direct.text()).toBe("ok");
      expect(target.seen).toEqual([
        { protocol: "h2", certificate: null, authorization: null },
        { protocol: "h2", certificate, authorization: null },
      ]);
    });

    it("still verifies the redirect target's certificate", async () => {
      using target = Bun.serve({
        port: 0,
        tls: CERT_LOCALHOST_ONLY,
        fetch: () => new Response("unexpected"),
      });
      await using origin = await server(() => `https://127.0.0.1:${target.port}/final`);
      await expect(
        fetch(`${origin.url}/start`, { tls: { ...identity, ca: [validTls.cert, CERT_LOCALHOST_ONLY.cert] } }),
      ).rejects.toMatchObject({ code: "ERR_TLS_CERT_ALTNAME_INVALID" });
      expect(origin.seen).toEqual([{ path: "/start", certificate, authorization: null }]);
    });
  });

  it("drops a caller-supplied Host header on a cross-origin redirect and never verifies TLS against it", async () => {
    // The redirect target records the Host header it actually receives.
    const receivedHostHeaders: (string | null)[] = [];
    using target = Bun.serve({
      port: 0,
      tls: CERT_LOCALHOST_IP,
      fetch(req) {
        receivedHostHeaders.push(req.headers.get("host"));
        return new Response("from-target");
      },
    });

    // The origin issues a cross-origin redirect (different port => different origin).
    using origin = Bun.serve({
      port: 0,
      tls: CERT_LOCALHOST_IP,
      fetch() {
        return new Response(null, {
          status: 302,
          headers: { Location: `https://127.0.0.1:${target.port}/moved` },
        });
      },
    });

    // fetch() invokes the JS checkServerIdentity callback once per connection
    // in the redirect chain, before that connection's request is written: the
    // request (and any cookies/credentials it carries) must not reach a hop
    // whose certificate the callback has not approved. So a redirect chain
    // yields one observation per hop, in order. The hostname handed to the
    // callback is the URL host of that hop: a request-level Host header is an
    // HTTP field only and never becomes the TLS identity. The two hops use
    // different URL hosts, and the Host header names neither, so the second
    // observation proves the identity is re-derived from the redirect target
    // rather than inherited from the first hop or taken from the header.
    const verifiedHostnames: string[] = [];
    const res = await fetch(`https://localhost:${origin.port}/`, {
      keepalive: false,
      headers: { Host: "other.example" },
      tls: {
        ca: validTls.cert,
        checkServerIdentity(hostname: string) {
          verifiedHostnames.push(hostname);
          return undefined;
        },
      },
    });
    expect(await res.text()).toBe("from-target");

    expect(verifiedHostnames).toEqual(["localhost", "127.0.0.1"]);
    // The redirect target must see a Host header derived from its own URL,
    // not the override that was supplied for the previous origin.
    expect(receivedHostHeaders).toEqual([`127.0.0.1:${target.port}`]);
  });

  // The peer certificate is matched against the URL host (RFC 6125 / RFC 9525),
  // never against a caller-supplied Host request header. Otherwise a
  // header-forwarding caller (a reverse proxy passing inbound headers to an
  // upstream IP) lets the remote client pick which certificate name the
  // upstream connection accepts. Node's fetch behaves the same way: it verifies
  // the URL host and ignores the Host header for TLS.
  it("does not let a caller-supplied Host header become the certificate-verification target", async () => {
    const receivedHostHeaders: (string | null)[] = [];
    using server = Bun.serve({
      port: 0,
      tls: CERT_LOCALHOST_ONLY,
      fetch: req => {
        receivedHostHeaders.push(req.headers.get("host"));
        return new Response("ok");
      },
    });
    const ipUrl = `https://127.0.0.1:${server.port}/`;

    const attempt = (url: string, init?: RequestInit & { tls?: object }) =>
      fetch(url, { keepalive: false, ...init, tls: { ca: CERT_LOCALHOST_ONLY.cert, ...(init?.tls ?? {}) } }).then(
        r => ({ ok: true, status: r.status }),
        e => ({ ok: false, code: e.code }),
      );

    // Baseline: the certificate has no IP SAN, so verifying against the URL
    // host (127.0.0.1) must fail.
    expect(await attempt(ipUrl)).toEqual({ ok: false, code: "ERR_TLS_CERT_ALTNAME_INVALID" });

    // A Host header naming the certificate's DNS SAN must not make the IP
    // connection acceptable, and neither must any other value.
    expect(await attempt(ipUrl, { headers: { host: "localhost" } })).toEqual({
      ok: false,
      code: "ERR_TLS_CERT_ALTNAME_INVALID",
    });
    expect(await attempt(ipUrl, { headers: { host: "evil.test" } })).toEqual({
      ok: false,
      code: "ERR_TLS_CERT_ALTNAME_INVALID",
    });

    // The hostname handed to a JS checkServerIdentity is the URL host too.
    let seenHostname = "";
    expect(
      await attempt(ipUrl, {
        headers: { host: "localhost" },
        tls: {
          checkServerIdentity(hostname: string, cert: tls.PeerCertificate) {
            seenHostname = hostname;
            return tls.checkServerIdentity(hostname, cert);
          },
        },
      }),
    ).toEqual({ ok: false, code: "ERR_TLS_CERT_ALTNAME_INVALID" });
    expect(seenHostname).toBe("127.0.0.1");

    // tls.servername is the documented opt-in for "dial an IP, verify a name".
    // It keeps working, and the Host header still has no say.
    expect(await attempt(ipUrl, { tls: { servername: "localhost" } })).toEqual({ ok: true, status: 200 });
    expect(await attempt(ipUrl, { headers: { host: "evil.test" }, tls: { servername: "localhost" } })).toEqual({
      ok: true,
      status: 200,
    });

    // The inverse (issue #26579): a Host header that names nothing in the
    // certificate must not break a request whose URL host the certificate does
    // cover. The header still reaches the server as given.
    expect(await attempt(`https://localhost:${server.port}/`, { headers: { host: "whatever.invalid" } })).toEqual({
      ok: true,
      status: 200,
    });
    expect(receivedHostHeaders).toEqual(["127.0.0.1:" + server.port, "evil.test", "whatever.invalid"]);
  });

  // SNI follows the URL host as well. A server that selects its certificate by
  // SNI (or rejects unknown names) would otherwise answer with a certificate
  // for the Host header value, which can never match the URL host it is then
  // verified against.
  it("sends the URL host as the ClientHello SNI, not the Host request header", async () => {
    const seen: { sni: string | null; host: string | undefined }[] = [];
    const server = tls.createServer(
      {
        ...CERT_LOCALHOST_IP,
        SNICallback(servername, cb) {
          if (servername !== "localhost") return cb(new Error(`unexpected SNI ${servername}`));
          cb(null, tls.createSecureContext(CERT_LOCALHOST_IP));
        },
      },
      socket => {
        socket.once("data", data => {
          const host = /^host:\s*(.*)\r\n/im.exec(data.toString())?.[1];
          seen.push({ sni: socket.servername || null, host });
          socket.end("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok");
        });
      },
    );
    await new Promise<void>(resolve => server.listen(0, resolve));
    try {
      const port = (server.address() as import("node:net").AddressInfo).port;
      const get = async (url: string, host?: string) => {
        const res = await fetch(url, {
          keepalive: false,
          headers: host ? { Host: host } : {},
          tls: { ca: CERT_LOCALHOST_IP.cert },
        });
        return `${res.status} ${await res.text()}`;
      };
      // DNS URL host with a foreign Host header: SNI is the URL host.
      expect(await get(`https://localhost:${port}/`, "other.example")).toBe("200 ok");
      // IP URL host: no SNI at all (RFC 6066), whatever the Host header says.
      expect(await get(`https://127.0.0.1:${port}/`, "localhost")).toBe("200 ok");
      expect(seen).toEqual([
        { sni: "localhost", host: "other.example" },
        { sni: null, host: "localhost" },
      ]);
    } finally {
      server.close();
    }
  });

  // Only an IP address in the strict form of net.isIP gets no SNI. The native
  // client asked ares_inet_pton, which also reads "127.1" (as 127.1.0.0), "10",
  // hex, zero-padded octets and a trailing "/bits". tls.connect() and Node.js
  // send each of these names.
  describe("tls.serverName in IP shorthand", () => {
    // The path of the request names the row, so the rows run at the same time.
    const seen = new Map<string, string | null>();
    let server: tls.Server;
    let port: number;
    beforeAll(async () => {
      server = tls.createServer(CERT_LOCALHOST_IP, socket => {
        socket.on("error", () => {});
        socket.once("data", data => {
          seen.set(/^GET (\S+)/.exec(data.toString())![1], socket.servername || null);
          socket.end("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok");
        });
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      port = (server.address() as net.AddressInfo).port;
    });
    afterAll(() => {
      server.close();
    });

    async function sniOf(serverName: string) {
      const path = `/${encodeURIComponent(serverName)}`;
      const res = await fetch(`https://127.0.0.1:${port}${path}`, {
        keepalive: false,
        tls: { serverName, rejectUnauthorized: false },
      });
      await res.text();
      return seen.get(path);
    }

    it.each([
      "127.1",
      "10",
      "0x7f000001",
      "127.000.000.001",
      "1.2.3",
      "08.1.1.1",
      "1.2.3.4/8",
      "127.0.0.1/32",
      "::ffff:127.1",
      "::1/64",
      // Brackets come off an IPv6 address only.
      "[::1/64]",
    ])("fetch sends %j as SNI", async name => {
      expect(await sniOf(name)).toBe(name);
    });

    it.each(["127.0.0.1", "::1", "[::1]"])("fetch sends no SNI for the address %j", async address => {
      expect(await sniOf(address)).toBeNull();
    });

    it("tls.connect sends the name as well", async () => {
      const socket = tls.connect({ host: "127.0.0.1", port, servername: "127.1", rejectUnauthorized: false });
      await once(socket, "secureConnect");
      socket.end("GET /tls.connect HTTP/1.1\r\n\r\n");
      socket.resume();
      await once(socket, "close");
      expect(seen.get("/tls.connect")).toBe("127.1");
    });
  });

  it.skipIf(!isIPv6())("verifies an IPv6-literal URL against the bare address and sends no SNI", async () => {
    const seen: { sni: string | null; host: string | undefined }[] = [];
    const server = tls.createServer(CERT_LOCALHOST_IP, socket => {
      socket.on("error", () => {});
      socket.once("data", data => {
        const host = /^host:\s*(.*)\r\n/im.exec(data.toString())?.[1];
        seen.push({ sni: socket.servername || null, host });
        socket.end("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok");
      });
    });
    const { promise: listening, resolve: onListening } = Promise.withResolvers<void>();
    server.listen(0, "::1", onListening);
    await listening;
    try {
      const port = (server.address() as import("node:net").AddressInfo).port;
      const url = `https://[::1]:${port}/`;
      // The harness certificate lists IP:::1.
      const native = await fetch(url, { keepalive: false, tls: { ca: CERT_LOCALHOST_IP.cert } });
      expect(await native.text()).toBe("ok");
      let hostnameForCallback = "";
      const viaCallback = await fetch(url, {
        keepalive: false,
        tls: {
          ca: CERT_LOCALHOST_IP.cert,
          checkServerIdentity(hostname: string, cert: tls.PeerCertificate) {
            hostnameForCallback = hostname;
            return tls.checkServerIdentity(hostname, cert);
          },
        },
      });
      expect(await viaCallback.text()).toBe("ok");
      expect(hostnameForCallback).toBe("::1");
      expect(seen).toEqual([
        { sni: null, host: `[::1]:${port}` },
        { sni: null, host: `[::1]:${port}` },
      ]);
    } finally {
      server.close();
    }
    // A certificate without that address still fails.
    using other = Bun.serve({
      port: 0,
      hostname: "::1",
      tls: CERT_LOCALHOST_ONLY,
      fetch: () => new Response("no"),
    });
    const mismatch = await fetch(`https://[::1]:${other.port}/`, {
      keepalive: false,
      tls: { ca: CERT_LOCALHOST_ONLY.cert },
    }).then(
      r => r.status,
      e => e.code,
    );
    expect(mismatch).toBe("ERR_TLS_CERT_ALTNAME_INVALID");
  });

  it("can handle multiple requests with non native checkServerIdentity", async () => {
    await createServer(CERT_LOCALHOST_IP, async port => {
      async function request() {
        let called = false;
        const result = await fetch(`https://localhost:${port}`, {
          keepalive: false,
          tls: {
            ca: validTls.cert,
            checkServerIdentity(hostname: string, cert: tls.PeerCertificate) {
              called = true;
              return tls.checkServerIdentity(hostname, cert);
            },
          },
        }).then((res: Response) => res.blob());
        expect(result?.size).toBeGreaterThan(0);
        expect(called).toBe(true);
      }
      const promises: Promise<void>[] = [];
      for (let i = 0; i < 5; i++) {
        promises.push(request());
      }
      await Promise.all(promises);
    });
  });

  it("fetch with valid tls should not throw", async () => {
    await createServer(CERT_LOCALHOST_IP, async port => {
      const urls = [`https://localhost:${port}`, `https://127.0.0.1:${port}`];
      const promises = urls.map(async url => {
        const result = await fetch(url, { keepalive: false, tls: { ca: validTls.cert } }).then((res: Response) =>
          res.blob(),
        );
        expect(result?.size).toBeGreaterThan(0);
      });

      await Promise.all(promises);
    });
  });

  it("fetch with valid tls and non-native checkServerIdentity should work", async () => {
    await createServer(CERT_LOCALHOST_IP, async port => {
      for (const isBusy of [true, false]) {
        let count = 0;
        const urls = [`https://localhost:${port}`, `https://127.0.0.1:${port}`];
        const promises = urls.map(async url => {
          await fetch(url, {
            keepalive: false,
            tls: {
              ca: validTls.cert,
              checkServerIdentity(hostname: string, cert: tls.PeerCertificate) {
                count++;
                return tls.checkServerIdentity(hostname, cert);
              },
            },
          }).then((res: Response) => res.blob());
        });
        if (isBusy) {
          const start = performance.now();
          while (performance.now() - start < 500) {}
        }
        await Promise.all(promises);
        expect(count).toBe(2);
      }
    });
  });

  it("fetch with valid tls and non-native checkServerIdentity that throws should reject", async () => {
    await createServer(CERT_LOCALHOST_IP, async port => {
      let count = 0;
      const urls = [`https://localhost:${port}`, `https://127.0.0.1:${port}`];
      const promises = urls.map(async url => {
        await fetch(url, {
          keepalive: false,
          tls: {
            ca: validTls.cert,
            checkServerIdentity(hostname: string, cert: tls.PeerCertificate) {
              count++;
              throw new Error("CustomError");
            },
          },
        });
      });
      const start = performance.now();
      while (performance.now() - start < 1000) {}
      expect((await Promise.allSettled(promises)).every(p => p.status === "rejected")).toBe(true);
      expect(count).toBe(2);
    });
  });

  it("fetch with rejectUnauthorized: false calls checkServerIdentity once the chain verifies, and ignores its verdict", async () => {
    await createServer(CERT_LOCALHOST_IP, async port => {
      const calls: string[] = [];
      for (const verdict of [
        () => undefined,
        () => new Error("not enforced"),
        () => {
          throw new Error("thrown, not enforced");
        },
      ]) {
        const body = await fetch(`https://localhost:${port}`, {
          keepalive: false,
          tls: {
            rejectUnauthorized: false,
            // With the CA trusted the chain verifies, which is when Node calls it too.
            ca: validTls.cert,
            checkServerIdentity(hostname: string) {
              calls.push(hostname);
              return verdict();
            },
          },
        }).then((res: Response) => res.text());
        expect(body).toBe("Hello World");
      }
      expect(calls).toEqual(["localhost", "localhost", "localhost"]);
    });
  });

  // The chain does not verify here (the CA is not trusted), so there is nothing to call it with.
  it("fetch with rejectUnauthorized: false should not call checkServerIdentity", async () => {
    await createServer(CERT_LOCALHOST_IP, async port => {
      let count = 0;

      await fetch(`https://localhost:${port}`, {
        keepalive: false,
        tls: {
          rejectUnauthorized: false,
          checkServerIdentity(hostname: string, cert: tls.PeerCertificate) {
            count++;
            return tls.checkServerIdentity(hostname, cert);
          },
        },
      }).then((res: Response) => res.blob());
      expect(count).toBe(0);
    });
  });

  // A second fetch to the same origin after `Connection: close` has to open a
  // fresh TLS connection (no keep-alive socket to reuse). With a client-side
  // session cache, that connect offers the ticket from the first handshake and
  // the server observes a resumed session; without one, it's a full handshake.
  // TLS 1.2 delivers the session inside SSL_do_handshake (before
  // checkServerIdentity runs), TLS 1.3 as a post-handshake NewSessionTicket;
  // both paths must cache. Each fixture run exercises every scenario against
  // its own server (fresh port) so the cache key keeps them isolated.
  describe("client-side TLS session resumption", () => {
    const fixture = join(import.meta.dir, "fetch.tls.session-resumption-fixture.ts");
    async function run(version: string, env: Record<string, string> = {}) {
      await using proc = Bun.spawn({
        cmd: [bunExe(), fixture, version],
        env: { ...bunEnv, ...env },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).not.toMatch(/AddressSanitizer|ERROR: (Leak|Thread)Sanitizer/);
      expect(stdout.trim()).toStartWith("{");
      expect(exitCode).toBe(0);
      return JSON.parse(stdout.trim()) as {
        default: boolean[];
        mismatch: boolean[];
        checkServerIdentity: boolean[];
        portIsolation: { a: boolean[]; b: boolean[] };
        hostIsolation: boolean[];
        unix?: boolean[];
        unixPathIsolation?: { b: boolean[]; c: boolean[] };
      };
    }

    // Each run starts six TLS servers and performs ~12 handshakes in a
    // debug+ASAN subprocess, which can exceed the default timeout when all
    // four run under `describe.concurrent`.
    const timeout = isASAN ? 20_000 : 10_000;
    for (const version of ["TLSv1.2", "TLSv1.3"]) {
      it(
        `caches only verified sessions keyed on (host, port) (${version})`,
        async () => {
          const r = await run(version);
          expect({
            default: r.default,
            checkServerIdentity: r.checkServerIdentity,
            portIsolation: r.portIsolation,
            hostIsolation: r.hostIsolation,
          }).toEqual({
            // Second fresh connect to the same origin resumes.
            default: [false, true],
            // A JS checkServerIdentity callback is excluded (verdict arrives
            // off-thread after on_handshake), so the second fetch sees no
            // cached ticket.
            checkServerIdentity: [false, false],
            // Same hostname + SSLConfig, different port: no resumption.
            portIsolation: { a: [false], b: [false] },
            // Same port + SSLConfig, different connect hostname: no resumption.
            hostIsolation: [false, false],
          });
          if (!isWindows) {
            expect({ unix: r.unix, unixPathIsolation: r.unixPathIsolation }).toEqual({
              // Second fresh connect over the same socket path resumes.
              unix: [false, true],
              // Same URL + SSLConfig, different socket path: no resumption.
              unixPathIsolation: { b: [false], c: [false] },
            });
          }
          // A handshake rejected by checkServerIdentity (trusted chain, wrong
          // SAN) must not seed the cache. The fixture asserts each fetch
          // rejects with ERR_TLS_CERT_ALTNAME_INVALID; the client may RST
          // before the server completes its side of a TLS 1.3 handshake, so
          // fewer than two entries is acceptable.
          expect(r.mismatch).not.toContain(true);
        },
        timeout,
      );

      it(
        `is disabled by BUN_FEATURE_FLAG_DISABLE_FETCH_TLS_SESSION_CACHE (${version})`,
        async () => {
          const r = await run(version, { BUN_FEATURE_FLAG_DISABLE_FETCH_TLS_SESSION_CACHE: "1" });
          expect(r.default).toEqual([false, false]);
        },
        timeout,
      );
    }

    // A pooled keep-alive socket is mid-handshake while its server
    // renegotiates. The peer holds the client's renegotiation ClientHello, so
    // the client's next request picks the socket up in that state. Node is the
    // peer because BoringSSL cannot send a HelloRequest.
    async function pickUpMidRenegotiation(...mode: string[]) {
      await using peer = Bun.spawn({
        cmd: [nodeExe()!, join(import.meta.dir, "fetch.tls.renegotiation-peer-fixture.mjs")],
        env: { ...bunEnv, SERVER_CERT: validTls.cert, SERVER_KEY: validTls.key },
        // The peer exits when this pipe closes, so a timed-out test doesn't leave it running.
        stdin: "pipe",
        stdout: "pipe",
        stderr: "inherit",
      });
      // The peer prints "<relayPort> <controlPort>" when its servers listen.
      let line = "";
      for await (const chunk of peer.stdout) {
        line += new TextDecoder().decode(chunk);
        if (line.includes("\n")) break;
      }
      const ports = line.trim().split(" ");
      expect(ports).toHaveLength(2);

      await using client = Bun.spawn({
        cmd: [bunExe(), join(import.meta.dir, "fetch.tls.renegotiation-client-fixture.ts"), ...ports, ...mode],
        env: { ...bunEnv, CA_CERT: validTls.cert },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([client.stdout.text(), client.stderr.text(), client.exited]);
      return { stdout: stdout.trim().split("\n"), stderr, exitCode };
    }

    // The TLS setup of a connection (SNI, ALPN, the cached session) ran again
    // for the request that picked the socket up. BoringSSL aborts the process
    // when a session is offered after the handshake has begun. The setup also
    // took the session out of the cache.
    it.skipIf(!nodeExe())(
      "a request that reuses a pooled socket mid-renegotiation does not set up TLS again",
      async () => {
        const { stdout, stderr, exitCode } = await pickUpMidRenegotiation();
        expect(stderr).toBe("");
        expect(stdout).toEqual([
          "first ok",
          // 22 is a handshake record: the client's renegotiation ClientHello.
          "held record type 22",
          // The process died in the pooled pickup.
          "after the pooled pickup pong",
          "third ok",
          // The third request is on a connection of its own, and it resumes
          // the session that the first one cached.
          "resumed [false,true]",
        ]);
        expect(exitCode).toBe(0);
      },
      timeout,
    );

    // The request's write parks during the renegotiation. uSockets has to retry it afterwards.
    it.skipIf(!nodeExe())(
      "a request that reuses a pooled socket mid-renegotiation gets its answer",
      async () => {
        const { stdout, stderr, exitCode } = await pickUpMidRenegotiation("await-second");
        expect(stderr).toBe("");
        expect(stdout).toEqual(["first ok", "held record type 22", "after the pooled pickup pong", "second ok"]);
        expect(exitCode).toBe(0);
      },
      timeout,
    );
  });

  // Covers a family of HTTP-thread crashes (sentry BUN-2WC6 and siblings) where
  // a certificate identity failure during a handshake completed from the
  // SSL_read path, racing aborts, mid-handshake teardowns, and keepalive churn,
  // caused a finished HTTPClient to deliver its final result twice: the second
  // delivery read the freed AsyncHTTP clone and called through a null callback
  // pointer. The fixture drives that exact traffic shape and counts every
  // outcome; every failure must surface as a catchable error.
  it("rejects a trusted cert with a mismatched hostname cleanly under abort/timeout/keepalive churn", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), join(import.meta.dir, "fetch.tls.cert-mismatch-churn.fixture.ts")],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // Check stderr for sanitizer reports first (and unconditionally): a
    // recovered ASAN report can leave exit code 0, and on an abort this
    // surfaces the actual report instead of a bare exit-code mismatch.
    // Don't assert emptiness: debug builds emit benign startup noise.
    expect(stderr).not.toMatch(/AddressSanitizer|ERROR: (Leak|Thread)Sanitizer/);
    // 16 batches of 4 fetches per class, plus 3 stalled handshakes.
    const outcome = JSON.parse(stdout);
    expect(outcome).toEqual({
      mismatch: { altname: 64 },
      racedMismatch: { altname: expect.any(Number), aborted: expect.any(Number) },
      keepalive: { ok: expect.any(Number), churn: expect.any(Number) },
      stalled: { aborted: 3 },
      failures: [],
    });
    // Either side can win a race, but the totals are fixed.
    expect(outcome.racedMismatch.altname + outcome.racedMismatch.aborted).toBe(64);
    expect(outcome.keepalive.ok + outcome.keepalive.churn).toBe(64);
    expect(exitCode).toBe(0);
  }, 30_000);

  // When checkServerIdentity is provided, the HTTP thread sends an intermediate
  // progress update carrying the server certificate before response headers
  // arrive. If the connection then fails (e.g. an mTLS server rejects a
  // cert-less client and closes the socket after the handshake — issue #27275),
  // the failure result must still reject the fetch promise instead of being
  // swallowed by the "wait for metadata" early return.
  for (const withAbortSignal of [false, true]) {
    it(`fetch with checkServerIdentity rejects when connection closes before response headers${
      withAbortSignal ? " (with AbortSignal)" : ""
    }`, async () => {
      // TLS server that completes the handshake, receives the request, and
      // then immediately closes the socket without sending any HTTP response.
      const server = tls.createServer({ key: validTls.key, cert: validTls.cert }, socket => {
        socket.once("data", () => socket.destroy());
      });
      try {
        const { promise: listening, resolve: onListening } = Promise.withResolvers<void>();
        server.listen(0, onListening);
        await listening;
        const port = (server.address() as import("node:net").AddressInfo).port;

        const controller = withAbortSignal ? new AbortController() : undefined;
        let checkServerIdentityCalled = false;
        let err: unknown;
        try {
          await fetch(`https://localhost:${port}/`, {
            keepalive: false,
            signal: controller?.signal,
            tls: {
              ca: validTls.cert,
              checkServerIdentity() {
                checkServerIdentityCalled = true;
                return undefined;
              },
            },
          });
        } catch (e) {
          err = e;
        }

        // Previously the `await fetch(...)` above never settled and this test
        // timed out; with an AbortSignal attached, `controller.abort()` fired
        // the DOM event but the promise still hung because the FetchTasklet
        // had already been torn down. Node's `https.get` in the same scenario
        // emits `error` with ECONNRESET ("socket hang up").
        expect(checkServerIdentityCalled).toBe(true);
        expect(err).toBeInstanceOf(Error);
        expect((err as NodeJS.ErrnoException).code).toBe("ECONNRESET");

        // Aborting after the promise settled is a no-op but must not throw.
        controller?.abort();
        if (controller) expect(controller.signal.aborted).toBe(true);
      } finally {
        // Not awaited: Bun's tls.Server currently doesn't decrement its
        // connection count when the server-side socket is destroyed, so the
        // close callback never fires here. The listening handle is released
        // immediately regardless.
        server.close();
      }
    });
  }

  it("fetch with self-sign tls should throw", async () => {
    await createServer(CERT_LOCALHOST_IP, async port => {
      const urls = [`https://localhost:${port}`, `https://127.0.0.1:${port}`];
      await Promise.all(
        urls.map(async url => {
          try {
            await fetch(url).then((res: Response) => res.blob());
            expect.unreachable();
          } catch (e: any) {
            expect(e.code).toBe("DEPTH_ZERO_SELF_SIGNED_CERT");
          }
        }),
      );
    });
  });

  // https://github.com/oven-sh/bun/issues/44365
  it("trusts a self-issued certificate without keyCertSign only when `ca` holds that very certificate", async () => {
    const pem = (name: string) =>
      readFileSync(join(import.meta.dir, "../../node/tls/fixtures/pinned-leaf", name), "utf8");
    const attempt = (port: number, ca: string) =>
      fetch(`https://localhost:${port}`, { keepalive: false, tls: { ca } }).then(
        res => res.text(),
        error => error.code,
      );
    await createServer({ key: pem("dev-key.pem"), cert: pem("dev-cert.pem") }, async port => {
      expect(await attempt(port, pem("dev-cert.pem"))).toBe("Hello World");
      expect(await attempt(port, pem("other-key-cert.pem"))).toBe("UNABLE_TO_VERIFY_LEAF_SIGNATURE");
    });
    await createServer({ key: pem("expired-key.pem"), cert: pem("expired-cert.pem") }, async port => {
      expect(await attempt(port, pem("expired-cert.pem"))).toBe("CERT_HAS_EXPIRED");
    });
  });

  it("fetch with invalid tls should throw", async () => {
    await createServer(CERT_EXPIRED, async port => {
      await Promise.all(
        [`https://localhost:${port}`, `https://127.0.0.1:${port}`].map(async url => {
          try {
            await fetch(url).then((res: Response) => res.blob());
            expect.unreachable();
          } catch (e: any) {
            expect(e.code).toBe("CERT_HAS_EXPIRED");
          }
        }),
      );
    });
  });

  it("fetch with checkServerIdentity failing should throw", async () => {
    await createServer(CERT_LOCALHOST_IP, async port => {
      try {
        await fetch(`https://localhost:${port}`, {
          keepalive: false,
          tls: {
            ca: validTls.cert,
            checkServerIdentity() {
              return new Error("CustomError");
            },
          },
        }).then((res: Response) => res.blob());

        expect.unreachable();
      } catch (e: any) {
        expect(e.message).toBe("CustomError");
      }
    });
  });

  const invalidReturnValue = (received: string) => ({
    name: "TypeError",
    code: "ERR_INVALID_RETURN_VALUE",
    message: `Expected undefined or an Error to be returned from the "tls.checkServerIdentity" function but got ${received}.`,
  });
  const settled = (response: Promise<Response>) =>
    response.then(
      async res => ({ body: await res.text() }),
      e => ({ name: e?.name, code: e?.code, message: e?.message }),
    );

  // Node fails the connection for every truthy return value, not only for an
  // Error (onConnectSecure in lib/internal/tls/wrap.js). An `async` callback
  // returns a Promise, so it approves nothing.
  it("checkServerIdentity approves the certificate only with a falsy return value", async () => {
    const served: string[] = [];
    using server = Bun.serve({
      port: 0,
      tls: CERT_LOCALHOST_IP,
      fetch(req) {
        served.push(decodeURIComponent(new URL(req.url).pathname.slice(1)));
        return new Response("Hello World");
      },
    });
    const request = (label: string, tlsOptions: object) =>
      settled(
        fetch(`https://localhost:${server.port}/${encodeURIComponent(label)}`, {
          keepalive: false,
          tls: { ca: validTls.cert, ...tlsOptions },
        }),
      );
    const verdicts: Record<string, () => unknown> = {
      "undefined": () => undefined,
      "null": () => null,
      "false": () => false,
      "0": () => 0,
      "empty string": () => "",
      "Error": () => new Error("pin mismatch"),
      "thrown Error": () => {
        throw new Error("thrown");
      },
      "true": () => true,
      "1": () => 1,
      "string": () => "pin mismatch",
      "async, resolves to undefined": async () => undefined,
      "async, resolves to an Error": async () => new Error("pin mismatch"),
    };
    const outcomes: Record<string, unknown> = {};
    await Promise.all(
      Object.entries(verdicts).map(async ([label, checkServerIdentity]) => {
        outcomes[label] = await request(label, { checkServerIdentity });
      }),
    );
    const approved = { body: "Hello World" };
    expect(outcomes).toEqual({
      "undefined": approved,
      "null": approved,
      "false": approved,
      "0": approved,
      "empty string": approved,
      "Error": { name: "Error", code: undefined, message: "pin mismatch" },
      "thrown Error": { name: "Error", code: undefined, message: "thrown" },
      "true": invalidReturnValue("type boolean (true)"),
      "1": invalidReturnValue("type number (1)"),
      "string": invalidReturnValue("type string ('pin mismatch')"),
      "async, resolves to undefined": invalidReturnValue("an instance of Promise"),
      "async, resolves to an Error": invalidReturnValue("an instance of Promise"),
    });
    // A request never reaches a server whose certificate was not approved.
    expect(served.sort()).toEqual(["0", "empty string", "false", "null", "undefined"]);

    // With `rejectUnauthorized: false` the callback runs and what it returns is ignored.
    const ignored = await request("ignored", { rejectUnauthorized: false, checkServerIdentity: () => true });
    expect(ignored).toEqual(approved);
  });

  // Node fails the connection with the value the callback returned. An Error
  // need not be an ErrorInstance cell, so every object is handed back as it is.
  it("fetch() rejects with the object that checkServerIdentity returns", async () => {
    await createServer(CERT_LOCALHOST_IP, async port => {
      function LegacyError(this: { message: string }, message: string) {
        this.message = message;
      }
      inherits(LegacyError, Error);
      const reasons: Record<string, object> = {
        "Error": new Error("pin mismatch"),
        "DOMException": new DOMException("pin mismatch", "SecurityError"),
        "util.inherits() error": new (LegacyError as any)("pin mismatch"),
        "plain object": { message: "pin mismatch" },
      };
      const sameObject: Record<string, boolean> = {};
      for (const [label, reason] of Object.entries(reasons)) {
        const rejection = await fetch(`https://localhost:${port}`, {
          keepalive: false,
          tls: { ca: validTls.cert, checkServerIdentity: () => reason } as any,
        }).then(
          () => "resolved",
          e => e,
        );
        sameObject[label] = rejection === reason;
      }
      expect(sameObject).toEqual({
        "Error": true,
        "DOMException": true,
        "util.inherits() error": true,
        "plain object": true,
      });
    });
  });

  it("a session's checkServerIdentity approves the certificate only with a falsy return value", async () => {
    await createServer(CERT_LOCALHOST_IP, async port => {
      const outcomes: Record<string, unknown> = {};
      const verdicts: Record<string, () => unknown> = {
        "undefined": () => undefined,
        "true": () => true,
        "async": async () => undefined,
      };
      for (const [label, checkServerIdentity] of Object.entries(verdicts)) {
        using session = new Bun.FetchSession({ tls: { ca: validTls.cert, checkServerIdentity } as any });
        outcomes[label] = await settled(fetch(`https://localhost:${port}`, { session }));
      }
      expect(outcomes).toEqual({
        "undefined": { body: "Hello World" },
        "true": invalidReturnValue("type boolean (true)"),
        "async": invalidReturnValue("an instance of Promise"),
      });
    });
  });

  // A function given here replaces Bun's own hostname check, so one that
  // approves by mistake turns hostname verification off.
  it("a checkServerIdentity that can no longer be called approves nothing", async () => {
    // --isolate=modules shares built-in modules, so `fs` carries the function into b, and retires the node:vm realm of a.
    const check = `
      import { test } from "bun:test";
      import fs from "node:fs";
      test("fetch", async () => {
        let heard = 0;
        await using server = Bun.serve({
          port: 0,
          hostname: "127.0.0.1",
          tls: ${JSON.stringify(validTls)},
          fetch: () => (heard++, new Response()),
        });
        const tls = { ca: ${JSON.stringify(validTls.cert)}, checkServerIdentity: fs.approve };
        const results = [];
        for (const request of [() => fetch(server.url, { tls }), () => new Bun.FetchSession({ tls }).fetch(server.url)]) {
          results.push(await request().then(response => response.status, error => error.code));
        }
        console.log(JSON.stringify({ results, heard, asked: fs.asked }));
      });
    `;
    using dir = tempDir("fetch-tls-retired-callback", {
      "a.test.ts": `
        import vm from "node:vm";
        ${check}
        fs.asked = 0;
        fs.approve = vm.runInNewContext("() => { fs.asked++; }", { fs });
      `,
      "b.test.ts": check,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--isolate=modules", "--timeout=30000", "./a.test.ts", "./b.test.ts"],
      cwd: String(dir),
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout.match(/^{.*$/gm)?.map(line => JSON.parse(line))).toEqual([
      { results: [200, 200], heard: 2, asked: 2 },
      { results: ["ERR_TLS_CERT_ALTNAME_INVALID", "ERR_TLS_CERT_ALTNAME_INVALID"], heard: 0, asked: 2 },
    ]);
    if (exitCode !== 0) expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  it("an async checkServerIdentity does not turn hostname verification off", async () => {
    // This certificate names only DNS:localhost, and the request dials 127.0.0.1.
    await createServer(CERT_LOCALHOST_ONLY, async port => {
      const outcome = (checkServerIdentity?: unknown) =>
        settled(
          fetch(`https://127.0.0.1:${port}`, {
            keepalive: false,
            tls: { ca: CERT_LOCALHOST_ONLY.cert, checkServerIdentity } as any,
          }),
        );
      expect({
        none: await outcome(),
        sync: await outcome((hostname: string, cert: tls.PeerCertificate) => tls.checkServerIdentity(hostname, cert)),
        async: await outcome(async (hostname: string, cert: tls.PeerCertificate) =>
          tls.checkServerIdentity(hostname, cert),
        ),
      }).toEqual({
        none: {
          name: "TypeError",
          code: "ERR_TLS_CERT_ALTNAME_INVALID",
          message: expect.stringContaining("ERR_TLS_CERT_ALTNAME_INVALID"),
        },
        sync: {
          name: "Error",
          code: "ERR_TLS_CERT_ALTNAME_INVALID",
          message: "Hostname/IP does not match certificate's altnames: IP: 127.0.0.1 is not in the cert's list: ",
        },
        async: invalidReturnValue("an instance of Promise"),
      });
    });
  });

  // The Bun.FetchSession constructor has the same rule (fetch-session.test.ts).
  it("fetch() rejects a tls.checkServerIdentity that is not a function", async () => {
    await createServer(CERT_LOCALHOST_IP, async port => {
      const outcome = (checkServerIdentity: unknown) =>
        fetch(`https://localhost:${port}`, {
          keepalive: false,
          tls: { ca: validTls.cert, checkServerIdentity } as any,
        }).then(
          res => res.text(),
          e => `${e.code}: ${e.message}`,
        );
      const invalid = (received: string) =>
        `ERR_INVALID_ARG_TYPE: The "tls.checkServerIdentity" property must be of type function. Received ${received}`;
      expect({
        string: await outcome("yes"),
        true: await outcome(true),
        false: await outcome(false),
        number: await outcome(1),
        object: await outcome({}),
        null: await outcome(null),
        undefined: await outcome(undefined),
        function: await outcome(() => undefined),
      }).toEqual({
        string: invalid("string"),
        true: invalid("boolean"),
        false: invalid("boolean"),
        number: invalid("number"),
        object: invalid("object"),
        null: "Hello World",
        undefined: "Hello World",
        function: "Hello World",
      });
    });
  });

  it("checkServerIdentity rejection prevents the request from being transmitted", async () => {
    // Records every plaintext (post-TLS-decryption) byte each connection
    // delivers. Nothing here waits on the rejected connection's server-side
    // lifecycle: the client tears that connection down as soon as
    // checkServerIdentity rejects, and on Windows the RST can arrive before
    // the server even accepts the socket, so its 'connection'/'close' events
    // are not guaranteed to fire.
    const receivedPerConnection: Buffer[][] = [];
    const server = tls.createServer({ key: validTls.key, cert: validTls.cert }, socket => {
      const chunks: Buffer[] = [];
      receivedPerConnection.push(chunks);
      socket.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
        // Reply to any complete request so the control fetch below can
        // round-trip.
        if (Buffer.concat(chunks).includes("\r\n\r\n")) {
          socket.end("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok");
        }
      });
      socket.on("error", () => {});
    });
    server.on("connection", rawSocket => {
      rawSocket.on("error", () => {});
    });
    try {
      const { promise: listening, resolve: onListening } = Promise.withResolvers<void>();
      server.listen(0, onListening);
      await listening;
      const port = (server.address() as import("node:net").AddressInfo).port;

      let err: unknown;
      try {
        await fetch(`https://localhost:${port}/`, {
          keepalive: false,
          headers: { Authorization: "Bearer super-secret-token" },
          tls: {
            ca: validTls.cert,
            checkServerIdentity() {
              return new Error("pinned");
            },
          },
        });
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).toBe("pinned");

      // Prove the rejected request never reached the server without waiting on
      // that connection's events: complete a full round trip on a control
      // request, then assert the control request is the only plaintext the
      // server ever decrypted. Anything the rejected connection had
      // transmitted would have been recorded long before the control response
      // made it back.
      const control = await fetch(`https://localhost:${port}/control`, {
        keepalive: false,
        tls: { ca: validTls.cert },
      });
      expect(await control.text()).toBe("ok");
      expect(control.status).toBe(200);

      // `localhost` can resolve to both ::1 and 127.0.0.1 and the client races
      // both, so connections that delivered no plaintext (handshake aborted or
      // race loser) are expected; none of them may have carried request bytes.
      const nonEmpty = receivedPerConnection.map(chunks => Buffer.concat(chunks)).filter(b => b.byteLength > 0);
      expect(nonEmpty.map(b => b.toString())).toEqual([expect.stringMatching(/^GET \/control HTTP\/1\.1\r\n/)]);
      expect(nonEmpty[0].includes("super-secret-token")).toBe(false);
    } finally {
      server.close();
    }
  });

  it("checkServerIdentity approval still transmits the request and round-trips the response", async () => {
    const receivedPerConnection: Buffer[][] = [];
    const server = tls.createServer({ key: validTls.key, cert: validTls.cert }, socket => {
      const chunks: Buffer[] = [];
      receivedPerConnection.push(chunks);
      socket.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
        // Reply once the request headers have fully arrived.
        if (Buffer.concat(chunks).includes("\r\n\r\n")) {
          socket.end("HTTP/1.1 200 OK\r\nContent-Length: 8\r\nConnection: close\r\n\r\napproved");
        }
      });
      socket.on("error", () => {});
    });
    try {
      const { promise: listening, resolve: onListening } = Promise.withResolvers<void>();
      server.listen(0, onListening);
      await listening;
      const port = (server.address() as import("node:net").AddressInfo).port;

      const verified: string[] = [];
      const res = await fetch(`https://localhost:${port}/`, {
        keepalive: false,
        tls: {
          ca: validTls.cert,
          checkServerIdentity(hostname: string) {
            verified.push(hostname);
            return undefined;
          },
        },
      });
      expect(await res.text()).toBe("approved");
      expect(verified).toEqual(["localhost"]);
      expect(receivedPerConnection.length).toBe(1);
      const request = Buffer.concat(receivedPerConnection[0]).toString();
      expect(request).toStartWith("GET / HTTP/1.1\r\n");
    } finally {
      server.close();
    }
  });

  // A keep-alive HTTPS server that counts accepted TCP connections (not
  // completed handshakes, so a client that aborts after verifying still counts).
  async function countingKeepAliveServer() {
    let connections = 0;
    const server = tls.createServer({ key: validTls.key, cert: validTls.cert }, socket => {
      const chunks: Buffer[] = [];
      socket.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
        if (Buffer.concat(chunks).includes("\r\n\r\n")) {
          chunks.length = 0;
          socket.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok");
        }
      });
      socket.on("error", () => {});
    });
    server.on("connection", () => connections++);
    const { promise: listening, resolve: onListening } = Promise.withResolvers<void>();
    server.listen(0, onListening);
    await listening;
    const port = (server.address() as import("node:net").AddressInfo).port;
    return {
      url: `https://127.0.0.1:${port}/`,
      get connections() {
        return connections;
      },
      [Symbol.dispose]() {
        server.close();
      },
    };
  }

  // A closure has no identity a pool key could compare, and most callers
  // write a fresh one per request: if such requests shared connections, the
  // second callback would never see the peer the first one approved.
  it("runs a per-request checkServerIdentity on a connection of its own", async () => {
    using server = await countingKeepAliveServer();
    const seen: { hostname: string; fingerprint: string }[] = [];
    for (let i = 0; i < 3; i++) {
      const res = await fetch(server.url, {
        tls: {
          ca: validTls.cert,
          checkServerIdentity(hostname: string, cert: tls.PeerCertificate) {
            seen.push({ hostname, fingerprint: cert.fingerprint256 });
            return undefined;
          },
        },
      });
      expect(await res.text()).toBe("ok");
    }
    expect(seen).toEqual(Array(3).fill({ hostname: "127.0.0.1", fingerprint: expect.any(String) }));
    expect(server.connections).toBe(3);
  });

  it("a strict per-request checkServerIdentity runs although a permissive one approved the same server", async () => {
    using server = await countingKeepAliveServer();
    const calls: string[] = [];
    const permissive = await fetch(server.url, {
      tls: {
        ca: validTls.cert,
        checkServerIdentity() {
          calls.push("permissive");
          return undefined;
        },
      },
    });
    expect(await permissive.text()).toBe("ok");
    const strict = await fetch(server.url, {
      tls: {
        ca: validTls.cert,
        checkServerIdentity() {
          calls.push("strict");
          return new Error("pinned certificate mismatch");
        },
      },
    }).then(
      r => r.status,
      e => e.message,
    );
    expect(strict).toBe("pinned certificate mismatch");
    expect(calls).toEqual(["permissive", "strict"]);
    expect(server.connections).toBe(2);
  });

  it("an https request to a server that does not speak TLS rejects with EPROTO", async () => {
    const server = net.createServer(socket => {
      socket.on("error", () => {});
      // Answers the ClientHello in plaintext and leaves closing to the client.
      socket.once("data", () => socket.write("HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n"));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const error = await fetch(`https://127.0.0.1:${(server.address() as net.AddressInfo).port}/`).catch(e => e);
      expect({ code: error.code, message: error.message }).toEqual({
        code: "EPROTO",
        message: "EPROTO: The TLS handshake failed. Does the server speak TLS on this port?",
      });
    } finally {
      server.close();
    }
  });

  it("a checkServerIdentity on a plain http request does not cost it its keep-alive", async () => {
    const ports = new Set<number>();
    using counting = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req, srv) {
        ports.add(srv.requestIP(req)!.port);
        return new Response("ok");
      },
    });
    for (let i = 0; i < 3; i++) {
      const res = await fetch(counting.url, { tls: { checkServerIdentity: () => undefined } });
      expect(await res.text()).toBe("ok");
    }
    // One client port: one connection.
    expect(ports.size).toBe(1);
  });

  it("a redirect between schemes pools each hop by its own scheme under a per-request checkServerIdentity", async () => {
    const checked = () => ({ tls: { ca: validTls.cert, checkServerIdentity: () => undefined } });
    const trusting = { tls: { ca: validTls.cert } };

    // http -> https
    {
      using secure = await countingKeepAliveServer();
      const plainPorts = new Set<number>();
      using plain = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch(req, srv) {
          plainPorts.add(srv.requestIP(req)!.port);
          return new URL(req.url).pathname === "/go" ? Response.redirect(secure.url, 302) : new Response("plain");
        },
      });
      expect(await (await fetch(`${plain.url}go`, checked())).text()).toBe("ok");
      // The http hop's socket went back to the pool. (Its key includes the TLS
      // options, also for a plain socket.)
      expect(await (await fetch(plain.url, trusting)).text()).toBe("plain");
      expect(plainPorts.size).toBe(1);
      // The https hop's, which only the closure vouched for, did not.
      expect(secure.connections).toBe(1);
      expect(await (await fetch(secure.url, trusting)).text()).toBe("ok");
      expect(secure.connections).toBe(2);
    }

    // https -> http
    {
      using plain = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("plain") });
      let connections = 0;
      const secure = tls.createServer({ key: validTls.key, cert: validTls.cert }, socket => {
        socket.on("error", () => {});
        socket.on("data", chunk => {
          const redirect = chunk.toString().startsWith("GET /go ");
          socket.write(
            redirect
              ? `HTTP/1.1 302 Found\r\nLocation: ${plain.url}\r\nContent-Length: 0\r\n\r\n`
              : "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok",
          );
        });
      });
      secure.on("connection", () => connections++);
      secure.listen(0, "127.0.0.1");
      await once(secure, "listening");
      try {
        const origin = `https://127.0.0.1:${(secure.address() as net.AddressInfo).port}`;
        expect(await (await fetch(`${origin}/go`, checked())).text()).toBe("plain");
        expect(connections).toBe(1);
        // The socket the redirect left is not there for a request the closure never ran for.
        expect(await (await fetch(`${origin}/`, trusting)).text()).toBe("ok");
        expect(connections).toBe(2);
      } finally {
        secure.close();
      }
    }
  });

  it("a per-request checkServerIdentity neither takes nor leaves a pooled connection", async () => {
    using server = await countingKeepAliveServer();
    const plain = () => fetch(server.url, { tls: { ca: validTls.cert } }).then(r => r.text());
    expect(await plain()).toBe("ok");
    let called = 0;
    const checked = await fetch(server.url, {
      tls: {
        ca: validTls.cert,
        checkServerIdentity() {
          called++;
          return undefined;
        },
      },
    });
    expect(await checked.text()).toBe("ok");
    expect({ called, connections: server.connections }).toEqual({ called: 1, connections: 2 });
    // The plain request finds its own connection, not the checked one.
    expect(await plain()).toBe("ok");
    expect(server.connections).toBe(2);
  });

  // https://github.com/oven-sh/bun/issues/40308: like Node's https.Agent, a
  // session's callback runs when a connection is established, and the
  // session's later requests reuse the approved connection.
  it("reuses the keep-alive connection across the requests of a session that supplies checkServerIdentity", async () => {
    using server = await countingKeepAliveServer();
    const seen: { hostname: string; fingerprint: string }[] = [];
    using session = new Bun.FetchSession({
      tls: {
        ca: validTls.cert,
        checkServerIdentity(hostname: string, cert: tls.PeerCertificate) {
          seen.push({ hostname, fingerprint: cert.fingerprint256 });
          return undefined;
        },
      },
    });
    for (let i = 0; i < 4; i++) {
      const res = await fetch(server.url, { session });
      expect(await res.text()).toBe("ok");
    }
    expect(seen).toEqual([{ hostname: "127.0.0.1", fingerprint: expect.any(String) }]);
    expect(server.connections).toBe(1);
  });

  it("a checkServerIdentity request never takes a pooled connection established with NODE_TLS_REJECT_UNAUTHORIZED=0", async () => {
    // Self-signed and not in any CA store: only a lax request can connect.
    // NODE_TLS_REJECT_UNAUTHORIZED (rather than tls.rejectUnauthorized) keeps
    // lax and strict requests on the same default TLS context / pool key.
    using server = await countingKeepAliveServer();
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const url = process.argv[1];
          process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
          for (let i = 0; i < 2; i++) await fetch(url).then(r => r.text());
          process.env.NODE_TLS_REJECT_UNAUTHORIZED = "1";
          let calls = 0;
          const result = await fetch(url, { tls: { checkServerIdentity: () => void calls++ } }).then(
            r => r.text(),
            e => e.code,
          );
          // Back to lax: the pooled connection is still there for it.
          process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
          await fetch(url).then(r => r.text());
          console.log(JSON.stringify({ result, calls }));
        `,
        server.url,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    // Had it taken the pooled connection, the request would have succeeded;
    // instead it dialed its own (2nd) connection, which failed chain
    // verification before the callback could run. The final lax request found
    // the 1st connection still pooled.
    expect(JSON.parse(stdout)).toEqual({ result: "DEPTH_ZERO_SELF_SIGNED_CERT", calls: 0 });
    expect(server.connections).toBe(2);
    expect(exitCode).toBe(0);
  });

  it("honors a tls.ciphers list on the request", async () => {
    let secureConnections = 0;
    const server = tls.createServer(
      {
        key: validTls.key,
        cert: validTls.cert,
        ciphers: "ECDHE-RSA-AES128-GCM-SHA256",
        maxVersion: "TLSv1.2",
      },
      socket => {
        secureConnections++;
        const chunks: Buffer[] = [];
        socket.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
          if (Buffer.concat(chunks).includes("\r\n\r\n")) {
            socket.end("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok");
          }
        });
        socket.on("error", () => {});
      },
    );
    server.on("tlsClientError", () => {});
    try {
      const { promise: listening, resolve: onListening } = Promise.withResolvers<void>();
      server.listen(0, onListening);
      await listening;
      const port = (server.address() as import("node:net").AddressInfo).port;
      const url = `https://127.0.0.1:${port}/`;

      const matching = await fetch(url, {
        keepalive: false,
        tls: { ca: validTls.cert, ciphers: "ECDHE-RSA-AES128-GCM-SHA256" },
      });
      expect(await matching.text()).toBe("ok");
      expect(matching.status).toBe(200);
      expect(secureConnections).toBe(1);

      let err: unknown;
      try {
        await fetch(url, {
          keepalive: false,
          tls: { ca: validTls.cert, ciphers: "ECDHE-RSA-AES256-GCM-SHA384" },
        });
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(Error);
      expect(secureConnections).toBe(1);
    } finally {
      server.close();
    }
  });

  it("fetch with self-sign certificate tls + rejectUnauthorized: false should not throw", async () => {
    await createServer(CERT_LOCALHOST_IP, async port => {
      const urls = [`https://localhost:${port}`, `https://127.0.0.1:${port}`];
      await Promise.all(
        urls.map(async url => {
          try {
            const result = await fetch(url, { tls: { rejectUnauthorized: false } }).then((res: Response) => res.text());
            expect(result).toBe("Hello World");
          } catch {
            expect.unreachable();
          }
        }),
      );
    });
  });

  it("fetch with invalid tls + rejectUnauthorized: false should not throw", async () => {
    await createServer(CERT_EXPIRED, async port => {
      const urls = [`https://localhost:${port}`, `https://127.0.0.1:${port}`];
      await Promise.all(
        urls.map(async url => {
          try {
            const result = await fetch(url, { tls: { rejectUnauthorized: false } }).then((res: Response) => res.text());
            expect(result).toBe("Hello World");
          } catch (e) {
            expect.unreachable();
          }
        }),
      );
    });
  });

  it("fetch should respect rejectUnauthorized env", async () => {
    await createServer(CERT_EXPIRED, async port => {
      const url = `https://localhost:${port}`;

      const promises: Promise<number>[] = [];
      for (let i = 0; i < 2; i++) {
        const proc = Bun.spawn({
          env: {
            ...bunEnv,
            SERVER: url,
            NODE_TLS_REJECT_UNAUTHORIZED: i.toString(),
          },
          stderr: "inherit",
          stdout: "inherit",
          stdin: "inherit",
          cmd: [bunExe(), join(import.meta.dir, "fetch-reject-authorized-env-fixture.js")],
        });

        promises.push(proc.exited);
      }

      const [exitCode1, exitCode2] = await Promise.all(promises);
      expect(exitCode1).toBe(0);
      expect(exitCode2).toBe(1);
    });
  });

  for (const mode of ["main thread", "SHARE_ENV worker"]) {
    it(`delete process.env.NODE_TLS_REJECT_UNAUTHORIZED restores certificate verification (${mode})`, async () => {
      using server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        tls: CERT_EXPIRED,
        fetch() {
          return new Response("Hello World");
        },
      });
      const steps = `
        async function attempt() {
          try {
            const res = await fetch(process.env.SERVER, { keepalive: false });
            return await res.text();
          } catch (e) {
            return e.code;
          }
        }
        async function run() {
          const out = [];
          process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
          out.push(await attempt());
          delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
          out.push(String(process.env.NODE_TLS_REJECT_UNAUTHORIZED));
          out.push(await attempt());
          process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
          out.push(await attempt());
          process.env.NODE_TLS_REJECT_UNAUTHORIZED = "1";
          out.push(await attempt());
          return out;
        }
      `;
      const script =
        mode === "SHARE_ENV worker"
          ? `
        const { Worker, SHARE_ENV } = require("worker_threads");
        const worker = new Worker(
          ${JSON.stringify(steps + `run().then(out => require("worker_threads").parentPort.postMessage(out));`)},
          { eval: true, env: SHARE_ENV },
        );
        worker.on("message", out => console.log(JSON.stringify(out)));
        worker.on("error", e => { console.error(e); process.exit(1); });
        worker.on("exit", code => { if (code !== 0) process.exit(code); });
      `
          : steps + `console.log(JSON.stringify(await run()));`;
      const { NODE_TLS_REJECT_UNAUTHORIZED: _, ...env } = bunEnv as Record<string, string | undefined>;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", script],
        env: { ...env, SERVER: `https://127.0.0.1:${server.port}` },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stdout ? JSON.parse(stdout) : stderr).toEqual([
        "Hello World",
        "undefined",
        "CERT_HAS_EXPIRED",
        "Hello World",
        "CERT_HAS_EXPIRED",
      ]);
      expect(exitCode).toBe(0);
    });
  }

  // Alone: the others keep the event loop busy for longer than the threshold.
  it.serial("fetch timeout works on tls", async () => {
    const over = Promise.withResolvers<void>();
    using server = Bun.serve({
      tls: validTls,
      // Explicit 127.0.0.1 (in the cert's SAN): "localhost" binds ::1 on
      // v6-first resolvers while the fetch client pins localhost to
      // 127.0.0.1, turning the timeout under test into ConnectionRefused.
      hostname: "127.0.0.1",
      port: 0,
      rejectUnauthorized: false,
      async fetch() {
        async function* body() {
          yield "Hello, ";
          // Only the timeout can end the request.
          await over.promise;
        }
        return new Response(body);
      },
    } as Bun.Serve.Options<undefined>);
    const TIMEOUT = 200;
    const THRESHOLD = 150 * (isASAN ? 2 : 1); // ASAN can be very slow, so we need to increase the threshold for it

    const start = performance.now();
    const error = await fetch(server.url, { signal: AbortSignal.timeout(TIMEOUT), tls: { ca: validTls.cert } })
      .then(res => res.text())
      .catch(error => error);
    const total = performance.now() - start;
    over.resolve();
    expect(error.name).toBe("TimeoutError");
    expect(total).toBeGreaterThanOrEqual(TIMEOUT - THRESHOLD);
    expect(total).toBeLessThanOrEqual(TIMEOUT + THRESHOLD);
  });

  it("fetch should use NODE_EXTRA_CA_CERTS", async () => {
    using server = Bun.serve({
      port: 0,
      tls: validTls,
      fetch() {
        return new Response("OK");
      },
    });
    const cert_path = join(tmpdirSync(), "cert.pem");
    await Bun.write(cert_path, validTls.cert);

    const proc = Bun.spawn({
      env: {
        ...bunEnv,
        SERVER: server.url as any,
        NODE_EXTRA_CA_CERTS: cert_path,
      },
      stderr: "inherit",
      stdout: "inherit",
      stdin: "inherit",
      cmd: [bunExe(), join(import.meta.dir, "fetch.tls.extra-cert.fixture.js")],
    });

    expect(await proc.exited).toBe(0);
  });

  it("fetch should use NODE_EXTRA_CA_CERTS even if the used CA is not first in bundle", async () => {
    using server = Bun.serve({
      port: 0,
      tls: validTls,
      fetch() {
        return new Response("OK");
      },
    });

    const bundlePath = join(tmpdirSync(), "bundle.pem");
    const bundleContent = `${expiredTls.cert}\n${validTls.cert}`;
    await Bun.write(bundlePath, bundleContent);

    const proc = Bun.spawn({
      env: {
        ...bunEnv,
        SERVER: server.url as any,
        NODE_EXTRA_CA_CERTS: bundlePath,
      },
      stderr: "inherit",
      stdout: "inherit",
      stdin: "inherit",
      cmd: [bunExe(), join(import.meta.dir, "fetch.tls.extra-cert.fixture.js")],
    });

    expect(await proc.exited).toBe(0);
  });

  it("fetch should ignore invalid NODE_EXTRA_CA_CERTS", async () => {
    using server = Bun.serve({
      port: 0,
      tls: validTls,
      fetch() {
        return new Response("OK");
      },
    });

    for (const invalid of ["not-exist.pem", "", " "]) {
      const proc = Bun.spawn({
        env: {
          ...bunEnv,
          SERVER: server.url as any,
          NODE_EXTRA_CA_CERTS: invalid,
        },
        stderr: "pipe",
        stdout: "inherit",
        stdin: "inherit",
        cmd: [bunExe(), join(import.meta.dir, "fetch.tls.extra-cert.fixture.js")],
      });

      expect(await proc.exited).toBe(1);
      expect(await proc.stderr.text()).toContain("DEPTH_ZERO_SELF_SIGNED_CERT");
    }
  });

  // Windows drops what the client has yet to read when the reset arrives.
  it.skipIf(isWindows)("reads a response that the server sent before it reset the upload", async () => {
    const server = tls.createServer(validTls, socket => {
      socket.on("error", () => {});
      socket.once("data", () => {
        // destroy() with the body unread sends an RST, which fails the client's next send().
        socket.pause();
        socket.write("HTTP/1.1 413 Payload Too Large\r\nConnection: close\r\nContent-Length: 3\r\n\r\nbig", () =>
          socket.destroy(),
        );
      });
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    try {
      const body = Buffer.alloc(16 * 1024 * 1024, "x");
      for (let i = 0; i < 5; i++) {
        const response = await fetch(`https://127.0.0.1:${(server.address() as net.AddressInfo).port}/`, {
          method: "POST",
          body,
          tls: { rejectUnauthorized: false },
        });
        expect({ status: response.status, text: await response.text() }).toEqual({ status: 413, text: "big" });
      }
    } finally {
      server.close();
    }
  });

  it("fetch should ignore NODE_EXTRA_CA_CERTS if it's contains invalid cert", async () => {
    using server = Bun.serve({
      port: 0,
      tls: validTls,
      fetch() {
        return new Response("OK");
      },
    });

    const mixedValidAndInvalidCertsBundlePath = join(tmpdirSync(), "mixed-valid-and-invalid-certs-bundle.pem");
    await Bun.write(mixedValidAndInvalidCertsBundlePath, `${invalidTls.cert}\n${validTls.cert}`);

    const mixedInvalidAndValidCertsBundlePath = join(tmpdirSync(), "mixed-invalid-and-valid-certs-bundle.pem");
    await Bun.write(mixedInvalidAndValidCertsBundlePath, `${validTls.cert}\n${invalidTls.cert}`);

    for (const invalid of [mixedValidAndInvalidCertsBundlePath, mixedInvalidAndValidCertsBundlePath]) {
      const proc = Bun.spawn({
        env: {
          ...bunEnv,
          SERVER: server.url as any,
          NODE_EXTRA_CA_CERTS: invalid,
        },
        stderr: "pipe",
        stdout: "inherit",
        stdin: "inherit",
        cmd: [bunExe(), join(import.meta.dir, "fetch.tls.extra-cert.fixture.js")],
      });

      expect(await proc.exited).toBe(1);
      const stderr = await proc.stderr.text();
      expect(stderr).toContain("DEPTH_ZERO_SELF_SIGNED_CERT");
      expect(stderr).toContain("Warning: Ignoring extra certs from");
    }
  });

  it("resolves a relative tls.caFile against the cwd at fetch() time", async () => {
    using server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      tls: validTls,
      fetch: () => new Response("OK", { headers: { Connection: "close" } }),
    });
    using dir = tempDir("fetch-tls-cafile-cwd", {
      "trusts-server/ca.pem": validTls.cert,
      "trusts-server/cwd/.keep": "",
      "other-ca/ca.pem": expiredTls.cert,
      "other-ca/cwd/.keep": "",
    });
    const script = `
      const out = [];
      for (const cwd of ["trusts-server/cwd", "other-ca/cwd", "trusts-server/cwd"]) {
        process.chdir(process.env.DIR + "/" + cwd);
        out.push(
          await fetch(process.env.SERVER, { keepalive: false, tls: { caFile: "../ca.pem" } }).then(
            res => res.text(),
            err => err.code,
          ),
        );
      }
      console.log(JSON.stringify(out));
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: { ...bunEnv, SERVER: `https://127.0.0.1:${server.port}`, DIR: String(dir) },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout ? JSON.parse(stdout) : stderr).toEqual(["OK", "DEPTH_ZERO_SELF_SIGNED_CERT", "OK"]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });
});

it("a server that ends the TLS handshake with close_notify and stays connected fails the request as a disconnect", async () => {
  await using server = net.createServer(socket => {
    socket.on("error", () => {});
    socket.once("data", () => socket.write(Buffer.from([0x15, 0x03, 0x03, 0x00, 0x02, 0x01, 0x00])));
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port } = server.address() as net.AddressInfo;
  const outcome = await fetch(`https://127.0.0.1:${port}/`, { keepalive: false, proxy: false }).then(
    response => `status ${response.status}`,
    e => e.code,
  );
  expect(outcome).toBe("ECONNRESET");
});
