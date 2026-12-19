// https://github.com/oven-sh/bun/issues/51035
// BUN_CONFIG_VERBOSE_FETCH prints the requests of the node:http client, as it did while that client was built on fetch().
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir, tls } from "harness";
import { reservedPort } from "../../_util/reserved-port";

// A server that keeps each request head as it arrived and answers by the request line, then one client scenario.
// stdout ends with the heads the server saw, as JSON. stderr is the trace.
const fixture = /* js */ `
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tlsModule from "node:tls";

const ok = "HTTP/1.1 200 OK\\r\\nContent-Length: 2\\r\\nX-Reply: yes\\r\\n\\r\\nok";
const wire = [];
const stalled = Promise.withResolvers();
const sockets = new Set();
const servers = [];

function listen(server) {
  servers.push(server);
  server.on("connection", socket => {
    sockets.add(socket);
    socket.on("error", () => {});
  });
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
}

const port = await listen(
  net.createServer(socket => {
    let buffered = "";
    let bodyLeft = 0;
    let chunked = false;
    let answered = false;
    socket.on("data", chunk => {
      buffered += chunk.toString("latin1");
      for (;;) {
        if (chunked) {
          const end = buffered.indexOf("0\\r\\n\\r\\n");
          if (end === -1) return;
          buffered = buffered.slice(end + 5);
          chunked = false;
          socket.write(ok);
          continue;
        }
        if (bodyLeft > 0) {
          const taken = Math.min(bodyLeft, buffered.length);
          buffered = buffered.slice(taken);
          bodyLeft -= taken;
          if (bodyLeft > 0) return;
          if (!answered) socket.write(ok);
          continue;
        }
        const end = buffered.indexOf("\\r\\n\\r\\n");
        if (end === -1) return;
        const head = buffered.slice(0, end);
        buffered = buffered.slice(end + 4);
        wire.push(head.replaceAll(String(port), "<port>"));
        const [method, target] = head.split(" ");
        const length = /^content-length: (\\d+)/im.exec(head);
        answered = false;
        if (target === "/stall") {
          // Neither the body is read nor the request answered.
          socket.pause();
          stalled.resolve();
          return;
        }
        if (/^expect: 100-continue/im.test(head)) socket.write("HTTP/1.1 100 Continue\\r\\n\\r\\n");
        if (method === "CONNECT") {
          socket.write("HTTP/1.1 200 Connection established\\r\\nX-Tunnel: yes\\r\\n\\r\\n");
        } else if (target === "/upgrade") {
          socket.write("HTTP/1.1 101 Switching Protocols\\r\\nConnection: Upgrade\\r\\nUpgrade: test\\r\\n\\r\\n");
        } else if (/^transfer-encoding: chunked/im.test(head)) {
          chunked = true;
        } else if (length && +length[1] > 0) {
          bodyLeft = +length[1];
          if (target === "/early") {
            // Before any of the body is read.
            answered = true;
            socket.write("HTTP/1.1 413 Payload Too Large\\r\\nContent-Length: 0\\r\\n\\r\\n");
          }
        } else {
          socket.write(ok);
        }
      }
    });
  }),
);
const url = "http://127.0.0.1:" + port;

function finished(req) {
  return new Promise((resolve, reject) => {
    req.on("response", res => {
      res.resume();
      res.on("end", resolve);
    });
    req.on("upgrade", (res, socket) => {
      socket.destroy();
      resolve();
    });
    req.on("connect", (res, socket) => {
      socket.destroy();
      resolve();
    });
    req.on("error", reject);
  });
}

function tlsOrigin(reply) {
  const { cert, key } = JSON.parse(process.env.TLS);
  const head = "HTTP/1.1 200 OK\\r\\nContent-Length: 2\\r\\nX-Reply: " + reply + "\\r\\nConnection: close\\r\\n\\r\\nok";
  return listen(tlsModule.createServer({ cert, key }, socket => socket.once("data", () => socket.end(head))));
}

const scenarios = {
  async get() {
    await finished(http.get(url + "/get?q=1"));
  },
  async post() {
    const req = http.request(url + "/node-path?q=2", {
      method: "POST",
      headers: { "Content-Type": "text/plain", "X-Custom": "abc" },
    });
    req.end("payload-123");
    await finished(req);
  },
  async bufferBody() {
    const req = http.request(url + "/buffer", { method: "POST", headers: { "Content-Type": "text/plain" } });
    req.end(Buffer.from("payload-456"));
    await finished(req);
  },
  async chunked() {
    const req = http.request(url + "/chunked", { method: "POST", headers: { "Content-Type": "text/plain" } });
    req.write("first");
    req.write("second");
    req.end();
    await finished(req);
  },
  async bodyInTwoWrites() {
    const req = http.request(url + "/two-writes", {
      method: "POST",
      headers: { "Content-Type": "text/plain", "Content-Length": 11 },
    });
    req.write("first-");
    req.end("final");
    await finished(req);
  },
  async flushHeaders() {
    const req = http.request(url + "/flush", { method: "POST", headers: { "Content-Type": "text/plain" } });
    req.flushHeaders();
    req.end("late body");
    await finished(req);
  },
  async expectContinue() {
    const req = http.request(url + "/expect", {
      method: "POST",
      headers: { "Content-Type": "text/plain", "Content-Length": 4, Expect: "100-continue" },
    });
    req.on("continue", () => req.end("body"));
    await finished(req);
  },
  async arrayHeaders() {
    const req = http.request(url + "/array", { headers: ["X-First", "1", "Host", "example.test", "X-Second", "2"] });
    req.end();
    await finished(req);
  },
  async headerShapes() {
    const headers = { "X-Twice": ["a", "b"], "X-Colon": "a:b: c", "X-Spaces": "  two  ", "X-Empty": "" };
    await finished(http.get(url + "/shapes", { headers, setHost: false }));
  },
  async lateChanges() {
    const req = http.request(url + "/early-path");
    req.setHeader("X-Late", "1");
    req.path = "/late-path";
    req.end();
    await finished(req);
  },
  async keepAlive() {
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    await finished(http.get(url + "/first", { agent }));
    await finished(http.get(url + "/second", { agent }));
    agent.destroy();
  },
  async noAgent() {
    await finished(http.get(url + "/no-agent", { agent: false }));
  },
  async createConnection() {
    await finished(http.get(url + "/own-socket", { createConnection: () => net.connect(port, "127.0.0.1") }));
  },
  async upgrade() {
    await finished(http.get(url + "/upgrade", { headers: { Connection: "Upgrade", Upgrade: "test" } }));
  },
  async connect() {
    const req = http.request({ host: "127.0.0.1", port, method: "CONNECT", path: "example.test:443" });
    req.end();
    await finished(req);
  },
  async responseBeforeBodyIsWritten() {
    const req = http.request(url + "/early", { method: "POST", headers: { "Content-Type": "text/plain" } });
    req.end(Buffer.alloc(4 * 1024 * 1024, "a"));
    await finished(req);
  },
  async credentials() {
    const req = http.get(url + "/private", {
      auth: "user:sekret-password",
      headers: { "Proxy-Authorization": "Bearer sekret-token" },
    });
    await finished(req);
  },
  async refused() {
    const error = await finished(http.get("http://127.0.0.1:" + process.env.REFUSED_PORT + "/refused")).catch(
      error => error,
    );
    console.log(error?.code ?? "connected");
  },
  async stalledUpload() {
    const req = http.request(url + "/stall", { method: "POST", headers: { "Content-Type": "application/octet-stream" } });
    req.on("error", () => {});
    req.end(Buffer.alloc(8 * 1024 * 1024, "a"));
    await stalled.promise;
    req.destroy();
  },
  async defaultPort() {
    await finished(http.get({ host: "127.0.0.1", port, defaultPort: port, path: "/default-port", agent: false }));
  },
  async ipv6Host() {
    const createConnection = () => net.connect(port, "127.0.0.1");
    await finished(http.get({ host: "::1", port: 8123, path: "/v6", createConnection }));
  },
  async optionsStar() {
    const req = http.request({ host: "127.0.0.1", port, method: "OPTIONS", path: "*" });
    req.end();
    await finished(req);
  },
  async httpProxy() {
    const agent = new http.Agent({ proxyEnv: { HTTP_PROXY: "http://user:sekret-password@127.0.0.1:" + port } });
    await finished(http.get("http://example.test:8123/proxied", { agent }));
    agent.destroy();
  },
  // What http-proxy-agent does to a request whose head is already rendered.
  async headTakenAway() {
    const req = http.request(url + "/taken-away");
    req.end();
    req._header = null;
    await finished(req);
  },
  async headRenderedAgain() {
    const req = http.request(url + "/first-path");
    req.end();
    req._header = null;
    req.path = "/second-path";
    req._implicitHeader();
    req.outputData[0].data = req._header;
    await finished(req);
  },
  // The trace leaves a _send of the program in place, and what the program sees of a write.
  async overrides() {
    const log = [];
    const inherited = http.ClientRequest.prototype._send;
    let onPrototype = 0;
    http.ClientRequest.prototype._send = function (...args) {
      onPrototype++;
      return inherited.apply(this, args);
    };
    let inSubclass = 0;
    class Request extends http.ClientRequest {
      _send(...args) {
        inSubclass++;
        return super._send(...args);
      }
    }
    const req = new Request(url + "/overrides", { method: "POST", headers: { "Content-Type": "text/plain" } });
    log.push("_send among the keys: " + Object.keys(req).includes("_send"));
    req.on("finish", () => log.push("finish"));
    log.push("write returns " + req.write("first", error => log.push("write callback: " + error)));
    req.end("second", "utf8", error => log.push("end callback: " + error));
    await finished(req);
    delete http.ClientRequest.prototype._send;
    log.push("calls in the subclass: " + inSubclass, "calls on the prototype: " + onPrototype);
    console.log(log.join("\\n"));
  },
  async destroyedAtOnce() {
    const req = http.request(url + "/destroyed");
    req.end();
    req.destroy();
    const error = await finished(req).catch(error => error);
    console.log(error.code);
  },
  async runtime() {
    process.env.BUN_CONFIG_VERBOSE_FETCH = "curl";
    await finished(http.get(url + "/on"));
    process.env.BUN_CONFIG_VERBOSE_FETCH = "0";
    await finished(http.get(url + "/off"));
  },
  async https() {
    const origin = "https://127.0.0.1:" + (await tlsOrigin("tls"));
    const { cert } = JSON.parse(process.env.TLS);
    await finished(https.get(origin + "/verified", { ca: cert, agent: false }));
    await finished(https.get(origin + "/unverified", { rejectUnauthorized: false, agent: false }));
  },
  async tunnel() {
    const originPort = await tlsOrigin("tunneled");
    const proxyPort = await listen(
      net.createServer(client => {
        client.once("data", head => {
          wire.push(head.toString("latin1").trimEnd().replaceAll(String(originPort), "<port>"));
          const upstream = net.connect(originPort, "127.0.0.1", () => {
            client.write("HTTP/1.1 200 Connection established\\r\\nX-Proxy: yes\\r\\n\\r\\n");
            client.pipe(upstream).pipe(client);
          });
          sockets.add(upstream);
          upstream.on("error", () => {});
        });
      }),
    );
    const agent = new https.Agent({
      proxyEnv: { HTTPS_PROXY: "http://user:sekret-password@127.0.0.1:" + proxyPort },
    });
    const { cert } = JSON.parse(process.env.TLS);
    await finished(https.get("https://localhost:" + originPort + "/tunneled", { ca: cert, agent }));
    agent.destroy();
  },
  // The other side of node:http prints nothing.
  async server() {
    const served = await listen(http.createServer((req, res) => res.end("ok")));
    const client = net.connect(served, "127.0.0.1");
    client.end("GET /served HTTP/1.1\\r\\nHost: example.test\\r\\nConnection: close\\r\\n\\r\\n");
    let reply = "";
    for await (const chunk of client) reply += chunk;
    console.log(reply.split("\\r\\n")[0]);
  },
};

await scenarios[process.argv[2]]();
console.log(JSON.stringify(wire));
http.globalAgent.destroy();
https.globalAgent.destroy();
for (const server of servers) server.close();
for (const socket of sockets) socket.destroy();
`;

async function run(scenario: string, verbose: string | undefined, env: Record<string, string | undefined> = {}) {
  using dir = tempDir("issue-51035", { "fixture.mjs": fixture });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "fixture.mjs", scenario],
    env: { ...bunEnv, BUN_CONFIG_VERBOSE_FETCH: verbose, TLS: JSON.stringify(tls), ...env },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const lines = stdout.trimEnd().split("\n");
  return {
    /** What the scenario printed before the heads. */
    stdout: lines.slice(0, -1),
    /** The request heads as the server received them. */
    wire: JSON.parse(lines.at(-1) || "[]") as string[],
    trace: stderr.replace(/(127\.0\.0\.1|localhost):\d+/g, "$1:<port>"),
    exitCode,
  };
}

/** The request heads of a trace, in the form they have on the wire. */
function tracedRequests(trace: string) {
  const heads: string[] = [];
  for (const line of trace.split("\n")) {
    const requestLine = /^> HTTP\/1\.1 (\S+) (?:https?:\/\/[^/]+)?(.*)$/.exec(line);
    if (requestLine) heads.push(`${requestLine[1]} ${requestLine[2]} HTTP/1.1`);
    else if (line.startsWith("> ")) heads[heads.length - 1] += "\r\n" + line.slice(2);
  }
  return heads;
}

const tracedStatuses = (trace: string) => [...trace.matchAll(/^< (\d{3}) /gm)].map(match => +match[1]);

test.concurrent("BUN_CONFIG_VERBOSE_FETCH=curl prints a node:http request and its response", async () => {
  const { trace, wire, exitCode } = await run("post", "curl");
  expect(trace).toMatchInlineSnapshot(`
    "curl --http1.1 "http://127.0.0.1:<port>/node-path?q=2" -X POST -H "Content-Type: text/plain" -H "X-Custom: abc" -H "Host: 127.0.0.1:<port>" -H "Connection: keep-alive" -H "Content-Length: 11" --data-raw "payload-123"
    > HTTP/1.1 POST http://127.0.0.1:<port>/node-path?q=2
    > Content-Type: text/plain
    > X-Custom: abc
    > Host: 127.0.0.1:<port>
    > Connection: keep-alive
    > Content-Length: 11
    < 200 OK
    < Content-Length: 2
    < X-Reply: yes

    "
  `);
  expect(tracedRequests(trace)).toEqual(wire);
  expect(exitCode).toBe(0);
});

test.concurrent.each(["1", "true"])(
  "BUN_CONFIG_VERBOSE_FETCH=%s prints the heads without a curl command",
  async value => {
    const { trace, wire, exitCode } = await run("get", value);
    expect(trace).toMatchInlineSnapshot(`
    "> HTTP/1.1 GET http://127.0.0.1:<port>/get?q=1
    > Host: 127.0.0.1:<port>
    > Connection: keep-alive
    < 200 OK
    < Content-Length: 2
    < X-Reply: yes

    "
  `);
    expect(tracedRequests(trace)).toEqual(wire);
    expect(exitCode).toBe(0);
  },
);

test.concurrent.each([
  ["not set", undefined],
  ["0", "0"],
] as const)("BUN_CONFIG_VERBOSE_FETCH that is %s prints nothing", async (_, value) => {
  const { trace, wire, exitCode } = await run("post", value);
  expect({ trace, requests: wire.length }).toEqual({ trace: "", requests: 1 });
  expect(exitCode).toBe(0);
});

test.concurrent("process.env.BUN_CONFIG_VERBOSE_FETCH turns the trace on and off while the program runs", async () => {
  const { trace, wire, exitCode } = await run("runtime", undefined);
  expect(tracedRequests(trace)).toEqual([wire[0]]);
  expect(wire.map(head => head.split(" ")[1])).toEqual(["/on", "/off"]);
  expect(trace).toStartWith('curl --http1.1 "http://127.0.0.1:<port>/on"');
  expect(exitCode).toBe(0);
});

test.concurrent("the lines of the trace have the [fetch] tag when stderr has colors", async () => {
  const { trace, exitCode } = await run("get", "1", { NO_COLOR: undefined, FORCE_COLOR: "1" });
  expect(Bun.stripANSI(trace).trimEnd().split("\n")).toEqual([
    "[fetch] > HTTP/1.1 GET http://127.0.0.1:<port>/get?q=1",
    "[fetch] > Host: 127.0.0.1:<port>",
    "[fetch] > Connection: keep-alive",
    "[fetch] < 200 OK",
    "[fetch] < Content-Length: 2",
    "[fetch] < X-Reply: yes",
  ]);
  expect(exitCode).toBe(0);
});

test.concurrent("node:https requests are printed, with -k only when the certificate is not verified", async () => {
  const { trace, exitCode } = await run("https", "curl");
  expect(trace).toMatchInlineSnapshot(`
    "curl --http1.1 "https://127.0.0.1:<port>/verified" -H "Host: 127.0.0.1:<port>" -H "Connection: close"
    > HTTP/1.1 GET https://127.0.0.1:<port>/verified
    > Host: 127.0.0.1:<port>
    > Connection: close
    < 200 OK
    < Content-Length: 2
    < X-Reply: tls
    < Connection: close

    curl --http1.1 "https://127.0.0.1:<port>/unverified" -k -H "Host: 127.0.0.1:<port>" -H "Connection: close"
    > HTTP/1.1 GET https://127.0.0.1:<port>/unverified
    > Host: 127.0.0.1:<port>
    > Connection: close
    < 200 OK
    < Content-Length: 2
    < X-Reply: tls
    < Connection: close

    "
  `);
  expect(exitCode).toBe(0);
});

test.concurrent("the CONNECT exchange with a proxy is printed before the request that goes through it", async () => {
  const { trace, wire, exitCode } = await run("tunnel", "curl");
  expect(trace).toMatchInlineSnapshot(`
    "> HTTP/1.1 CONNECT localhost:<port>
    > proxy-authorization: Basic [redacted]
    > host: localhost:<port>
    < 200 Connection established
    < X-Proxy: yes

    curl --http1.1 "https://localhost:<port>/tunneled" -H "Host: localhost:<port>" -H "Connection: close"
    > HTTP/1.1 GET https://localhost:<port>/tunneled
    > Host: localhost:<port>
    > Connection: close
    < 200 OK
    < Content-Length: 2
    < X-Reply: tunneled
    < Connection: close

    "
  `);
  expect(wire).toEqual([
    "CONNECT localhost:<port> HTTP/1.1\r\nproxy-authorization: Basic dXNlcjpzZWtyZXQtcGFzc3dvcmQ=\r\nhost: localhost:<port>",
  ]);
  expect(exitCode).toBe(0);
});

// As for fetch(): the header lines hide a credential, and the curl command has it, so that it can be run.
test.concurrent.each(["1", "curl"])(
  "BUN_CONFIG_VERBOSE_FETCH=%s redacts credentials in the header lines",
  async value => {
    const { trace, wire, exitCode } = await run("credentials", value);
    const basic = "Basic " + Buffer.from("user:sekret-password").toString("base64");
    const command = `curl --http1.1 "http://127.0.0.1:<port>/private" -H "Proxy-Authorization: Bearer sekret-token" -H "Host: 127.0.0.1:<port>" -H "Authorization: ${basic}" -H "Connection: keep-alive"`;
    expect(trace.trimEnd().split("\n")).toEqual([
      ...(value === "curl" ? [command] : []),
      "> HTTP/1.1 GET http://127.0.0.1:<port>/private",
      "> Proxy-Authorization: Bearer [redacted]",
      "> Host: 127.0.0.1:<port>",
      "> Authorization: Basic [redacted]",
      "> Connection: keep-alive",
      "< 200 OK",
      "< Content-Length: 2",
      "< X-Reply: yes",
    ]);
    expect(wire[0]).toContain("Authorization: " + basic);
    expect(exitCode).toBe(0);
  },
);

test.concurrent("a request through an HTTP proxy has a curl command without what is for the proxy", async () => {
  const { trace, wire, exitCode } = await run("httpProxy", "curl");
  expect(trace).toMatchInlineSnapshot(`
    "curl --http1.1 "http://example.test:8123/proxied" -H "Host: example.test:8123" -H "Connection: close"
    > HTTP/1.1 GET http://example.test:8123/proxied
    > Host: example.test:8123
    > proxy-authorization: Basic [redacted]
    > proxy-connection: close
    > Connection: close
    < 200 OK
    < Content-Length: 2
    < X-Reply: yes

    "
  `);
  expect(wire).toEqual([
    "GET http://example.test:8123/proxied HTTP/1.1\r\nHost: example.test:8123\r\n" +
      `proxy-authorization: Basic ${Buffer.from("user:sekret-password").toString("base64")}\r\nproxy-connection: close\r\nConnection: close`,
  ]);
  expect(exitCode).toBe(0);
});

test.concurrent.each([
  ["defaultPort", "http://127.0.0.1:<port>/default-port", "Host: 127.0.0.1", ""],
  ["ipv6Host", "http://[::1]:8123/v6", "Host: [::1]:8123", " --globoff"],
] as const)("%s: the URL has the host and the port of the connection", async (scenario, url, host, flag) => {
  const { trace, exitCode } = await run(scenario, "curl");
  expect(trace.split("\n").slice(0, 3)).toEqual([
    `curl --http1.1 "${url}"${flag} -H "${host}" -H "Connection: close"`,
    `> HTTP/1.1 GET ${url}`,
    `> ${host}`,
  ]);
  expect(exitCode).toBe(0);
});

// What is printed is what went to the socket, whichever call sent the head.
test.concurrent.each([
  ["bufferBody", [200], 1, "payload-456"],
  ["chunked", [200], 1, null],
  ["bodyInTwoWrites", [200], 1, null],
  ["flushHeaders", [200], 1, null],
  ["expectContinue", [100, 200], 1, null],
  ["arrayHeaders", [200], 1, null],
  ["headerShapes", [200], 1, null],
  ["lateChanges", [200], 1, null],
  ["keepAlive", [200, 200], 2, null],
  ["noAgent", [200], 1, null],
  ["createConnection", [200], 1, null],
  ["upgrade", [101], 1, null],
  ["headTakenAway", [200], 1, null],
  ["headRenderedAgain", [200], 1, null],
  // curl takes a URL, and these request targets are none.
  ["connect", [200], 0, null],
  ["optionsStar", [200], 0, null],
  // The request is printed although the server reads none of its body.
  ["stalledUpload", [], 1, null],
] as const)("%s: the trace has the heads that the server received", async (scenario, statuses, commands, body) => {
  const { trace, wire, exitCode } = await run(scenario, "curl");
  expect({
    requests: tracedRequests(trace),
    statuses: tracedStatuses(trace),
    commands: trace.match(/^curl /gm)?.length ?? 0,
  }).toEqual({ requests: wire, statuses, commands });
  // The curl command has a body only when all of it was written with the head.
  expect(/--data-raw "(.*)"/.exec(trace)?.[1] ?? null).toBe(body);
  expect(exitCode).toBe(0);
});

test.concurrent("the trace changes nothing that a program sees of its request", async () => {
  const [plain, traced] = await Promise.all([run("overrides", undefined), run("overrides", "curl")]);
  expect(plain.stdout).toEqual([
    "_send among the keys: false",
    "write returns true",
    "write callback: null",
    "finish",
    "end callback: undefined",
    "calls in the subclass: 9",
    "calls on the prototype: 9",
  ]);
  expect(traced.stdout).toEqual(plain.stdout);
  expect({ trace: plain.trace, requests: tracedRequests(traced.trace) }).toEqual({ trace: "", requests: traced.wire });
  expect([plain.exitCode, traced.exitCode]).toEqual([0, 0]);
});

test.concurrent("a response that arrives while the body is written comes after its request", async () => {
  const { trace, wire, exitCode } = await run("responseBeforeBodyIsWritten", "1");
  const firstCharacters = trace
    .trimEnd()
    .split("\n")
    .map(line => line[0]);
  expect(firstCharacters.join("")).toBe(">>>>><<");
  expect({ requests: tracedRequests(trace), statuses: tracedStatuses(trace) }).toEqual({
    requests: wire,
    statuses: [413],
  });
  expect(exitCode).toBe(0);
});

test.concurrent.each([
  ["refused", "ECONNREFUSED"],
  ["destroyedAtOnce", "ECONNRESET"],
] as const)("%s: a request that never reached a server is not printed", async (scenario, code) => {
  const { trace, wire, stdout, exitCode } = await run(scenario, "curl", { REFUSED_PORT: String(await reservedPort()) });
  expect({ trace, wire, stdout }).toEqual({ trace: "", wire: [], stdout: [code] });
  expect(exitCode).toBe(0);
});

test.concurrent("a node:http server prints nothing", async () => {
  const { trace, stdout, exitCode } = await run("server", "curl");
  expect({ trace, stdout }).toEqual({ trace: "", stdout: ["HTTP/1.1 200 OK"] });
  expect(exitCode).toBe(0);
});
