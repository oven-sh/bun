import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, nodeExe, normalizeBunSnapshot } from "harness";
import { once } from "node:events";
import net from "node:net";
import { join } from "node:path";

describe("HTTP server with proxy-style absolute URLs", () => {
  test("tests should run on node.js", async () => {
    await using process = Bun.spawn({
      cmd: [nodeExe()!, "--test", join(import.meta.dir, "node-http-proxy-url.node.mts")],
      stdout: "inherit",
      stderr: "inherit",
      stdin: "ignore",
      env: bunEnv,
    });
    expect(await process.exited).toBe(0);
  });
  test("tests should run on bun", async () => {
    await using process = Bun.spawn({
      cmd: [bunExe(), "test", join(import.meta.dir, "node-http-proxy-url.node.mts")],
      stdout: "inherit",
      stderr: "inherit",
      stdin: "ignore",
      env: bunEnv,
    });
    expect(await process.exited).toBe(0);
  });
});

describe.concurrent.each([
  ["--use-env-proxy", ["--use-env-proxy"], {}],
  ["NODE_USE_ENV_PROXY=1", [], { NODE_USE_ENV_PROXY: "1" }],
])("a proxy URL that does not parse, with %s", (_, flags, env) => {
  test.each([
    ["HTTP_PROXY", "http://alice:hunter2@127.0.0.1:99999", "http://127.0.0.1:99999"],
    ["HTTPS_PROXY", "http://alice:hunter2#x@127.0.0.1:8080", "http://127.0.0.1:8080"],
    ["HTTP_PROXY", "not-a-valid-url", "not-a-valid-url"],
  ])("%s=%s is reported as %s", async (name, url, input) => {
    const script = `
      try {
        require("node:http");
      } catch (error) {
        console.log(JSON.stringify({ name: error.name, code: error.code, message: error.message, input: error.input }));
        throw error;
      }
    `;
    const noProxies = { http_proxy: undefined, HTTP_PROXY: undefined, https_proxy: undefined, HTTPS_PROXY: undefined };
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...flags, "-e", script],
      env: { ...bunEnv, ...noProxies, ...env, [name]: url },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(JSON.parse(stdout)).toEqual({ name: "TypeError", code: "ERR_INVALID_URL", message: "Invalid URL", input });
    expect(stderr).toContain(input);
    expect(stderr).not.toMatch(/alice|hunter2/);
    expect(exitCode).toBe(1);
  });
});

describe("https request through a proxy agent", () => {
  test("rejects a request host containing CR or LF with ERR_INVALID_CHAR", async () => {
    const script = `
      const net = require("node:net");
      const https = require("node:https");
      const server = net.createServer(socket => socket.destroy());
      server.listen(0, "127.0.0.1", () => {
        const proxyUrl = "http://127.0.0.1:" + server.address().port;
        const agent = new https.Agent({ proxyEnv: { https_proxy: proxyUrl } });
        let req;
        try {
          req = https.request({
            host: "127.0.0.1\\r\\nx-extra: 1",
            port: 443,
            agent,
            headers: { host: "127.0.0.1" },
          });
          console.log("no-error");
        } catch (err) {
          console.log(err.code);
        }
        if (req) {
          req.on("error", () => {});
          req.destroy();
        }
        agent.destroy();
        server.close();
      });
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: normalizeBunSnapshot(stdout), exitCode }).toEqual({
      stdout: "ERR_INVALID_CHAR",
      exitCode: 0,
    });
  });

  test("NODE_USE_ENV_PROXY=1: the request reports a tunnel that the proxy ends before the TLS handshake is done", async () => {
    // end(), not destroy(): a close with unread bytes is a reset, which the client reports on another path.
    const proxy = net.createServer(socket => {
      socket.on("error", () => {});
      socket.once("data", () => {
        socket.write("HTTP/1.1 200 Connection established\r\n\r\n");
        socket.once("data", () => socket.end());
      });
    });
    proxy.listen(0, "127.0.0.1");
    await once(proxy, "listening");
    try {
      const script = `
        const events = [];
        const req = require("node:https").get("https://example.invalid/");
        req.on("error", err => events.push({ code: err.code, message: err.message }));
        req.on("close", () => {
          events.push("close");
          console.log(JSON.stringify(events));
        });
      `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", script],
        env: {
          ...bunEnv,
          NODE_USE_ENV_PROXY: "1",
          HTTPS_PROXY: `http://127.0.0.1:${(proxy.address() as net.AddressInfo).port}`,
          https_proxy: undefined,
          NO_PROXY: undefined,
          no_proxy: undefined,
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
        stdout: JSON.stringify([
          {
            code: "ECONNRESET",
            message: "Client network socket disconnected before secure TLS connection was established",
          },
          "close",
        ]),
        stderr: "",
        exitCode: 0,
      });
    } finally {
      proxy.close();
    }
  });
});
