import { expect, test } from "bun:test";

test("deferred HTTP/1 responses send complete headers and bodies at either side of the cork buffer size", async () => {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname;
      const body = "0123456789".repeat(path.endsWith("/small") ? 200 : 2_000);
      const respond = () =>
        new Response(body, {
          headers: { "X-Response-Path": path },
        });
      return path.startsWith("/deferred/") ? Bun.sleep(1).then(respond) : respond();
    },
  });

  try {
    for (const [path, repetitions] of [
      ["/sync/large", 2_000],
      ["/deferred/large", 2_000],
      ["/deferred/small", 200],
    ] as const) {
      const response = await fetch(new URL(path, server.url));
      expect(response.status).toBe(200);
      expect(response.headers.get("X-Response-Path")).toBe(path);
      expect(response.headers.get("Content-Length")).toBe(String(repetitions * 10));
      expect(await response.text()).toBe("0123456789".repeat(repetitions));
    }
  } finally {
    await server.stop(true);
  }
});
