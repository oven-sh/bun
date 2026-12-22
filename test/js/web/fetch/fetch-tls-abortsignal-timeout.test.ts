import { beforeAll, expect, it } from "bun:test";
import { expiredTls, isASAN, isDebug, tls as validTls } from "harness";
const CERT_LOCALHOST_IP = { ...validTls };
const CERT_EXPIRED = { ...expiredTls };

// The first fetch() starts the thread of the client.
beforeAll(async () => {
  using server = Bun.serve({ port: 0, tls: CERT_LOCALHOST_IP, fetch: () => new Response() });
  await fetch(server.url, { tls: { ca: CERT_LOCALHOST_IP.cert } });
});

// One at a time, or each is timed while the others start their servers.
for (const timeout of [0, 1, 10, 20, 100, 300]) {
  it(`fetch should abort as soon as possible under tls using AbortSignal.timeout(${timeout})`, async () => {
    using server = Bun.serve({
      port: 0,
      tls: CERT_LOCALHOST_IP,
      async fetch() {
        await Bun.sleep(1000);
        return new Response("Hello World");
      },
    });
    // The whole budget for timeout(0) is TLS-fetch setup + abort plumbing,
    // which a debug or ASan build can exceed on a busy machine; still asserts the abort lands well before
    // the server's 1000ms reply.
    const THRESHOLD = isDebug || isASAN ? 500 : 50;

    const time = performance.now();
    try {
      await fetch(server.url, {
        //@ts-ignore
        tls: { ca: CERT_LOCALHOST_IP.cert },
        signal: AbortSignal.timeout(timeout),
      }).then(res => res.text());
      expect.unreachable();
    } catch (err) {
      expect((err as Error).name).toBe("TimeoutError");
    } finally {
      const diff = performance.now() - time;
      expect(diff).toBeLessThanOrEqual(timeout + THRESHOLD);
      expect(diff).toBeGreaterThanOrEqual(timeout - 50);
    }
  });
}
