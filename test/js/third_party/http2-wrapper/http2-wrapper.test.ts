import { expect, test } from "bun:test";
import { once } from "events";
import { tls } from "harness";
import http from "http";
import http2 from "http2";
import type { AutoRequestOptions } from "http2-wrapper";
import http2Wrapper from "http2-wrapper";
import net from "net";
import { pipeline, type Readable, type Writable } from "stream";
import { text } from "stream/consumers";

async function doRequest(options: AutoRequestOptions) {
  const { promise, resolve, reject } = Promise.withResolvers();
  const request = await http2Wrapper.auto(options, (response: http.IncomingMessage) => {
    if (response.statusCode !== 200) {
      return reject(new Error(`expected status code 200 rejected: ${response.statusCode}`));
    }

    const body: Array<Buffer> = [];
    response.on("error", reject);
    response.on("data", (chunk: Buffer) => body.push(chunk));
    response.on("end", () => {
      resolve(Buffer.concat(body).toString());
    });
  });

  request.on("error", reject);

  request.end("123456");
  const body = (await promise) as string;
  expect(body).toBeString();
  const parsed = JSON.parse(body);
  expect(parsed.data).toBe("123456");
}

test("should allow http/1.1 when using http2-wrapper", async () => {
  {
    using server = Bun.serve({
      port: 0,
      async fetch(req) {
        return new Response(
          JSON.stringify({
            data: await req.text(),
          }),
          {
            headers: {
              "content-type": "application/json",
            },
          },
        );
      },
    });

    await doRequest({
      host: "localhost",
      port: server.port,
      protocol: "http:",
      path: "/post",
      method: "POST",
      headers: {
        "content-length": 6,
      },
    });
  }

  {
    using server = Bun.serve({
      tls,
      port: 0,
      async fetch(req) {
        return new Response(
          JSON.stringify({
            data: await req.text(),
          }),
          {
            headers: {
              "content-type": "application/json",
            },
          },
        );
      },
    });
    await doRequest({
      host: "localhost",
      port: server.port,
      protocol: "https:",
      path: "/post",
      method: "POST",
      ca: tls.cert,
      headers: {
        "content-length": 6,
      },
    });
  }
});

test.each(["HttpOverHttp2", "Http2OverHttp2"] as const)("%s sends plain text through its tunnel", async name => {
  const isHttp1 = name === "HttpOverHttp2";
  const echo = (req: Readable, res: Writable) => void req.pipe(res);
  const origin: net.Server = isHttp1 ? http.createServer(echo) : http2.createServer(echo);
  const proxy = http2.createSecureServer(tls).on("stream", (stream: http2.ServerHttp2Stream) => {
    stream.respond();
    pipeline(stream, net.connect((origin.address() as net.AddressInfo).port, "127.0.0.1"), stream, () => {});
  });
  await Promise.all([origin, proxy].map(server => once(server.listen(0, "127.0.0.1"), "listening")));
  const url = `https://localhost:${(proxy.address() as net.AddressInfo).port}`;
  const proxyOptions = { url, raw: false, ca: tls.cert };
  const agent: any = new http2Wrapper.proxies[name]({ proxyOptions });
  try {
    const body = Buffer.alloc(256 * 1024, "0123456").toString();
    const request = (isHttp1 ? http : http2Wrapper).request({ host: "localhost", method: "POST", agent });
    request.end(body);
    const [response] = await once(request, "response");
    expect(await text(response)).toBe(body);
  } finally {
    agent.destroy();
    http2Wrapper.globalAgent.destroy();
    proxy.close();
    origin.close();
  }
});

test("Http2OverHttp reaches an HTTPS origin on the default port", async () => {
  const origin = http2.createSecureServer(tls, (_req, res) => void res.end("hello"));
  const proxy = http.createServer().on("connect", (_req, socket) => {
    socket.write("HTTP/1.1 200 OK\r\n\r\n");
    pipeline(socket, net.connect((origin.address() as net.AddressInfo).port, "127.0.0.1"), socket, () => {});
  });
  await Promise.all([origin, proxy].map(server => once(server.listen(0, "127.0.0.1"), "listening")));
  const url = `http://127.0.0.1:${(proxy.address() as net.AddressInfo).port}`;
  const agent: any = new http2Wrapper.proxies.Http2OverHttp({ proxyOptions: { url } });
  try {
    const [response] = await once(http2Wrapper.get("https://localhost", { agent, ca: tls.cert }), "response");
    expect(await text(response)).toBe("hello");
  } finally {
    agent.destroy();
    proxy.close();
    origin.close();
  }
});
