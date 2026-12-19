import { file, spawn, write } from "bun";
import { install_test_helpers, npm_manifest_test_helpers } from "bun:internal-for-testing";
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { once } from "events";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  linkSync,
  lstatSync,
  lutimesSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "fs";
import { cp, exists, lstat, mkdir, readlink, rename, rm, symlink, writeFile } from "fs/promises";
import {
  assertManifestsPopulated,
  bunEnv,
  bunExe,
  githubTarball,
  hostedGitRepository,
  isDebug,
  isFlaky,
  isLinux,
  isMacOS,
  isRoot,
  isWindows,
  mergeWindowEnvs,
  normalizeBunSnapshot,
  readdirSorted,
  runBunInstall,
  runBunUpdate,
  tempDir,
  tls,
  tmpdirSync,
  toBeValidBin,
  toHaveBins,
  toMatchNodeModulesAt,
  writeShebangScript,
} from "harness";
import { createRequire } from "module";
import { createServer as createTcpServer, connect as tcpConnect, type Socket } from "net";
import { delimiter, dirname, join, resolve } from "path";
import { TestRegistry } from "registry";
import { createServer as createTlsServer } from "tls";
const { parseLockfile } = install_test_helpers;

expect.extend({
  toBeValidBin,
  toHaveBins,
  toMatchNodeModulesAt,
});

var registry: TestRegistry;
var port: number;

setDefaultTimeout(1000 * 60 * 5);
registry = new TestRegistry().start();
port = registry.port;

afterAll(() => {
  registry.stop();
});

/**
 * Every test starts by creating its own project directory (`packageJson` is its `package.json`,
 * `bunfig.toml` points at the registry) and an `env` whose install cache and temp directory live
 * inside it. Tests run concurrently (`describe.concurrent` / `test.concurrent`) unless marked
 * `serial`, so nothing else may be shared between tests. The serial ones use `toMatchSnapshot()`
 * (not available in concurrent tests) or need the registry to be idle.
 */
async function setupTest() {
  const { packageDir, packageJson } = await registry.createTestDir({
    bunfigOpts: { saveTextLockfile: false, linker: "hoisted" },
  });
  const tmpDir = join(packageDir, ".bun-tmp");
  const env: NodeJS.Dict<string> = {
    ...bunEnv,
    BUN_INSTALL_CACHE_DIR: join(packageDir, ".bun-cache"),
    BUN_TMPDIR: tmpDir,
    TMPDIR: tmpDir,
    TEMP: tmpDir,
  };
  return { packageDir, packageJson, env };
}

function registryUrl() {
  return registry.registryUrl();
}

describe.concurrent("auto-install", () => {
  test("symlinks (and junctions) are created correctly in the install cache", async () => {
    const { packageDir, env } = await setupTest();
    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "--install=fallback", "--print", "require('is-number')"],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...env,
        BUN_INSTALL_CACHE_DIR: join(packageDir, ".bun-cache"),
      },
    });

    const out = await stdout.text();
    expect(out).toMatchInlineSnapshot(`
      "{
        name: "is-number",
        version: "2.0.0",
      }
      "
    `);
    const err = await stderr.text();
    expect(err).not.toContain("error:");
    expect(await exited).toBe(0);

    const [version] = await readdirSorted(join(packageDir, ".bun-cache", "is-number"));
    expect(version).toMatch(/^2\.0\.0@@localhost__[0-9a-f]{16}@@@1$/);
    expect(resolve(await readlink(join(packageDir, ".bun-cache", "is-number", version)))).toBe(
      join(packageDir, ".bun-cache", `is-number@${version}`),
    );
  });
});

describe.concurrent("certificate authority", () => {
  const mockRegistryFetch = function (opts?: any): (req: Request) => Promise<Response> {
    return async function (req: Request) {
      if (req.url.includes("no-deps")) {
        return new Response(Bun.file(join(import.meta.dir, "registry", "packages", "no-deps", "no-deps-1.0.0.tgz")));
      }
      return new Response("OK", { status: 200 });
    };
  };
  test("valid --cafile", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    using server = Bun.serve({
      port: 0,
      fetch: mockRegistryFetch(),
      ...tls,
    });
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.1.1",
          dependencies: {
            "no-deps": `https://localhost:${server.port}/no-deps-1.0.0.tgz`,
          },
        }),
      ),
      write(
        join(packageDir, "bunfig.toml"),
        Bun.TOML.stringify({
          install: {
            cache: false,
            registry: `https://localhost:${server.port}/`,
          },
        }),
      ),
      write(join(packageDir, "cafile"), tls.cert),
    ]);

    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install", "--cafile", "cafile"],
      cwd: packageDir,
      stderr: "pipe",
      stdout: "pipe",
      env,
    });
    const out = await stdout.text();
    expect(out).toContain("+ no-deps@");
    const err = await stderr.text();
    expect(err).not.toContain("ConnectionClosed");
    expect(err).not.toContain("error:");
    expect(err).not.toContain("DEPTH_ZERO_SELF_SIGNED_CERT");
    expect(await exited).toBe(0);
  });
  test("valid --ca", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    using server = Bun.serve({
      port: 0,
      fetch: mockRegistryFetch(),
      ...tls,
    });
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.1.1",
          dependencies: {
            "no-deps": `https://localhost:${server.port}/no-deps-1.0.0.tgz`,
          },
        }),
      ),
      write(
        join(packageDir, "bunfig.toml"),
        Bun.TOML.stringify({
          install: {
            cache: false,
            registry: `https://localhost:${server.port}/`,
          },
        }),
      ),
    ]);

    // first without ca, should fail
    let { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stderr: "pipe",
      stdout: "pipe",
      env,
    });
    let out = await stdout.text();
    let err = await stderr.text();
    expect(err).toContain("DEPTH_ZERO_SELF_SIGNED_CERT");
    expect(await exited).toBe(1);

    // now with a valid ca
    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install", "--ca", tls.cert],
      cwd: packageDir,
      stderr: "pipe",
      stdout: "pipe",
      env,
    }));
    out = await stdout.text();
    expect(out).toContain("+ no-deps@");
    err = await stderr.text();
    expect(err).not.toContain("DEPTH_ZERO_SELF_SIGNED_CERT");
    expect(err).not.toContain("error:");
    expect(await exited).toBe(0);
  });

  /** A forward proxy that only speaks CONNECT. `targets` holds the `host:port` of each tunnel it opened. */
  async function startConnectProxy(protocol: "http" | "https") {
    const targets: string[] = [];
    const sockets = new Set<Socket>();
    const onClient = (client: Socket) => {
      sockets.add(client);
      client.on("error", () => {});
      client.on("close", () => sockets.delete(client));
      let head = "";
      client.on("data", function onData(chunk: Buffer) {
        head += chunk.toString("latin1");
        if (!head.includes("\r\n\r\n")) return;
        client.off("data", onData);
        // `pipe()` below resumes the socket once the upstream is connected.
        client.pause();
        const target = head.split(" ")[1];
        targets.push(target);
        const [host, port] = target.split(":");
        const upstream = tcpConnect(Number(port), host, () => {
          client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
          client.pipe(upstream);
          upstream.pipe(client);
        });
        sockets.add(upstream);
        upstream.on("error", () => client.destroy());
        upstream.on("close", () => sockets.delete(upstream));
        client.on("close", () => upstream.destroy());
      });
    };
    const server = protocol === "https" ? createTlsServer(tls, onClient) : createTcpServer(onClient);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    return {
      targets,
      url: `${protocol}://127.0.0.1:${(server.address() as { port: number }).port}`,
      async [Symbol.asyncDispose]() {
        for (const socket of sockets) socket.destroy();
        server.close();
        await once(server, "close");
      },
    };
  }

  /** Runs `bun install <args>` with `HTTPS_PROXY` set, for a project whose one dependency is a tarball on `server`. */
  async function installThroughProxy(
    { packageDir, packageJson, env }: Awaited<ReturnType<typeof setupTest>>,
    server: { port?: number },
    proxyUrl: string,
    args: string[],
    extraEnv: Record<string, string> = {},
  ) {
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.1.1",
          dependencies: {
            "no-deps": `https://localhost:${server.port}/no-deps-1.0.0.tgz`,
          },
        }),
      ),
      write(
        join(packageDir, "bunfig.toml"),
        Bun.TOML.stringify({
          install: {
            cache: false,
            registry: `https://localhost:${server.port}/`,
          },
        }),
      ),
    ]);

    const proxyEnv = { ...env, ...extraEnv, HTTPS_PROXY: proxyUrl };
    for (const key of ["https_proxy", "HTTP_PROXY", "http_proxy", "NO_PROXY", "no_proxy"]) delete proxyEnv[key];

    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install", ...args],
      cwd: packageDir,
      stderr: "pipe",
      stdout: "pipe",
      env: proxyEnv,
    });
    const [out, err, exitCode] = await Promise.all([stdout.text(), stderr.text(), exited]);
    return { out, err, exitCode };
  }

  // The TLS handshake with the registry runs inside the CONNECT tunnel, not on the socket to the proxy.
  test.each([
    { flag: "--cafile", protocol: "http" },
    { flag: "--ca", protocol: "http" },
    { flag: "--cafile", protocol: "https" },
  ] as const)("valid $flag through an $protocol:// proxy", async ({ flag, protocol }) => {
    const project = await setupTest();
    using server = Bun.serve({
      port: 0,
      fetch: mockRegistryFetch(),
      ...tls,
    });
    await using proxy = await startConnectProxy(protocol);
    await write(join(project.packageDir, "cafile"), tls.cert);

    const { out, err, exitCode } = await installThroughProxy(project, server, proxy.url, [
      flag,
      flag === "--cafile" ? "cafile" : tls.cert,
    ]);
    expect(err).not.toContain("DEPTH_ZERO_SELF_SIGNED_CERT");
    expect(err).not.toContain("error:");
    expect(out).toContain("+ no-deps@");
    expect(proxy.targets).toContain(`localhost:${server.port}`);
    expect(exitCode).toBe(0);
  });

  test("--cafile replaces the default trust store through a proxy", async () => {
    const project = await setupTest();
    const { packageDir } = project;
    using server = Bun.serve({
      port: 0,
      fetch: mockRegistryFetch(),
      ...tls,
    });
    await using proxy = await startConnectProxy("http");
    // NODE_EXTRA_CA_CERTS puts the registry's certificate in the default trust store.
    await write(join(packageDir, "extra-ca"), tls.cert);
    const extraCaEnv = { NODE_EXTRA_CA_CERTS: join(packageDir, "extra-ca"), BUN_CONFIG_HTTP_RETRY_COUNT: "0" };

    // The CA in `--cafile` did not sign the certificate: the install can only succeed if the tunnel ignores `--cafile`.
    const unrelatedCa = join(import.meta.dir, "../../js/node/test/fixtures/keys/ca1-cert.pem");
    let { out, err, exitCode } = await installThroughProxy(
      project,
      server,
      proxy.url,
      ["--cafile", unrelatedCa],
      extraCaEnv,
    );
    expect(err).toContain("DEPTH_ZERO_SELF_SIGNED_CERT");
    expect(out).not.toContain("+ no-deps@");
    expect(exitCode).toBe(1);

    // now without --cafile: the default trust store does accept the registry
    ({ out, err, exitCode } = await installThroughProxy(project, server, proxy.url, [], extraCaEnv));
    expect(err).not.toContain("error:");
    expect(out).toContain("+ no-deps@");
    expect(exitCode).toBe(0);
    expect(proxy.targets).toEqual([`localhost:${server.port}`, `localhost:${server.port}`]);
  });

  // With --use-system-ca, every file in $SSL_CERT_DIR is loaded. The default store only loads files named after the
  // certificate's hash, so `my-ca.pem` is only trusted with the flag. Linux only: other systems don't use $SSL_CERT_DIR.
  describe.skipIf(!isLinux)("--use-system-ca", () => {
    async function run(args: string[], extraEnv: Record<string, string> = {}) {
      const { packageDir, packageJson, env } = await setupTest();
      using server = Bun.serve({
        port: 0,
        fetch: mockRegistryFetch(),
        ...tls,
      });
      await Promise.all([
        write(
          packageJson,
          JSON.stringify({
            name: "foo",
            version: "1.1.1",
            dependencies: { "no-deps": `https://localhost:${server.port}/no-deps-1.0.0.tgz` },
          }),
        ),
        write(
          join(packageDir, "bunfig.toml"),
          Bun.TOML.stringify({ install: { cache: false, registry: `https://localhost:${server.port}/` } }),
        ),
        write(join(packageDir, "certs", "my-ca.pem"), tls.cert),
      ]);
      await using proc = spawn({
        cmd: [bunExe(), ...args],
        cwd: packageDir,
        stderr: "pipe",
        stdout: "pipe",
        env: {
          ...env,
          SSL_CERT_DIR: join(packageDir, "certs"),
          SSL_CERT_FILE: "",
          BUN_CONFIG_HTTP_RETRY_COUNT: "0",
          ...extraEnv,
        },
      });
      const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { out, err, exitCode };
    }

    test("doesn't trust the certificate without the flag", async () => {
      const { out, err, exitCode } = await run(["install"]);
      expect(err).toContain("DEPTH_ZERO_SELF_SIGNED_CERT");
      expect(out).not.toContain("+ no-deps@");
      expect(exitCode).toBe(1);
    });

    test.each([
      [["install", "--use-system-ca"], {}],
      [["--use-system-ca", "install"], {}],
      [["install"], { BUN_OPTIONS: "--use-system-ca" }],
      [["install"], { NODE_USE_SYSTEM_CA: "1" }],
    ])("bun %j with %j trusts the system's certificates", async (args, extraEnv) => {
      const { out, err, exitCode } = await run(args, extraEnv);
      expect(err).not.toContain("error:");
      expect(out).toContain("+ no-deps@");
      expect(exitCode).toBe(0);
    });

    test("errors when combined with --use-bundled-ca", async () => {
      const { err, exitCode } = await run(["install", "--use-system-ca", "--use-bundled-ca"]);
      expect(err).toBe("error: choose exactly one of --use-system-ca, --use-openssl-ca, or --use-bundled-ca\n");
      expect(exitCode).toBe(1);
    });
  });

  test(`non-existent --cafile`, async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(packageJson, JSON.stringify({ name: "foo", version: "1.0.0", "dependencies": { "no-deps": "1.1.1" } }));

    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install", "--cafile", "does-not-exist"],
      cwd: packageDir,
      stderr: "pipe",
      stdout: "pipe",
      env,
    });
    const out = await stdout.text();
    expect(out).not.toContain("no-deps");
    const err = await stderr.text();
    expect(err).toContain(`error: could not find the CA file '${join(packageDir, "does-not-exist")}'`);
    expect(await exited).toBe(1);
  });

  test("non-existent --cafile (absolute path)", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(packageJson, JSON.stringify({ name: "foo", version: "1.0.0", "dependencies": { "no-deps": "1.1.1" } }));
    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install", "--cafile", "/does/not/exist"],
      cwd: packageDir,
      stderr: "pipe",
      stdout: "pipe",
      env,
    });
    const out = await stdout.text();
    expect(out).not.toContain("no-deps");
    const err = await stderr.text();
    expect(err).toContain(`error: could not find the CA file '/does/not/exist'`);
    expect(await exited).toBe(1);
  });

  // A relative `cafile` is joined onto the cwd into a path buffer of MAX_PATH_BYTES (4096 bytes on
  // Linux, 1024 on macOS). A joined path that fits reaches the HTTP thread, which reports it in
  // full. One that does not fit is reported under the name the user gave. Windows is left out: its
  // buffer holds more than any path the OS accepts.
  describe.skipIf(isWindows)("relative cafile near the path buffer length", () => {
    const maxPathBytes = isLinux ? 4096 : 1024;

    // `cafile` brings `<packageDir>/<cafile>` to `maxPathBytes + delta` bytes.
    // `--silent` keeps the main thread's "Resolving dependencies" line off stderr. Each thread
    // writes to stderr on its own, so that line can otherwise land inside the HTTP thread's
    // error message when the path is longer than the write buffer.
    async function install(delta: number, from: "--cafile" | "bunfig") {
      const { packageDir, packageJson, env } = await setupTest();
      const cafile = Buffer.alloc(maxPathBytes + delta - Buffer.byteLength(packageDir + "/"), "a").toString();
      await write(packageJson, JSON.stringify({ name: "foo", version: "1.0.0", dependencies: { "no-deps": "1.1.1" } }));
      if (from === "bunfig") {
        await write(
          join(packageDir, "bunfig.toml"),
          Bun.TOML.stringify({ install: { cache: false, registry: registryUrl(), cafile } }),
        );
      }
      await using proc = spawn({
        cmd: [bunExe(), "install", "--silent", ...(from === "bunfig" ? [] : ["--cafile", cafile])],
        cwd: packageDir,
        stderr: "pipe",
        stdout: "pipe",
        env,
      });
      const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(out).not.toContain("no-deps");
      return { err, exitCode, cafile, joined: join(packageDir, cafile) };
    }

    test("non-existent --cafile that fits the buffer exactly", async () => {
      const { err, exitCode, joined } = await install(0, "--cafile");
      expect(err).toContain(`error: could not find the CA file '${joined}'`);
      expect(exitCode).toBe(1);
    });

    test.each([
      ["--cafile that is one byte past the buffer", 1, "--cafile"],
      ["--cafile that is far past the buffer", 4090, "--cafile"],
      ["cafile from bunfig that is one byte past the buffer", 1, "bunfig"],
    ] as const)("non-existent %s", async (_, delta, from) => {
      const { err, exitCode, cafile } = await install(delta, from);
      expect(err).toContain(`error: could not find the CA file '${cafile}'`);
      expect(exitCode).toBe(1);
    });
  });

  test("non-existent --cafile with workspaces exits 1 without crashing", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    // The workspace walk in `PackageManager::init()` populates the workspace
    // package.json cache before the HTTP thread starts. When the HTTP thread
    // then fails CA validation and drives process exit, the exit path must not
    // tear down that main-thread-owned cache from the HTTP thread.
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          workspaces: ["packages/*"],
          dependencies: { "no-deps": "1.1.1" },
        }),
      ),
      ...["a", "b", "c"].map(name =>
        write(
          join(packageDir, "packages", name, "package.json"),
          JSON.stringify({ name: `pkg-${name}`, version: "1.0.0" }),
        ),
      ),
    ]);
    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install", "--cafile", "/does/not/exist"],
      cwd: packageDir,
      stderr: "pipe",
      stdout: "pipe",
      env,
    });
    const out = await stdout.text();
    expect(out).not.toContain("no-deps");
    const err = await stderr.text();
    expect(err).toContain(`error: could not find the CA file '/does/not/exist'`);
    expect(await exited).toBe(1);
  });

  test("cafile from bunfig does not exist", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "no-deps": "1.1.1",
          },
        }),
      ),
      write(
        join(packageDir, "bunfig.toml"),
        Bun.TOML.stringify({
          install: {
            cache: false,
            registry: `http://localhost:${port}/`,
            cafile: "does-not-exist",
          },
        }),
      ),
    ]);

    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stderr: "pipe",
      stdout: "pipe",
      env,
    });

    const out = await stdout.text();
    expect(out).not.toContain("no-deps");
    const err = await stderr.text();
    expect(err).toContain(`error: could not find the CA file '${join(packageDir, "does-not-exist")}'`);
    expect(await exited).toBe(1);
  });
  test("invalid cafile", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "no-deps": "1.1.1",
          },
        }),
      ),
      write(
        join(packageDir, "invalid-cafile"),
        `-----BEGIN CERTIFICATE-----
jlwkjekfjwlejlgldjfljlkwjef
-----END CERTIFICATE-----
-----BEGIN CERTIFICATE-----
ljelkjwelkgjw;lekj;lkejflkj
-----END CERTIFICATE-----`,
      ),
    ]);

    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install", "--cafile", join(packageDir, "invalid-cafile")],
      cwd: packageDir,
      stderr: "pipe",
      stdout: "pipe",
      env,
    });

    const out = await stdout.text();
    expect(out).not.toContain("no-deps");
    const err = await stderr.text();
    expect(err).toContain(
      `error: could not load the CA file '${join(packageDir, "invalid-cafile")}': it can't be read, or it holds no valid PEM certificate`,
    );
    expect(await exited).toBe(1);
  });
  test("invalid --ca", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(
      packageJson,
      JSON.stringify({
        name: "foo",
        version: "1.0.0",
        dependencies: {
          "no-deps": "1.1.1",
        },
      }),
    );
    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install", "--ca", "not-valid"],
      cwd: packageDir,
      stderr: "pipe",
      stdout: "pipe",
      env,
    });

    const out = await stdout.text();
    expect(out).not.toContain("no-deps");
    const err = await stderr.text();
    expect(err).toContain('error: the "ca" setting holds no valid certificate');
    expect(await exited).toBe(1);
  });
});

describe.concurrent("whoami", async () => {
  test("can get username", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    const bunfig = await registry.authBunfig("whoami");
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "whoami-pkg",
          version: "1.1.1",
        }),
      ),
      write(join(packageDir, "bunfig.toml"), bunfig),
    ]);

    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "pm", "whoami"],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env,
    });

    const out = await stdout.text();
    expect(out).toBe("whoami\n");
    const err = await stderr.text();
    expect(err).not.toContain("error:");
    expect(await exited).toBe(0);
  });
  test("username from .npmrc", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    // It should report the username from npmrc, even without an account
    const bunfig = Bun.TOML.stringify({
      install: {
        cache: false,
        registry: `http://localhost:${port}/`,
      },
    });
    const npmrc = `
    //localhost:${port}/:username=whoami-npmrc
    //localhost:${port}/:_password=123456
    `;
    await Promise.all([
      write(packageJson, JSON.stringify({ name: "whoami-pkg", version: "1.1.1" })),
      write(join(packageDir, "bunfig.toml"), bunfig),
      write(join(packageDir, ".npmrc"), npmrc),
    ]);

    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "pm", "whoami"],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env,
    });

    const out = await stdout.text();
    expect(out).toBe("whoami-npmrc\n");
    const err = await stderr.text();
    expect(err).not.toContain("error:");
    expect(await exited).toBe(0);
  });
  test("only .npmrc", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    const token = await registry.generateUser("whoami-npmrc", "whoami-npmrc");
    const npmrc = `
    //localhost:${port}/:_authToken=${token}
    registry=http://localhost:${port}`;
    await Promise.all([
      write(packageJson, JSON.stringify({ name: "whoami-pkg", version: "1.1.1" })),
      write(join(packageDir, ".npmrc"), npmrc),
    ]);
    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "pm", "whoami"],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env,
    });
    const out = await stdout.text();
    expect(out).toBe("whoami-npmrc\n");
    const err = await stderr.text();
    expect(err).not.toContain("error:");
    expect(await exited).toBe(0);
  });
  test("two .npmrc", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    const token = await registry.generateUser("whoami-two-npmrc", "whoami-two-npmrc");
    const packageNpmrc = `registry=http://localhost:${port}/`;
    const homeNpmrc = `//localhost:${port}/:_authToken=${token}`;
    const homeDir = `${packageDir}/home_dir`;
    await Bun.$`mkdir -p ${homeDir}`;
    await Promise.all([
      write(packageJson, JSON.stringify({ name: "whoami-pkg", version: "1.1.1" })),
      write(join(packageDir, ".npmrc"), packageNpmrc),
      write(join(homeDir, ".npmrc"), homeNpmrc),
    ]);
    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "pm", "whoami"],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...env,
        XDG_CONFIG_HOME: `${homeDir}`,
      },
    });
    const out = await stdout.text();
    expect(out).toBe("whoami-two-npmrc\n");
    const err = await stderr.text();
    expect(err).not.toContain("error:");
    expect(await exited).toBe(0);
  });
  test("not logged in", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(packageJson, JSON.stringify({ name: "whoami-pkg", version: "1.1.1" }));
    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "pm", "whoami"],
      cwd: packageDir,
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const out = await stdout.text();
    expect(out).toBeEmpty();
    const err = await stderr.text();
    expect(err).toBe("error: missing authentication (run `bunx npm login`)\n");
    expect(await exited).toBe(1);
  });
  test("invalid token", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    // create the user and provide an invalid token
    await registry.generateUser("invalid-token", "invalid-token");
    const bunfig = Bun.TOML.stringify({
      install: {
        cache: false,
        registry: { url: `http://localhost:${port}/`, token: "1234567" },
      },
    });
    await rm(join(packageDir, "bunfig.toml"));
    await Promise.all([
      write(packageJson, JSON.stringify({ name: "whoami-pkg", version: "1.1.1" })),
      write(join(packageDir, "bunfig.toml"), bunfig),
    ]);
    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "pm", "whoami"],
      cwd: packageDir,
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const out = await stdout.text();
    expect(out).toBeEmpty();
    const err = await stderr.text();
    expect(err).toBe(`\n401 Unauthorized: http://localhost:${port}/-/whoami\n`);
    expect(await exited).toBe(1);
  });
  test("a registry that answers 200 without a username", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    // Some registries do not reject a token they do not know. They answer with an empty object.
    using anonymous = Bun.serve({ port: 0, fetch: () => Response.json({}) });
    const bunfig = Bun.TOML.stringify({
      install: {
        cache: false,
        registry: { url: `http://localhost:${anonymous.port}/`, token: "1234567" },
      },
    });
    await Promise.all([
      write(packageJson, JSON.stringify({ name: "whoami-pkg", version: "1.1.1" })),
      write(join(packageDir, "bunfig.toml"), bunfig),
    ]);
    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "pm", "whoami"],
      cwd: packageDir,
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const out = await stdout.text();
    expect(out).toBeEmpty();
    const err = await stderr.text();
    expect(err).toBe(`error: failed to authenticate with registry 'http://localhost:${anonymous.port}/'\n`);
    expect(await exited).toBe(1);
  });
  test.each([
    ["ESC [ 2 K", "\x1b[2K", "\\x1b[2K"],
    ["CR", "\r", "\\r"],
    ["BEL", "\x07", "\\x07"],
    ["U+009B", "\u009b2K", "\\u009b2K"],
    ["OSC 52", "\x1b]52;c;aGk=\x07", "\\x1b]52;c;aGk=\\x07"],
  ])("%s in the username is printed spelled out", async (_, raw, spelled) => {
    const { packageDir, packageJson, env } = await setupTest();
    using named = Bun.serve({ port: 0, fetch: () => Response.json({ username: `a${raw}b` }) });
    const bunfig = Bun.TOML.stringify({
      install: {
        cache: false,
        registry: { url: `http://localhost:${named.port}/`, token: "1234567" },
      },
    });
    await Promise.all([
      write(packageJson, JSON.stringify({ name: "whoami-pkg", version: "1.1.1" })),
      write(join(packageDir, "bunfig.toml"), bunfig),
    ]);
    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "pm", "whoami"],
      cwd: packageDir,
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(await stdout.text()).toBe(`a${spelled}b\n`);
    expect(await stderr.text()).toBeEmpty();
    expect(await exited).toBe(0);
  });
});

describe.concurrent("package.json indentation", async () => {
  test("works for root and workspace packages", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await Promise.all([
      // 5 space indentation
      write(packageJson, `\n{\n\n     "name": "foo",\n"workspaces": ["packages/*"]\n}`),
      // 1 tab indentation
      write(join(packageDir, "packages", "bar", "package.json"), `\n{\n\n\t"name": "bar",\n}`),
    ]);

    let { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "add", "no-deps"],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env,
    });

    let [out, err, exitCode] = await Promise.all([stdout.text(), stderr.text(), exited]);
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("error:");
    expect(out).toContain("installed no-deps@2.0.0");
    expect(exitCode).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    const rootPackageJson = await file(packageJson).text();

    expect(rootPackageJson).toBe(
      `{\n     "name": "foo",\n     "workspaces": ["packages/*"],\n     "dependencies": {\n          "no-deps": "^2.0.0"\n     }\n}`,
    );

    // now add to workspace. it should keep tab indentation
    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "add", "no-deps"],
      cwd: join(packageDir, "packages", "bar"),
      stdout: "pipe",
      stderr: "pipe",
      env,
    }));

    [out, err, exitCode] = await Promise.all([stdout.text(), stderr.text(), exited]);
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("error:");
    expect(out).toContain("installed no-deps@2.0.0");
    expect(exitCode).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(await file(packageJson).text()).toBe(rootPackageJson);
    const workspacePackageJson = await file(join(packageDir, "packages", "bar", "package.json")).text();
    expect(workspacePackageJson).toBe(`{\n\t"name": "bar",\n\t"dependencies": {\n\t\t"no-deps": "^2.0.0"\n\t}\n}`);
  });

  test("install maintains indentation", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(packageJson, `{\n  "dependencies": {}\n  }\n`);
    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "add", "no-deps"],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env,
    });
    const [out, err, exitCode] = await Promise.all([stdout.text(), stderr.text(), exited]);
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("error:");
    expect(out).toContain("installed no-deps@2.0.0");
    expect(exitCode).toBe(0);
    expect(await file(packageJson).text()).toBe(`{\n  "dependencies": {\n    "no-deps": "^2.0.0"\n  }\n}\n`);
  });
});

describe.concurrent("text lockfile", () => {
  test.serial("workspace sorting", async () => {
    const { packageDir, env } = await setupTest();
    await Promise.all([
      write(
        join(packageDir, "package.json"),
        JSON.stringify({
          name: "foo",
          workspaces: ["packages/*"],
          dependencies: {
            "no-deps": "1.0.0",
          },
        }),
      ),
      write(
        join(packageDir, "packages", "b", "package.json"),
        JSON.stringify({
          name: "b",
          dependencies: {
            "no-deps": "1.0.0",
          },
        }),
      ),
      write(
        join(packageDir, "packages", "c", "package.json"),
        JSON.stringify({
          name: "c",
          dependencies: {
            "no-deps": "1.0.0",
          },
        }),
      ),
    ]);

    let { exited } = spawn({
      cmd: [bunExe(), "install", "--save-text-lockfile"],
      cwd: packageDir,
      stdout: "ignore",
      stderr: "ignore",
      env,
    });

    expect(await exited).toBe(0);

    expect(
      (await Bun.file(join(packageDir, "bun.lock")).text()).replaceAll(/localhost:\d+/g, "localhost:1234"),
    ).toMatchSnapshot();

    // now add workspace 'a'
    await write(
      join(packageDir, "packages", "a", "package.json"),
      JSON.stringify({
        name: "a",
        dependencies: {
          "no-deps": "1.0.0",
        },
      }),
    );

    ({ exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "ignore",
      stderr: "ignore",
      env,
    }));

    expect(await exited).toBe(0);

    const lockfile = await Bun.file(join(packageDir, "bun.lock")).text();
    expect(lockfile.replaceAll(/localhost:\d+/g, "localhost:1234")).toMatchSnapshot();
  });

  test.serial("--frozen-lockfile", async () => {
    const { packageDir, env } = await setupTest();
    await Promise.all([
      write(
        join(packageDir, "package.json"),
        JSON.stringify({
          name: "foo",
          workspaces: ["packages/*"],
          dependencies: {
            "no-deps": "^1.0.0",
            "a-dep": "^1.0.2",
          },
        }),
      ),
      write(
        join(packageDir, "packages", "pkg1", "package.json"),
        JSON.stringify({
          name: "package1",
          dependencies: {
            "peer-deps-too": "1.0.0",
          },
        }),
      ),
    ]);

    let { stderr, exited } = spawn({
      cmd: [bunExe(), "install", "--save-text-lockfile"],
      cwd: packageDir,
      stdout: "ignore",
      stderr: "pipe",
      env,
    });

    let err = await stderr.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("error:");

    expect(await exited).toBe(0);

    const firstLockfile = await Bun.file(join(packageDir, "bun.lock")).text();

    expect(firstLockfile.replace(/localhost:\d+/g, "localhost:1234")).toMatchSnapshot();

    await rm(join(packageDir, "node_modules"), { recursive: true, force: true });

    ({ stderr, exited } = spawn({
      cmd: [bunExe(), "install", "--frozen-lockfile"],
      cwd: packageDir,
      stdout: "ignore",
      stderr: "pipe",
      env,
    }));

    err = await stderr.text();
    expect(err).not.toContain("Saved lockfile");
    expect(err).not.toContain("error:");
    expect(await exited).toBe(0);

    expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual([
      "a-dep",
      "no-deps",
      "package1",
      "peer-deps-too",
    ]);

    expect(await Bun.file(join(packageDir, "bun.lock")).text()).toBe(firstLockfile);
  });

  for (const omit of ["dev", "peer", "optional"]) {
    test(`resolvable lockfile with ${omit} dependencies disabled`, async () => {
      const { packageDir, env } = await setupTest();
      await Promise.all([
        write(
          join(packageDir, "package.json"),
          JSON.stringify({
            name: "foo",
            peerDependencies: { "no-deps": "1.0.0" },
            devDependencies: { "a-dep": "1.0.1" },
            optionalDependencies: { "basic-1": "1.0.0" },
          }),
        ),
      ]);

      let { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install", "--save-text-lockfile", `--omit=${omit}`],
        cwd: packageDir,
        stdout: "pipe",
        stderr: "pipe",
        env,
      });

      let err = await stderr.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("error:");

      expect(await exited).toBe(0);

      const depName = omit === "dev" ? "a-dep" : omit === "peer" ? "no-deps" : "basic-1";

      expect(await exists(join(packageDir, "node_modules", depName))).toBeFalse();

      const lockfile = (await Bun.file(join(packageDir, "bun.lock")).text()).replaceAll(
        /localhost:\d+/g,
        "localhost:1234",
      );

      ({ stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stderr: "pipe",
        env,
      }));

      err = await stderr.text();
      expect(err).not.toContain("Saved lockfile");
      expect(err).not.toContain("error:");
      expect(await exited).toBe(0);

      expect(await exists(join(packageDir, "node_modules", depName))).toBeTrue();

      expect((await Bun.file(join(packageDir, "bun.lock")).text()).replaceAll(/localhost:\d+/g, "localhost:1234")).toBe(
        lockfile,
      );
    });
  }

  describe.each(["hoisted", "isolated"] as const)(
    "an optional peer that another group also lists, %s linker",
    linker => {
      async function setup() {
        const { packageDir, packageJson, env } = await setupTest();
        return {
          packageDir,
          packageJson,
          async install(...args: string[]) {
            await using proc = spawn({
              cmd: [bunExe(), "install", `--linker=${linker}`, ...args],
              cwd: packageDir,
              stdout: "ignore",
              stderr: "pipe",
              env,
            });
            const [err, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
            expect(err).not.toContain("error:");
            expect(exitCode).toBe(0);
            return err;
          },
          // Returns where a linker puts a registry package: the hoisted linker in node_modules, the isolated linker in
          // the store.
          installed: (pkg: string, version: string) =>
            exists(
              linker === "hoisted"
                ? join(packageDir, "node_modules", pkg)
                : join(packageDir, "node_modules", ".bun", `${pkg}@${version}`),
            ),
          lockfileText: async () =>
            (await file(join(packageDir, "bun.lock")).text()).replaceAll(/localhost:\d+/g, "localhost:1234"),
          async rmNodeModules(...dirs: string[]) {
            for (const dir of ["", ...dirs]) {
              await rm(join(packageDir, dir, "node_modules"), { recursive: true, force: true });
            }
          },
        };
      }

      // A required peer is still installed, because Bun installs peerDependencies by default.
      test("--omit leaves it out with its group", async () => {
        const { packageDir, packageJson, install, installed, lockfileText, rmNodeModules } = await setup();
        await write(
          packageJson,
          JSON.stringify({
            name: "foo",
            devDependencies: { "no-deps": "1.0.0", "a-dep": "1.0.1" },
            optionalDependencies: { "basic-1": "1.0.0" },
            peerDependencies: { "no-deps": "^1.0.0", "a-dep": "^1.0.1", "basic-1": "^1.0.0" },
            peerDependenciesMeta: { "no-deps": { optional: true }, "basic-1": { optional: true } },
          }),
        );
        const installedNow = async () => ({
          "no-deps": await installed("no-deps", "1.0.0"),
          "a-dep": await installed("a-dep", "1.0.1"),
          "basic-1": await installed("basic-1", "1.0.0"),
        });

        expect(await install("--save-text-lockfile")).toContain("Saved lockfile");
        expect(await installedNow()).toEqual({ "no-deps": true, "a-dep": true, "basic-1": true });
        const fullLockfile = await lockfileText();

        await rmNodeModules();
        await install("--frozen-lockfile", "--omit=dev");
        expect(await installedNow()).toEqual({ "no-deps": false, "a-dep": true, "basic-1": true });

        // without a lockfile: same node_modules, and the lockfile written is the full one
        await rmNodeModules();
        await rm(join(packageDir, "bun.lock"));
        expect(await install("--save-text-lockfile", "--omit=dev")).toContain("Saved lockfile");
        expect(await installedNow()).toEqual({ "no-deps": false, "a-dep": true, "basic-1": true });
        expect(await lockfileText()).toBe(fullLockfile);

        await rmNodeModules();
        await install("--frozen-lockfile", "--omit=optional");
        expect(await installedNow()).toEqual({ "no-deps": true, "a-dep": true, "basic-1": false });

        // `--omit=peer` alone doesn't affect the other group.
        await rmNodeModules();
        await install("--frozen-lockfile", "--omit=peer");
        expect(await installedNow()).toEqual({ "no-deps": true, "a-dep": true, "basic-1": true });
      });

      test("--production does not run its scripts", async () => {
        const { packageDir, packageJson, install, installed } = await setup();
        await write(
          packageJson,
          JSON.stringify({
            name: "foo",
            dependencies: { "no-deps": "1.0.0" },
            devDependencies: { "lifecycle-postinstall": "1.0.0" },
            peerDependencies: { "lifecycle-postinstall": "^1.0.0" },
            peerDependenciesMeta: { "lifecycle-postinstall": { optional: true } },
            trustedDependencies: ["lifecycle-postinstall"],
          }),
        );
        await install("--production");
        expect({
          "no-deps": await installed("no-deps", "1.0.0"),
          "lifecycle-postinstall": await installed("lifecycle-postinstall", "1.0.0"),
          cached: (await readdirSorted(join(packageDir, ".bun-cache"))).filter(e =>
            e.startsWith("lifecycle-postinstall"),
          ),
        }).toEqual({ "no-deps": true, "lifecycle-postinstall": false, cached: [] });
      });

      test("--omit=dev keeps it when the install still reaches the package", async () => {
        const { packageDir, packageJson, install, installed, lockfileText, rmNodeModules } = await setup();
        // root and lib test against their peers; only "no-deps" is also brought by a consumer (app)
        const devAndOptionalPeer = {
          devDependencies: { "no-deps": "1.0.0", "a-dep": "1.0.1" },
          peerDependencies: { "no-deps": "^1.0.0", "a-dep": "^1.0.1" },
          peerDependenciesMeta: { "no-deps": { optional: true }, "a-dep": { optional: true } },
        };
        await Promise.all([
          write(packageJson, JSON.stringify({ name: "foo", workspaces: ["packages/*"], ...devAndOptionalPeer })),
          write(
            join(packageDir, "packages", "lib", "package.json"),
            JSON.stringify({ name: "lib", version: "1.0.0", ...devAndOptionalPeer }),
          ),
          write(
            join(packageDir, "packages", "app", "package.json"),
            JSON.stringify({
              name: "app",
              version: "1.0.0",
              dependencies: { lib: "workspace:*", "no-deps": "1.0.0" },
            }),
          ),
        ]);
        const members = [join("packages", "lib"), join("packages", "app")];

        expect(await install("--save-text-lockfile")).toContain("Saved lockfile");
        expect(await Promise.all([installed("no-deps", "1.0.0"), installed("a-dep", "1.0.1")])).toEqual([true, true]);
        const fullLockfile = await lockfileText();

        await rmNodeModules(...members);
        await install("--frozen-lockfile", "--omit=dev");
        expect(await Promise.all([installed("no-deps", "1.0.0"), installed("a-dep", "1.0.1")])).toEqual([true, false]);
        if (linker === "isolated") {
          // root and lib still get the peer that app provides, as they would without the devDependency
          expect(await readdirSorted(join(packageDir, "packages", "lib", "node_modules"))).toEqual(["no-deps"]);
          expect(await exists(join(packageDir, "node_modules", "no-deps"))).toBeTrue();
        }
        expect(await lockfileText()).toBe(fullLockfile);

        // `--filter` leaves the root out: being reached through app must not link the peer into root
        await rmNodeModules(...members);
        await install("--frozen-lockfile", "--omit=dev", "--filter", "app");
        expect(await installed("no-deps", "1.0.0")).toBeTrue();
        if (linker === "isolated") {
          expect(await exists(join(packageDir, "packages", "app", "node_modules", "no-deps"))).toBeTrue();
          expect(await exists(join(packageDir, "node_modules", "no-deps"))).toBeFalse();
        }
      });
    },
  );

  test("optionalPeers", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "foo",
          workspaces: ["packages/*"],
          dependencies: {
            "a-dep": "1.0.1",
          },
        }),
      ),
      write(
        join(packageDir, "packages", "pkg1", "package.json"),
        JSON.stringify({
          name: "pkg1",
          peerDependencies: {
            "no-deps": "1.0.0",
          },
          peerDependenciesMeta: {
            "no-deps": {
              optional: true,
            },
          },
        }),
      ),
    ]);

    let { exited } = spawn({
      cmd: [bunExe(), "install", "--save-text-lockfile"],
      cwd: packageDir,
      stdout: "ignore",
      stderr: "ignore",
      env,
    });
    expect(await exited).toBe(0);

    expect(await exists(join(packageDir, "node_modules", "no-deps"))).toBeFalse();
    const firstLockfile = (await Bun.file(join(packageDir, "bun.lock")).text()).replaceAll(
      /localhost:\d+/g,
      "localhost:1234",
    );

    await rm(join(packageDir, "node_modules"), { recursive: true, force: true });

    // another install should recognize the peer dependency as `"optional": true`
    ({ exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "ignore",
      stderr: "ignore",
      env,
    }));
    expect(await exited).toBe(0);

    expect(await exists(join(packageDir, "node_modules", "no-deps"))).toBeFalse();
    expect((await Bun.file(join(packageDir, "bun.lock")).text()).replaceAll(/localhost:\d+/g, "localhost:1234")).toBe(
      firstLockfile,
    );
  });
});

// The running runtime is the `bun` a package asks for: the npm package of that name is 80 to 170 MB (#39755).
describe.concurrent.each(["hoisted", "isolated"])("a peer dependency on bun, %s linker", linker => {
  async function project(manifest: object, files: Record<string, object> = {}) {
    const { packageDir, packageJson, env } = await setupTest();
    await Promise.all([
      write(packageJson, JSON.stringify({ name: "foo", ...manifest })),
      ...Object.entries(files).map(([path, json]) => write(join(packageDir, path), JSON.stringify(json))),
    ]);
    return {
      packageDir,
      async run(...args: string[]) {
        await using proc = spawn({ cmd: [bunExe(), ...args], cwd: packageDir, stdout: "pipe", stderr: "pipe", env });
        const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect(err).not.toContain("error:");
        expect(exitCode).toBe(0);
        return out;
      },
      lockfile: () => file(join(packageDir, "bun.lock")).text(),
      bun: () =>
        file(join(packageDir, "node_modules", "bun", "package.json"))
          .json()
          .then(
            json => json.version,
            () => undefined,
          ),
    };
  }
  const install = ["install", "--linker", linker, "--save-text-lockfile"];

  test("of a registry package is not installed", async () => {
    const { packageDir, run, lockfile, bun } = await project({ dependencies: { "peer-on-bun": "1.0.0" } });
    expect(await run(...install)).toContain("1 package installed");
    expect(await bun()).toBeUndefined();
    const first = await lockfile();
    expect(first).not.toContain('"bun@');

    expect(await run(...install)).toContain("(no changes)");
    await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
    await run(...install, "--frozen-lockfile");
    expect(await bun()).toBeUndefined();
    expect(await lockfile()).toBe(first);
  });

  test("of a file: dependency is not installed", async () => {
    const { run, bun, lockfile } = await project(
      { dependencies: { "peer-on-bun-folder": "file:./peer-on-bun-folder" } },
      {
        "peer-on-bun-folder/package.json": {
          name: "peer-on-bun-folder",
          version: "1.0.0",
          peerDependencies: { bun: ">=1.0.0" },
        },
      },
    );
    await run(...install);
    expect(await bun()).toBeUndefined();
    expect(await lockfile()).not.toContain('"bun@');
  });

  test("uses the bun that the project depends on", async () => {
    const { run, bun } = await project({ dependencies: { "peer-on-bun": "1.0.0", bun: "1.0.0" } });
    await run(...install);
    expect(await bun()).toBe("1.0.0");
    const why = await run("why", "bun");
    expect(why).toContain("bun@1.0.0");
    expect(why).toContain("peer-on-bun@1.0.0");
  });

  test.each([
    ["the root", { peerDependencies: { bun: ">=1.0.0" } }, {}],
    [
      "a workspace",
      { workspaces: ["packages/*"] },
      { "packages/a/package.json": { name: "a", peerDependencies: { bun: ">=1.0.0" } } },
    ],
  ])("of %s is installed", async (_, manifest, files) => {
    const { run, lockfile } = await project(manifest, files);
    await run(...install);
    expect(await lockfile()).toContain('"bun@1.1.0"');
  });
});

test.concurrent("--lockfile-only", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  await Promise.all([
    write(
      packageJson,
      JSON.stringify({
        name: "foo",
        workspaces: ["packages/*"],
        dependencies: {
          "no-deps": "^1.0.0",
        },
      }),
    ),
    write(
      join(packageDir, "packages", "pkg1", "package.json"),
      JSON.stringify({
        name: "package1",
        dependencies: {
          "two-range-deps": "1.0.0",
        },
      }),
    ),
  ]);

  let { exited } = spawn({
    cmd: [bunExe(), "install", "--save-text-lockfile", "--lockfile-only"],
    cwd: packageDir,
    stdout: "ignore",
    stderr: "ignore",
    env,
  });

  expect(await exited).toBe(0);
  expect(await exists(join(packageDir, "node_modules"))).toBeFalse();
  const firstLockfile = (await Bun.file(join(packageDir, "bun.lock")).text()).replaceAll(
    /localhost:\d+/g,
    "localhost:1234",
  );

  // nothing changes with another --lockfile-only
  ({ exited } = spawn({
    cmd: [bunExe(), "install", "--lockfile-only"],
    cwd: packageDir,
    stdout: "ignore",
    stderr: "ignore",
    env,
  }));

  expect(await exited).toBe(0);
  expect(await exists(join(packageDir, "node_modules"))).toBeFalse();
  expect((await Bun.file(join(packageDir, "bun.lock")).text()).replaceAll(/localhost:\d+/g, "localhost:1234")).toBe(
    firstLockfile,
  );

  // --silent works
  const {
    stdout,
    stderr,
    exited: exited2,
  } = spawn({
    cmd: [bunExe(), "install", "--lockfile-only", "--silent"],
    cwd: packageDir,
    stdout: "pipe",
    stderr: "pipe",
    env,
  });

  expect(await exited2).toBe(0);
  const out = await stdout.text();
  const err = await stderr.text();
  expect(out).toBe("");
  expect(err).toBe("");
});

describe.concurrent("frozen lockfile", () => {
  async function runInstall(
    { packageDir, env }: { packageDir: string; env: NodeJS.Dict<string> },
    args: string[],
    extraEnv: Record<string, string> = {},
  ) {
    await using proc = spawn({
      cmd: [bunExe(), "install", ...args],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env: { ...env, ...extraEnv },
    });
    const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { out, err, exitCode };
  }

  test("CI=1 does not imply --frozen-lockfile: an out-of-date bun.lock is rewritten", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(packageJson, JSON.stringify({ name: "foo", dependencies: { "no-deps": "1.0.0" } }));

    let { err, exitCode } = await runInstall({ packageDir, env }, ["--save-text-lockfile"], { CI: "1" });
    expect(err).toContain("Saved lockfile");
    expect(exitCode).toBe(0);
    const firstLockfile = await file(join(packageDir, "bun.lock")).text();
    expect(firstLockfile).not.toContain('"a-dep"');

    await write(packageJson, JSON.stringify({ name: "foo", dependencies: { "no-deps": "1.0.0", "a-dep": "1.0.1" } }));

    let out: string;
    ({ out, err, exitCode } = await runInstall({ packageDir, env }, [], { CI: "1", GITHUB_ACTIONS: "true" }));
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("frozen");
    expect(out).toContain("+ a-dep@1.0.1");
    expect(exitCode).toBe(0);

    const secondLockfile = await file(join(packageDir, "bun.lock")).text();
    expect(secondLockfile).not.toBe(firstLockfile);
    expect(secondLockfile).toContain('"a-dep": "1.0.1"');
    expect(await file(join(packageDir, "node_modules", "a-dep", "package.json")).json()).toMatchObject({
      name: "a-dep",
      version: "1.0.1",
    });
  });

  test("--frozen-lockfile without a lockfile installs and writes no lockfile", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(packageJson, JSON.stringify({ name: "foo", dependencies: { "no-deps": "1.0.0" } }));

    const { out, err, exitCode } = await runInstall({ packageDir, env }, ["--frozen-lockfile"]);
    expect(err).not.toContain("error:");
    expect(err).not.toContain("Saved lockfile");
    expect(out).toContain("+ no-deps@1.0.0");
    expect(exitCode).toBe(0);

    expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toStrictEqual({
      name: "no-deps",
      version: "1.0.0",
    });
    expect((await readdirSorted(packageDir)).filter(name => name.startsWith("bun.lock"))).toStrictEqual([]);
  });

  test("bunfig [install] production = true treats bun.lock as frozen", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(
      packageJson,
      JSON.stringify({ name: "foo", dependencies: { "no-deps": "1.0.0" }, devDependencies: { "a-dep": "1.0.1" } }),
    );

    let { err, exitCode } = await runInstall({ packageDir, env }, ["--save-text-lockfile"]);
    expect(err).toContain("Saved lockfile");
    expect(exitCode).toBe(0);
    const lockfile = await file(join(packageDir, "bun.lock")).text();
    expect(await readdirSorted(join(packageDir, "node_modules"))).toStrictEqual(["a-dep", "no-deps"]);

    const bunfig = await file(join(packageDir, "bunfig.toml")).text();
    expect(bunfig).toContain("[install]\n");
    await write(join(packageDir, "bunfig.toml"), bunfig.replace("[install]\n", "[install]\nproduction = true\n"));

    await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
    ({ err, exitCode } = await runInstall({ packageDir, env }, []));
    expect(err).not.toContain("error:");
    expect(err).not.toContain("Saved lockfile");
    expect(exitCode).toBe(0);
    expect(await readdirSorted(join(packageDir, "node_modules"))).toStrictEqual(["no-deps"]);

    await write(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: { "no-deps": "1.0.0", "basic-1": "1.0.0" },
        devDependencies: { "a-dep": "1.0.1" },
      }),
    );

    ({ err, exitCode } = await runInstall({ packageDir, env }, []));
    expect(normalizeBunSnapshot(err, packageDir)).toMatchInlineSnapshot(`
      "Resolving dependencies
      Resolved, downloaded and extracted [4]
      error: lockfile had changes, but lockfile is frozen
      note: dependencies in package.json changed since bun.lock was saved: basic-1 was added
      note: try re-running without --frozen-lockfile and commit the updated lockfile"
    `);
    expect(exitCode).toBe(1);
    expect(await file(join(packageDir, "bun.lock")).text()).toBe(lockfile);
    expect(await exists(join(packageDir, "node_modules", "basic-1"))).toBeFalse();
  });
});

describe.concurrent("bundledDependencies", () => {
  async function install(packageDir: string, env: NodeJS.Dict<string>, args: string[]) {
    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install", ...args],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env,
    });
    const [out, err, exitCode] = await Promise.all([stdout.text(), stderr.text(), exited]);
    expect(err).not.toContain("error:");
    expect(exitCode).toBe(0);
    return { out, err };
  }

  async function installSavingLockfile(packageDir: string, env: NodeJS.Dict<string>, textLockfile: boolean) {
    const { err } = await install(packageDir, env, textLockfile ? ["--save-text-lockfile"] : []);
    expect(err).toContain("Saved lockfile");
    expect(await exists(join(packageDir, textLockfile ? "bun.lock" : "bun.lockb"))).toBeTrue();
  }

  // Installing again from the lockfile must not touch the bundled packages.
  async function expectReinstallIsNoop(packageDir: string, env: NodeJS.Dict<string>) {
    const { out, err } = await install(packageDir, env, []);
    expect(err).not.toContain("Saved lockfile");
    expect(out).toMatch(/Checked \d+ installs? across \d+ packages \(no changes\)/);
  }

  for (const textLockfile of [true, false]) {
    test(`(${textLockfile ? "bun.lock" : "bun.lockb"}) basic`, async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await Promise.all([
        write(
          packageJson,
          JSON.stringify({
            name: "bundled-basic",
            version: "1.1.1",
            dependencies: {
              "bundled-1": "1.0.0",
            },
          }),
        ),
      ]);

      await installSavingLockfile(packageDir, env, textLockfile);

      expect(
        await Promise.all([
          exists(join(packageDir, "node_modules", "no-deps", "package.json")),
          exists(join(packageDir, "node_modules", "bundled-1", "node_modules", "no-deps", "package.json")),
        ]),
      ).toEqual([false, true]);

      await expectReinstallIsNoop(packageDir, env);

      expect(
        await Promise.all([
          exists(join(packageDir, "node_modules", "no-deps", "package.json")),
          exists(join(packageDir, "node_modules", "bundled-1", "node_modules", "no-deps", "package.json")),
        ]),
      ).toEqual([false, true]);
    });

    test(`(${textLockfile ? "bun.lock" : "bun.lockb"}) bundledDependencies === true`, async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await Promise.all([
        write(
          packageJson,
          JSON.stringify({
            name: "bundled-true",
            version: "1.1.1",
            dependencies: {
              "bundled-true": "1.0.0",
            },
          }),
        ),
      ]);

      await installSavingLockfile(packageDir, env, textLockfile);

      async function check() {
        return Promise.all([
          exists(join(packageDir, "node_modules", "no-deps", "package.json")),
          exists(join(packageDir, "node_modules", "one-dep", "package.json")),
          exists(join(packageDir, "node_modules", "bundled-true", "node_modules", "no-deps", "package.json")),
          exists(join(packageDir, "node_modules", "bundled-true", "node_modules", "one-dep", "package.json")),
          exists(
            join(
              packageDir,
              "node_modules",
              "bundled-true",
              "node_modules",
              "one-dep",
              "node_modules",
              "no-deps",
              "package.json",
            ),
          ),
        ]);
      }

      expect(await check()).toEqual([false, false, true, true, true]);

      await expectReinstallIsNoop(packageDir, env);

      expect(await check()).toEqual([false, false, true, true, true]);
    });

    test(`(${textLockfile ? "bun.lock" : "bun.lockb"}) transitive bundled dependency collision`, async () => {
      const { packageDir, packageJson, env } = await setupTest();
      // Install a package with one bundled dependency and one regular dependency.
      // The bundled dependency has a transitive dependency of the same regular dependency,
      // but at a different version. Test that the regular dependency does not replace the
      // other version (both should exist).

      await Promise.all([
        write(
          packageJson,
          JSON.stringify({
            name: "bundled-collision",
            dependencies: {
              "bundled-transitive": "1.0.0",
              // prevent both transitive dependencies from hoisting
              "no-deps": "npm:a-dep@1.0.2",
              "one-dep": "npm:a-dep@1.0.3",
            },
          }),
        ),
      ]);

      await installSavingLockfile(packageDir, env, textLockfile);

      async function check() {
        expect(
          await Promise.all([
            file(join(packageDir, "node_modules", "no-deps", "package.json")).json(),
            file(
              join(packageDir, "node_modules", "bundled-transitive", "node_modules", "no-deps", "package.json"),
            ).json(),
            file(
              join(
                packageDir,
                "node_modules",
                "bundled-transitive",
                "node_modules",
                "one-dep",
                "node_modules",
                "no-deps",
                "package.json",
              ),
            ).json(),
            exists(join(packageDir, "node_modules", "bundled-transitive", "node_modules", "one-dep", "package.json")),
          ]),
        ).toEqual([
          { name: "a-dep", version: "1.0.2" },
          { name: "no-deps", version: "1.0.0" },
          { name: "no-deps", version: "1.0.1" },
          true,
        ]);
      }

      await check();

      await expectReinstallIsNoop(packageDir, env);

      await check();
    });

    test(`(${textLockfile ? "bun.lock" : "bun.lockb"}) bundled names from dependencies and optionalDependencies`, async () => {
      const { packageDir, packageJson, env } = await setupTest();
      // bundled-with-optional@1.0.0 has dependencies { no-deps }, optionalDependencies { a-dep, basic-1 }
      // and bundleDependencies [no-deps, a-dep, not-a-dependency]. Its tarball ships no-deps and a-dep.
      // Only basic-1 should be installed from the registry; not-a-dependency is declared in no group
      // (and does not exist in the registry), so listing it must have no effect.
      await write(
        packageJson,
        JSON.stringify({
          name: "bundled-mixed-groups",
          dependencies: {
            "bundled-with-optional": "1.0.0",
          },
        }),
      );

      await runBunInstall(env, packageDir, { saveTextLockfile: textLockfile });

      async function check() {
        expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual(["basic-1", "bundled-with-optional"]);
        const bundledNodeModules = join(packageDir, "node_modules", "bundled-with-optional", "node_modules");
        expect(
          await Promise.all([
            file(join(bundledNodeModules, "no-deps", "package.json")).json(),
            file(join(bundledNodeModules, "a-dep", "package.json")).json(),
          ]),
        ).toEqual([
          { name: "no-deps", version: "1.0.0" },
          { name: "a-dep", version: "1.0.1" },
        ]);
      }

      await check();

      let lockfile: string | undefined;
      if (textLockfile) {
        lockfile = await file(join(packageDir, "bun.lock")).text();
        expect(lockfile.replaceAll(/localhost:\d+/g, "localhost:1234")).toMatchInlineSnapshot(`
          "{
            "lockfileVersion": 2,
            "configVersion": 1,
            "workspaces": {
              "": {
                "name": "bundled-mixed-groups",
                "dependencies": {
                  "bundled-with-optional": "1.0.0",
                },
              },
            },
            "packages": {
              "basic-1": ["basic-1@1.0.0", "http://localhost:1234/basic-1/-/basic-1-1.0.0.tgz", {}, "sha512-NW5qBU1Kn7DzCjfVfnAbBBRGuQ7krbBtrnezZwOXutA9NvrCT4SI4EJMog3AGsNeK/1OygErysF8RN/FqDYunA=="],

              "bundled-with-optional": ["bundled-with-optional@1.0.0", "http://localhost:1234/bundled-with-optional/-/bundled-with-optional-1.0.0.tgz", { "dependencies": { "no-deps": "1.0.0" }, "optionalDependencies": { "a-dep": "1.0.1", "basic-1": "1.0.0" } }, "sha512-rq4Jtdsk53QE4T00/KaOP5lyv3d8Gnt4VABtara3PFos+8POKMkRIQPYCXVRRBey7K+ttzkiA5MkHhe+T19eYA=="],

              "bundled-with-optional/a-dep": ["a-dep@1.0.1", "http://localhost:1234/a-dep/-/a-dep-1.0.1.tgz", { "bundled": true }, "sha512-6nmTaPgO2U/uOODqOhbjbnaB4xHuZ+UB7AjKUA3g2dT4WRWeNxgp0dC8Db4swXSnO5/uLLUdFmUJKINNBO/3wg=="],

              "bundled-with-optional/no-deps": ["no-deps@1.0.0", "http://localhost:1234/no-deps/-/no-deps-1.0.0.tgz", { "bundled": true }, "sha512-v4w12JRjUGvfHDUP8vFDwu0gUWu04j0cv9hLb1Abf9VdaXu4XcrddYFTMVBVvmldKViGWH7jrb6xPJRF0wq6gw=="],
            }
          }
          "
        `);
      }

      // The lockfile must record the bundled edges too: a cold install from it
      // must not pull no-deps or a-dep from the registry either.
      await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
      await runBunInstall(env, packageDir, { frozenLockfile: true });

      await check();
      if (textLockfile) {
        expect(await file(join(packageDir, "bun.lock")).text()).toBe(lockfile!);
      }
    });

    test(`(${textLockfile ? "bun.lock" : "bun.lockb"}) bundled name declared in peerDependencies`, async () => {
      const { packageDir, packageJson, env } = await setupTest();
      // bundled-peer@1.0.0 has peerDependencies { no-deps } and bundleDependencies [no-deps], and its
      // tarball ships no-deps. The peer is satisfied by the bundled copy, so nothing else is installed.
      await write(
        packageJson,
        JSON.stringify({
          name: "bundled-peer-root",
          dependencies: {
            "bundled-peer": "1.0.0",
          },
        }),
      );

      await runBunInstall(env, packageDir, { saveTextLockfile: textLockfile });

      async function check() {
        expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual(["bundled-peer"]);
        expect(
          await file(
            join(packageDir, "node_modules", "bundled-peer", "node_modules", "no-deps", "package.json"),
          ).json(),
        ).toEqual({ name: "no-deps", version: "1.0.0" });
      }

      await check();

      let lockfile: string | undefined;
      if (textLockfile) {
        lockfile = await file(join(packageDir, "bun.lock")).text();
        expect(lockfile.replaceAll(/localhost:\d+/g, "localhost:1234")).toMatchInlineSnapshot(`
          "{
            "lockfileVersion": 2,
            "configVersion": 1,
            "workspaces": {
              "": {
                "name": "bundled-peer-root",
                "dependencies": {
                  "bundled-peer": "1.0.0",
                },
              },
            },
            "packages": {
              "bundled-peer": ["bundled-peer@1.0.0", "http://localhost:1234/bundled-peer/-/bundled-peer-1.0.0.tgz", { "peerDependencies": { "no-deps": "1.0.0" } }, "sha512-rmaahOTDrcPuhmBskBLcKEEfTotY+xH6bDPnQopcNlmdePtEvAbAehSpK8JQAegpBir4omjiFqBy1LFqXQBfgA=="],

              "bundled-peer/no-deps": ["no-deps@1.0.0", "http://localhost:1234/no-deps/-/no-deps-1.0.0.tgz", { "bundled": true }, "sha512-v4w12JRjUGvfHDUP8vFDwu0gUWu04j0cv9hLb1Abf9VdaXu4XcrddYFTMVBVvmldKViGWH7jrb6xPJRF0wq6gw=="],
            }
          }
          "
        `);
      }

      await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
      await runBunInstall(env, packageDir, { frozenLockfile: true });

      await check();
      if (textLockfile) {
        expect(await file(join(packageDir, "bun.lock")).text()).toBe(lockfile!);
      }
    });

    // A package that a tarball ships takes its slot in the install tree, like it does in the saved tree. Each project
    // aliases a name at the root, so the real package nests under the host.
    const manifestAt = (...path: string[]) => file(join(...path, "package.json")).json();

    test(`(${textLockfile ? "bun.lock" : "bun.lockb"}) bundled copy keeps a nested dependency from hoisting above it`, async () => {
      const { packageDir, packageJson, env } = await setupTest();
      // `bundled-transitive` bundles `no-deps@1.0.0` and depends on `one-dep@1.0.0`, which depends
      // on `no-deps@1.0.1`. That one must not hoist to the root: from `one-dep` under the host the
      // bundled `no-deps@1.0.0` would shadow it (#43351).
      await write(
        packageJson,
        JSON.stringify({
          name: "bundled-shadow",
          dependencies: { "bundled-transitive": "1.0.0", "one-dep": "npm:no-deps@2.0.0" },
        }),
      );
      await installSavingLockfile(packageDir, env, textLockfile);

      async function check() {
        const host = join(packageDir, "node_modules", "bundled-transitive", "node_modules");
        expect(
          await Promise.all([
            manifestAt(packageDir, "node_modules", "one-dep"),
            manifestAt(host, "no-deps"),
            manifestAt(host, "one-dep"),
            manifestAt(host, "one-dep", "node_modules", "no-deps"),
            exists(join(packageDir, "node_modules", "no-deps")),
          ]),
        ).toEqual([
          { name: "no-deps", version: "2.0.0" },
          { name: "no-deps", version: "1.0.0" },
          { name: "one-dep", version: "1.0.0", dependencies: { "no-deps": "1.0.1" } },
          { name: "no-deps", version: "1.0.1" },
          false,
        ]);
      }
      await check();
      await expectReinstallIsNoop(packageDir, env);
      await check();
    });

    test(`(${textLockfile ? "bun.lock" : "bun.lockb"}) folders a bundle ships next to it keep a nested dependency from hoisting`, async () => {
      const { packageDir, packageJson, env } = await setupTest();
      // `bundled-shipped-host` bundles `bundled-shipped-inner`, which depends on `no-deps@1.0.0`.
      // The tarball ships `no-deps@1.0.0` flattened next to the bundled package, as `npm pack`
      // does. `one-dep@1.0.0` nests under the host and needs `no-deps@1.0.1`: its own copy below
      // itself. Nothing is installed under the shipped folders.
      await write(
        packageJson,
        JSON.stringify({
          name: "bundled-shipped",
          dependencies: { "bundled-shipped-host": "1.0.0", "one-dep": "npm:no-deps@2.0.0" },
        }),
      );
      await installSavingLockfile(packageDir, env, textLockfile);

      async function check() {
        const host = join(packageDir, "node_modules", "bundled-shipped-host", "node_modules");
        expect(
          await Promise.all([
            manifestAt(packageDir, "node_modules", "one-dep"),
            exists(join(packageDir, "node_modules", "no-deps")),
            exists(join(host, "bundled-shipped-inner", "node_modules")),
            manifestAt(host, "no-deps"),
            manifestAt(host, "one-dep", "node_modules", "no-deps"),
          ]),
        ).toEqual([
          { name: "no-deps", version: "2.0.0" },
          false,
          false,
          { name: "no-deps", version: "1.0.0" },
          { name: "no-deps", version: "1.0.1" },
        ]);
      }
      await check();
      await expectReinstallIsNoop(packageDir, env);
      await check();
    });

    test(`(${textLockfile ? "bun.lock" : "bun.lockb"}) a dependency bun installs does not resolve through a folder a bundle ships`, async () => {
      const { packageDir, packageJson, env } = await setupTest();
      // `bundled-nested-host` bundles `bundled-shipped-inner` and nests the bundle's
      // `no-deps@1.0.0` under it in the tarball. `bundled-shipped-sibling@1.0.0` nests under the
      // host and needs the same `no-deps@1.0.0`. The lockfile gives both edges one package, but
      // the sibling gets a copy bun installs, not the one the tarball may have put next to it.
      await write(
        packageJson,
        JSON.stringify({
          name: "bundled-nested",
          dependencies: { "bundled-nested-host": "1.0.0", "bundled-shipped-sibling": "npm:no-deps@2.0.0" },
        }),
      );
      await installSavingLockfile(packageDir, env, textLockfile);

      async function check() {
        const host = join(packageDir, "node_modules", "bundled-nested-host", "node_modules");
        expect(
          await Promise.all([
            exists(join(packageDir, "node_modules", "no-deps")),
            exists(join(host, "no-deps")),
            manifestAt(host, "bundled-shipped-inner", "node_modules", "no-deps"),
            manifestAt(host, "bundled-shipped-sibling", "node_modules", "no-deps"),
          ]),
        ).toEqual([false, false, { name: "no-deps", version: "1.0.0" }, { name: "no-deps", version: "1.0.0" }]);
      }
      await check();
      await expectReinstallIsNoop(packageDir, env);
      await check();
    });

    test(`(${textLockfile ? "bun.lock" : "bun.lockb"}) a peer under a bundling host shares the bundled copy`, async () => {
      const { packageDir, packageJson, env } = await setupTest();
      // `bundled-peer-host` bundles `no-deps@1.0.0` and depends on `bundled-peer-plugin`, which has a peer dependency
      // on `no-deps`. The plugin nests under the host and loads the host's bundled copy. It gets no copy of its own,
      // and nothing is installed at the root.
      await write(
        packageJson,
        JSON.stringify({
          name: "bundled-peer",
          dependencies: { "bundled-peer-host": "1.0.0", "bundled-peer-plugin": "npm:no-deps@2.0.0" },
        }),
      );
      await installSavingLockfile(packageDir, env, textLockfile);

      async function check() {
        const host = join(packageDir, "node_modules", "bundled-peer-host", "node_modules");
        expect(
          await Promise.all([
            exists(join(packageDir, "node_modules", "no-deps")),
            exists(join(host, "bundled-peer-plugin", "package.json")),
            exists(join(host, "bundled-peer-plugin", "node_modules")),
            manifestAt(host, "no-deps"),
          ]),
        ).toEqual([false, true, false, { name: "no-deps", version: "1.0.0" }]);
      }
      await check();
      await expectReinstallIsNoop(packageDir, env);
      await check();
    });

    test(`(${textLockfile ? "bun.lock" : "bun.lockb"}) git dependencies`, async () => {
      const { packageDir, packageJson, env: baseEnv } = await setupTest();
      const files = (bundledDependencies: true | string[]) => ({
        "package.json": JSON.stringify({
          name: "bundled-install-test",
          dependencies: { "no-deps": "1.0.0" },
          bundledDependencies,
        }),
        "node_modules/no-deps/package.json": JSON.stringify({ name: "no-deps", version: "1.0.0", bundled: true }),
      });
      const tarball = await githubTarball("owner-bundled-install-test-7824752", files(["no-deps"]));
      using github = Bun.serve({
        port: 0,
        routes: { "/repos/owner/bundled-install-test/tarball/7824752": () => new Response(tarball) },
      });
      using repository = await hostedGitRepository(["https://github.com/owner/bundled-install-test"], files(true));
      const gitConfig = Object.entries(repository.env).filter(([key]) => key.startsWith("GIT_"));
      const env = { ...baseEnv, ...Object.fromEntries(gitConfig), GITHUB_API_URL: github.url.origin };
      await write(
        packageJson,
        JSON.stringify({
          name: "bundled-git",
          dependencies: {
            "install-test1": "owner/bundled-install-test#7824752",
            "install-test2": `git+ssh://git@github.com/owner/bundled-install-test#${repository.sha.slice(0, 7)}`,
          },
        }),
      );

      await installSavingLockfile(packageDir, env, textLockfile);

      async function check() {
        const bundled = { name: "no-deps", version: "1.0.0", bundled: true };
        expect(
          await Promise.all([
            exists(join(packageDir, "node_modules", "no-deps", "package.json")),
            file(join(packageDir, "node_modules", "install-test1", "node_modules", "no-deps", "package.json")).json(),
            file(join(packageDir, "node_modules", "install-test2", "node_modules", "no-deps", "package.json")).json(),
          ]),
        ).toEqual([false, bundled, bundled]);
      }

      await check();

      await expectReinstallIsNoop(packageDir, env);

      await check();
    });

    test(`(${textLockfile ? "bun.lock" : "bun.lockb"}) workspace dependencies bundle correctly`, async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await Promise.all([
        write(
          packageJson,
          JSON.stringify({
            name: "bundled-workspace",
            workspaces: ["packages/*"],
          }),
        ),
        write(
          join(packageDir, "packages", "pkg-one-one-one", "package.json"),
          JSON.stringify({
            name: "pkg-one-one-one",
            dependencies: {
              "no-deps": "1.0.0",
              "bundled-1": "1.0.0",
            },
            bundledDependencies: ["no-deps"],
          }),
        ),
      ]);

      await installSavingLockfile(packageDir, env, textLockfile);

      async function check() {
        expect(
          await Promise.all([
            exists(join(packageDir, "node_modules", "no-deps", "package.json")),
            exists(join(packageDir, "packages", "pkg-one-one-one", "node_modules", "no-deps", "package.json")),
            exists(join(packageDir, "node_modules", "bundled-1", "node_modules", "no-deps", "package.json")),
          ]),
        ).toEqual([true, false, true]);
      }

      await check();

      await expectReinstallIsNoop(packageDir, env);

      await check();
    });
  }

  // bundled-file@1.0.0 depends on "bundled-file-dep" through a `file:` spec and
  // bundles it. The tarball ships the bundled copy in its node_modules. The
  // install from bun.lock must keep treating the dependency as bundled and must
  // not replace the bundled copy with symlinks.
  test("(bun.lock) file: dependency stays bundled when installing from the lockfile", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(
      packageJson,
      JSON.stringify({
        name: "bundled-file-root",
        dependencies: {
          "bundled-file": "1.0.0",
        },
      }),
    );

    const bundledDepDir = join(packageDir, "node_modules", "bundled-file", "node_modules", "bundled-file-dep");

    async function check() {
      const [pkgJsonStat, indexStat] = await Promise.all([
        lstat(join(bundledDepDir, "package.json")),
        lstat(join(bundledDepDir, "index.js")),
      ]);
      expect([pkgJsonStat.isFile(), indexStat.isFile()]).toEqual([true, true]);

      await using proc = spawn({
        cmd: [bunExe(), "-e", `console.log(require("bundled-file"))`],
        cwd: packageDir,
        stdout: "pipe",
        stderr: "pipe",
        env,
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(stdout).toBe("bundled-file-dep\n");
      expect(exitCode).toBe(0);
    }

    let { out } = await runBunInstall(env, packageDir, { saveTextLockfile: true });
    expect(out).toContain("1 package installed");
    await check();

    const lockfile = await file(join(packageDir, "bun.lock")).text();
    expect(lockfile).toContain(
      `"bundled-file/bundled-file-dep": ["bundled-file-dep@file:vendor/bundled-file-dep", { "bundled": true }],`,
    );

    await rm(join(packageDir, "node_modules"), { recursive: true, force: true });

    ({ out } = await runBunInstall(env, packageDir, { frozenLockfile: true }));
    expect(out).toContain("1 package installed");
    await check();
  });

  // bundled-file@2.0.0 ships node_modules/bundled-file-dep in its tarball but
  // does not bundle it. The install links the `file:` dependency over those
  // files, which become hard links of the vendor copy.
  test("file: dependency links over files the tarball already shipped", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(
      packageJson,
      JSON.stringify({
        name: "unbundled-file-root",
        dependencies: {
          "bundled-file": "2.0.0",
        },
      }),
    );

    const { out } = await runBunInstall(env, packageDir, { saveTextLockfile: true });
    expect(out).toContain("2 packages installed");

    const depDir = join(packageDir, "node_modules", "bundled-file", "node_modules", "bundled-file-dep");
    const vendorDir = join(packageDir, "node_modules", "bundled-file", "vendor", "bundled-file-dep");
    for (const name of ["package.json", "index.js"]) {
      const [installed, vendored] = await Promise.all([lstat(join(depDir, name)), lstat(join(vendorDir, name))]);
      expect({ name, isFile: installed.isFile(), ino: installed.ino }).toEqual({
        name,
        isFile: true,
        ino: vendored.ino,
      });
    }

    await using proc = spawn({
      cmd: [bunExe(), "-e", `console.log(require("bundled-file"))`],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env,
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("bundled-file-dep\n");
    expect(exitCode).toBe(0);
  });

  // bun placed these folders for host@1.0.0, which bundles nothing. The tarball of host@2.0.0 ships them.
  test.each([
    ["its only dependency", {}],
    ["one of its dependencies", { "no-deps": "1.0.0" }],
  ])("an upgrade to a version that bundles %s keeps what the tarball ships", async (_, more) => {
    const { packageDir, packageJson, env } = await setupTest();
    const shipped = ["one-dep", "one-dep/node_modules/no-deps"];
    const host = { name: "host", dependencies: { "one-dep": "1.0.0", ...more } };
    await Promise.all([
      Bun.Archive.write(
        join(packageDir, "host-1.0.0.tgz"),
        { "package/package.json": JSON.stringify({ ...host, version: "1.0.0" }) },
        { compress: "gzip" },
      ),
      Bun.Archive.write(
        join(packageDir, "host-2.0.0.tgz"),
        {
          "package/package.json": JSON.stringify({ ...host, version: "2.0.0", bundleDependencies: ["one-dep"] }),
          [`package/node_modules/${shipped[0]}/package.json`]: `{ "name": "one-dep", "version": "1.0.0-shipped" }`,
          [`package/node_modules/${shipped[1]}/package.json`]: `{ "name": "no-deps", "version": "1.0.1-shipped" }`,
        },
        { compress: "gzip" },
      ),
    ]);
    // The root has other packages under both names, so the host's own are nested below it.
    const installHost = async (version: string) => {
      await write(
        packageJson,
        JSON.stringify({
          name: "bundled-upgrade",
          dependencies: { host: `file:host-${version}.tgz`, "one-dep": "npm:no-deps@2.0.0", "no-deps": "2.0.0" },
        }),
      );
      await install(packageDir, env, []);
      return Promise.all(
        shipped.map(path =>
          file(join(packageDir, "node_modules", "host", "node_modules", path, "package.json"))
            .json()
            .then(
              json => json.version,
              () => "missing",
            ),
        ),
      );
    };
    expect(await installHost("1.0.0")).toEqual(["1.0.0", "1.0.1"]);
    expect(await installHost("2.0.0")).toEqual(["1.0.0-shipped", "1.0.1-shipped"]);
  });

  // Each command puts host@2.0.0, which ships "inner", where host@1.0.0 and the "inner" bun gave it were.
  test.each([
    [["add", "host@2.0.0"], { host: "1.0.0" }, {}],
    [["update", "--latest"], { host: "^1.0.0" }, {}],
    [["add", "host@2.0.0"], {}, { host: "1.0.0" }],
    [["remove", "host"], { host: "1.0.0" }, { host: "2.0.0" }],
  ])("bun %j with %j in the root and %j in a member keeps what the tarball ships", async (command, root, member) => {
    const published = [
      { name: "inner", version: "1.0.0" },
      { name: "inner", version: "2.0.0" },
      { name: "host", version: "1.0.0", dependencies: { inner: "^1.0.0" } },
      { name: "host", version: "2.0.0", dependencies: { inner: "^1.0.0" }, bundleDependencies: ["inner"] },
    ];
    const tarballs = new Map<string, Uint8Array>();
    for (const json of published) {
      const files: Record<string, string> = { "package/package.json": JSON.stringify(json) };
      if (json.bundleDependencies) files["package/node_modules/inner/package.json"] = JSON.stringify(published[0]);
      tarballs.set(`/${json.name}-${json.version}.tgz`, await new Bun.Archive(files, { compress: "gzip" }).bytes());
    }
    using server = Bun.serve({
      port: 0,
      fetch(request) {
        const { origin, pathname } = new URL(request.url);
        const tarball = tarballs.get(pathname);
        if (tarball) return new Response(tarball);
        const versions = published.filter(json => `/${json.name}` === pathname);
        return Response.json({
          name: pathname.slice(1),
          "dist-tags": { latest: versions.at(-1)!.version },
          versions: Object.fromEntries(
            versions.map(json => [
              json.version,
              { ...json, dist: { tarball: `${origin}/${json.name}-${json.version}.tgz` } },
            ]),
          ),
        });
      },
    });
    const { packageDir, packageJson, env } = await setupTest();
    await Promise.all([
      write(join(packageDir, "bunfig.toml"), `[install]\nregistry = "${server.url}"\nlinker = "hoisted"\n`),
      // The root's own "inner" keeps the one of the host nested below the host.
      write(
        packageJson,
        JSON.stringify({ name: "root", workspaces: ["m"], dependencies: { inner: "2.0.0", ...root } }),
      ),
      write(join(packageDir, "m", "package.json"), JSON.stringify({ name: "m", dependencies: member })),
    ]);
    const run = async (...args: string[]) => {
      await using proc = spawn({ cmd: [bunExe(), ...args], cwd: packageDir, env, stdout: "ignore", stderr: "pipe" });
      const [err, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
      expect(err).not.toContain("error:");
      expect(exitCode).toBe(0);
      return Promise.all(
        ["host", "host/node_modules/inner"].map(path =>
          file(join(packageDir, "node_modules", path, "package.json"))
            .json()
            .then(
              json => json.version,
              () => "missing",
            ),
        ),
      );
    };
    expect(await run("install")).toEqual(["1.0.0", "1.0.0"]);
    expect(await run(...command)).toEqual(["2.0.0", "1.0.0"]);
  });
});

// A fresh resolve starts to download tarballs before the install phase runs.
// It must ask for the tarballs that an install from its lockfile asks for, and
// for no others. The installers place nothing below a bundled dependency, a
// package for another platform, or a group that --production or --omit turns off.
describe.concurrent("tarballs of a fresh resolve", () => {
  const packages: Record<string, object> = {
    // The tarball of outer ships bd and tr in its node_modules.
    "outer": { dependencies: { bd: "1.0.0" }, bundleDependencies: ["bd"] },
    "bd": { dependencies: { tr: "1.0.0" } },
    // No CI machine has this cpu.
    "uses-native": { optionalDependencies: { "native-wasm": "1.0.0" } },
    "native-wasm": { cpu: ["wasm32"], dependencies: { tr: "1.0.0" } },
    "tool": { dependencies: { tr: "1.0.0" } },
    "uses-tr": { dependencies: { tr: "1.0.0" } },
    "tr": {},
    "leaf": {},
  };
  const packageJsonOf = (name: string) => JSON.stringify({ name, version: "1.0.0", ...packages[name] });
  const files: Record<string, Record<string, string>> = {
    "outer": {
      "index.js": `module.exports = require("bd");`,
      "node_modules/bd/package.json": packageJsonOf("bd"),
      "node_modules/bd/index.js": `module.exports = "bundled bd, " + require("tr");`,
      "node_modules/tr/package.json": packageJsonOf("tr"),
      "node_modules/tr/index.js": `module.exports = "bundled tr";`,
    },
    "bd": { "index.js": `module.exports = "registry bd, " + require("tr");\n` },
    "tr": { "index.js": `module.exports = "registry tr";\n` },
    "uses-tr": { "index.js": `module.exports = require("tr");` },
  };
  const tarballs: Record<string, Uint8Array> = {};

  beforeAll(async () => {
    for (const name of Object.keys(packages)) {
      const archive: Record<string, string> = { "package/package.json": packageJsonOf(name) };
      for (const [path, contents] of Object.entries(files[name] ?? {})) archive[`package/${path}`] = contents;
      tarballs[name] = await new Bun.Archive(archive, { compress: "gzip" }).bytes();
    }
  });

  type Requests = { tarballs: string[]; manifests: Set<string> };

  /** Serves the packages above and records what it is asked for. `holdManifest` can delay a manifest. */
  function serveRegistry(requests: Requests, holdManifest: (name: string) => Promise<void> | void = () => {}) {
    return Bun.serve({
      port: 0,
      async fetch(request) {
        const { origin, pathname } = new URL(request.url);
        const tarballOf = pathname.match(/^\/(.+)-1\.0\.0\.tgz$/)?.[1];
        const name = tarballOf ?? pathname.slice(1);
        if (!(name in packages)) return new Response("not found", { status: 404 });
        if (tarballOf) {
          requests.tarballs.push(name);
          return new Response(tarballs[name]);
        }
        requests.manifests.add(name);
        await holdManifest(name);
        const integrity = "sha512-" + new Bun.CryptoHasher("sha512").update(tarballs[name]).digest("base64");
        return Response.json({
          name,
          "dist-tags": { latest: "1.0.0" },
          versions: {
            "1.0.0": {
              name,
              version: "1.0.0",
              ...packages[name],
              dist: { tarball: `${origin}/${name}-1.0.0.tgz`, integrity },
            },
          },
        });
      },
    });
  }

  function envFor(cwd: string) {
    const tmp = join(cwd, ".bun-tmp");
    return { ...bunEnv, BUN_INSTALL_CACHE_DIR: join(cwd, ".bun-cache"), BUN_TMPDIR: tmp, TMPDIR: tmp, TEMP: tmp };
  }

  type Project = {
    manifest: object;
    files?: Record<string, string>;
    args?: string[];
    /** The tarballs that the installers need, sorted. */
    tarballs: string[];
    /** What `require(name)` returns from the root after the install. */
    requires?: Record<string, string>;
    /** Hold the manifest of `uses-tr` until the other dependency has asked for the manifest of `tr`, so that one resolves tr@1.0.0 first. */
    usesTrResolvesLast?: boolean;
  };

  /**
   * Installs the project three times. A fresh resolve with a cold cache takes
   * its manifests from the registry. A fresh resolve that finds the manifests
   * in the cache resolves before anything else can finish, a patch hash for
   * one. The last install reads the lockfile, with a cold cache (--production
   * saves no lockfile and resolves again).
   */
  async function installEachWay(linker: string, project: Project) {
    const trRequested = Promise.withResolvers<void>();
    const requests: Requests = { tarballs: [], manifests: new Set() };
    await using registry = serveRegistry(requests, name => {
      if (name === "tr") trRequested.resolve();
      if (name === "uses-tr" && project.usesTrResolvesLast) return trRequested.promise;
    });
    using dir = tempDir("fresh-resolve-tarballs", {
      ...project.files,
      "package.json": JSON.stringify({ name: "foo", ...project.manifest }),
      "bunfig.toml": Bun.TOML.stringify({ install: { registry: registry.url.href, linker } }),
    });
    const cwd = String(dir);
    const cache = join(cwd, ".bun-cache");

    const asked: Record<string, string[]> = {};
    for (const phase of ["fresh resolve", "fresh resolve, manifests in the cache", "from the lockfile"]) {
      await rm(join(cwd, "node_modules"), { recursive: true, force: true });
      if (phase === "fresh resolve, manifests in the cache") {
        // bun install does not wait for the manifest cache writes before it exits.
        const deadline = Date.now() + 5_000;
        let entries = await readdirSorted(cache);
        while (
          entries.filter(entry => entry.endsWith(".npm")).length < requests.manifests.size &&
          Date.now() < deadline
        ) {
          await Bun.sleep(10);
          entries = await readdirSorted(cache);
        }
        await Promise.all([
          rm(join(cwd, "bun.lock"), { force: true }),
          ...entries.filter(entry => !entry.endsWith(".npm")).map(entry => rm(join(cache, entry), { recursive: true })),
        ]);
      } else {
        await rm(cache, { recursive: true, force: true });
      }
      requests.tarballs.length = 0;
      await using proc = spawn({
        cmd: [bunExe(), "install", ...(project.args ?? [])],
        cwd,
        stdout: "pipe",
        stderr: "pipe",
        env: envFor(cwd),
      });
      const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
      expect(stderr).not.toContain("error:");
      expect(exitCode).toBe(0);
      asked[phase] = requests.tarballs.toSorted();
    }
    expect(asked).toEqual({
      "fresh resolve": project.tarballs,
      "fresh resolve, manifests in the cache": project.tarballs,
      "from the lockfile": project.tarballs,
    });

    const names = Object.keys(project.requires ?? {});
    if (names.length === 0) return;
    await using proc = spawn({
      cmd: [bunExe(), "-p", `JSON.stringify([${names.map(name => `require(${JSON.stringify(name)})`).join(", ")}])`],
      cwd,
      stdout: "pipe",
      stderr: "pipe",
      env: envFor(cwd),
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual(Object.values(project.requires!));
    expect(exitCode).toBe(0);
  }

  /** A patch for the index.js that the registry copy of `name` has. */
  const patchOf = (name: string) => `diff --git a/index.js b/index.js
index 0000000..1111111 100644
--- a/index.js
+++ b/index.js
@@ -1 +1 @@
-${files[name]["index.js"]}+${files[name]["index.js"].replace("registry", "patched")}`;

  const projects: Record<string, Project> = {
    "below a bundled dependency": {
      manifest: { dependencies: { outer: "1.0.0" } },
      tarballs: ["outer"],
      requires: { outer: "bundled bd, bundled tr" },
    },
    "below a package for another platform": {
      manifest: { dependencies: { "uses-native": "1.0.0" } },
      tarballs: ["uses-native"],
    },
    "below a devDependency with --production": {
      manifest: { dependencies: { leaf: "1.0.0" }, devDependencies: { tool: "1.0.0" } },
      args: ["--production"],
      tarballs: ["leaf"],
    },
    "below a devDependency with --omit=dev": {
      manifest: { dependencies: { leaf: "1.0.0" }, devDependencies: { tool: "1.0.0" } },
      args: ["--omit=dev"],
      tarballs: ["leaf"],
    },
    "below an optionalDependency with --omit=optional": {
      manifest: { dependencies: { leaf: "1.0.0" }, optionalDependencies: { tool: "1.0.0" } },
      args: ["--omit=optional"],
      tarballs: ["leaf"],
    },
    "below a peerDependency with --omit=peer": {
      manifest: { dependencies: { leaf: "1.0.0" }, peerDependencies: { tool: "1.0.0" } },
      args: ["--omit=peer"],
      tarballs: ["leaf"],
    },
    // The install phase downloads a package that was first resolved below a
    // dependency the installers do not place, when another dependency needs it.
    "first below a bundled dependency, then needed": {
      manifest: { dependencies: { outer: "1.0.0", "uses-tr": "1.0.0" } },
      tarballs: ["outer", "tr", "uses-tr"],
      requires: { outer: "bundled bd, bundled tr", "uses-tr": "registry tr" },
      usesTrResolvesLast: true,
    },
    "first below a package for another platform, then needed": {
      manifest: { dependencies: { "uses-native": "1.0.0", "uses-tr": "1.0.0" } },
      tarballs: ["tr", "uses-native", "uses-tr"],
      requires: { "uses-tr": "registry tr" },
      usesTrResolvesLast: true,
    },
    "first below a devDependency with --production, then needed": {
      manifest: { dependencies: { "uses-tr": "1.0.0" }, devDependencies: { tool: "1.0.0" } },
      args: ["--production"],
      tarballs: ["tr", "uses-tr"],
      requires: { "uses-tr": "registry tr" },
      usesTrResolvesLast: true,
    },
    // A package with a patch takes other arms of the resolve: it waits for
    // the hash of the patch, then it downloads.
    "with a patch, below a bundled dependency": {
      manifest: { dependencies: { outer: "1.0.0" }, patchedDependencies: { "bd@1.0.0": "patches/bd.patch" } },
      files: { "patches/bd.patch": patchOf("bd") },
      tarballs: ["outer"],
      requires: { outer: "bundled bd, bundled tr" },
    },
    "with a patch, first below a bundled dependency, then needed": {
      manifest: {
        dependencies: { outer: "1.0.0", "uses-tr": "1.0.0" },
        patchedDependencies: { "tr@1.0.0": "patches/tr.patch" },
      },
      files: { "patches/tr.patch": patchOf("tr") },
      tarballs: ["outer", "tr", "uses-tr"],
      requires: { outer: "bundled bd, bundled tr", "uses-tr": "patched tr" },
      usesTrResolvesLast: true,
    },
  };

  for (const linker of ["hoisted", "isolated"]) {
    for (const [name, project] of Object.entries(projects)) {
      test(`(${linker}) ${name}`, () => installEachWay(linker, project));
    }
  }

  // The runtime has no install phase. With --install=force it loads every
  // package from the cache, a bundled dependency too.
  test("the runtime auto-install downloads a bundled dependency", async () => {
    const requests: Requests = { tarballs: [], manifests: new Set() };
    await using registry = serveRegistry(requests);
    using dir = tempDir("fresh-resolve-tarballs", {
      "bunfig.toml": Bun.TOML.stringify({ install: { registry: registry.url.href } }),
    });

    await using proc = spawn({
      cmd: [bunExe(), "--install=force", "-p", `require("outer@1.0.0")`],
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
      env: envFor(String(dir)),
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("registry bd, registry tr\n");
    expect(requests.tarballs.toSorted()).toEqual(["bd", "outer", "tr"]);
    expect(exitCode).toBe(0);
  });
});

describe.concurrent("optionalDependencies", () => {
  for (const optional of [true, false]) {
    test(`exit code is ${optional ? 0 : 1} when ${optional ? "optional" : ""} dependency tarball is missing`, async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await write(
        packageJson,
        JSON.stringify({
          name: "foo",
          [optional ? "optionalDependencies" : "dependencies"]: {
            "missing-tarball": "1.0.0",
            "uses-what-bin": "1.0.0",
          },
          "trustedDependencies": ["uses-what-bin"],
        }),
      );

      const { exited, err } = await runBunInstall(env, packageDir, {
        [optional ? "allowWarnings" : "allowErrors"]: true,
        expectedExitCode: optional ? 0 : 1,
        savesLockfile: false,
      });
      expect(err).toContain(
        `${optional ? "warn" : "error"}: GET http://localhost:${port}/missing-tarball/-/missing-tarball-1.0.0.tgz - `,
      );
      expect(await exited).toBe(optional ? 0 : 1);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
      expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual([".bin", "uses-what-bin", "what-bin"]);
      expect(await exists(join(packageDir, "node_modules", "uses-what-bin", "what-bin.txt"))).toBeTrue();
    });
  }

  for (const rootOptional of [true, false]) {
    test(`exit code is 0 when ${rootOptional ? "root" : ""} optional dependency does not exist in registry`, async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await write(
        packageJson,
        JSON.stringify({
          name: "foo",
          [rootOptional ? "optionalDependencies" : "dependencies"]: {
            [rootOptional ? "this-package-does-not-exist-in-the-registry" : "has-missing-optional-dep"]: "||",
          },
        }),
      );

      const { err } = await runBunInstall(env, packageDir, {
        allowWarnings: true,
        savesLockfile: !rootOptional,
      });
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

      expect(err).toMatch(`warn: GET http://localhost:${port}/this-package-does-not-exist-in-the-registry - 404`);
    });
  }
  test("should not install optional deps if false in bunfig", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      join(packageDir, "bunfig.toml"),
      Bun.TOML.stringify({
        install: {
          cache: join(packageDir, ".bun-cache"),
          optional: false,
          registry: `http://localhost:${port}/`,
        },
      }),
    );
    await writeFile(
      packageJson,
      JSON.stringify(
        {
          name: "publish-pkg-deps",
          version: "1.1.1",
          dependencies: {
            "no-deps": "1.0.0",
          },
          optionalDependencies: {
            "basic-1": "1.0.0",
          },
        },
        null,
        2,
      ),
    );

    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install", "--linker=hoisted"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    const err = await stderr.text();
    const out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      expect.stringContaining("+ no-deps@1.0.0"),
      "",
      "1 package installed",
    ]);
    expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual(["no-deps"]);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
  });

  test("lifecycle scripts failures from transitive dependencies are ignored", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    // Dependency with a transitive optional dependency that fails during its preinstall script.
    await write(
      packageJson,
      JSON.stringify({
        name: "foo",
        version: "2.2.2",
        dependencies: {
          "optional-lifecycle-fail": "1.1.1",
        },
        trustedDependencies: ["lifecycle-fail"],
      }),
    );

    const { err, exited } = await runBunInstall(env, packageDir);
    expect(err).not.toContain("error:");
    expect(err).not.toContain("warn:");
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(
      await Promise.all([
        exists(join(packageDir, "node_modules", "optional-lifecycle-fail", "package.json")),
        exists(join(packageDir, "node_modules", "lifecycle-fail", "package.json")),
      ]),
    ).toEqual([true, false]);
  });
});

test.serial("it should ignore peerDependencies within workspaces", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  await Promise.all([
    write(
      packageJson,
      JSON.stringify({
        name: "foo",
        workspaces: ["packages/baz"],
        peerDependencies: {
          "no-deps": ">=1.0.0",
        },
      }),
    ),
    write(
      join(packageDir, "packages", "baz", "package.json"),
      JSON.stringify({
        name: "Baz",
        peerDependencies: {
          "a-dep": ">=1.0.1",
        },
      }),
    ),
    write(join(packageDir, ".npmrc"), `omit=peer`),
  ]);

  const { exited } = spawn({
    cmd: [bunExe(), "install", "--save-text-lockfile"],
    cwd: packageDir,
    env,
  });

  expect(await exited).toBe(0);

  expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual(["Baz"]);
  expect(
    (await file(join(packageDir, "bun.lock")).text()).replaceAll(/localhost:\d+/g, "localhost:1234"),
  ).toMatchSnapshot();

  // installing with them enabled works
  await rm(join(packageDir, ".npmrc"));
  await runBunInstall(env, packageDir, { savesLockfile: false });

  expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual(["Baz", "a-dep", "no-deps"]);
});

test.concurrent("disabled dev/peer/optional dependencies are still included in the lockfile", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  await write(
    packageJson,
    JSON.stringify({
      name: "foo",
      devDependencies: {
        "no-deps": "1.0.0",
      },
      peerDependencies: {
        "a-dep": "1.0.1",
      },
      optionalDependencies: {
        "basic-1": "1.0.0",
      },
    }),
  );

  let { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install", "--save-text-lockfile", "--omit=dev", "--omit=peer", "--omit=optional"],
    cwd: packageDir,
    stdout: "pipe",
    stderr: "pipe",
    env,
  });

  let [out, err, exitCode] = await Promise.all([stdout.text(), stderr.text(), exited]);
  expect(err).toContain("Saved lockfile");
  expect(err).not.toContain("error:");
  // nothing to install, so there is no summary
  expect(out.split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    expect.stringMatching(/^\[[0-9.]+m?s\] done$/),
    "",
  ]);
  expect(exitCode).toBe(0);

  expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual([]);

  const lockfile = (await file(join(packageDir, "bun.lock")).text()).replaceAll(/localhost:\d+/g, "localhost:1234");
  expect(lockfile).toContain('"no-deps": ["no-deps@1.0.0",');
  expect(lockfile).toContain('"a-dep": ["a-dep@1.0.1",');
  expect(lockfile).toContain('"basic-1": ["basic-1@1.0.0",');

  // the same lockfile resolves everything once the dependency groups are enabled again
  ({ stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stderr: "pipe",
    env,
  }));

  [out, err, exitCode] = await Promise.all([stdout.text(), stderr.text(), exited]);
  expect(err).not.toContain("Saved lockfile");
  expect(err).not.toContain("error:");
  // the summary follows the lockfile's order: devDependencies, optionalDependencies, peerDependencies
  expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    "+ no-deps@1.0.0",
    "+ basic-1@1.0.0",
    "+ a-dep@1.0.1",
    "",
    "3 packages installed",
  ]);
  expect(exitCode).toBe(0);

  expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual(["a-dep", "basic-1", "no-deps"]);
  expect((await file(join(packageDir, "bun.lock")).text()).replaceAll(/localhost:\d+/g, "localhost:1234")).toBe(
    lockfile,
  );
});

test.concurrent("tarball override does not crash", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  await write(
    packageJson,
    JSON.stringify({
      name: "foo",
      dependencies: {
        "two-range-deps": "||",
      },
      overrides: {
        "no-deps": `http://localhost:${port}/no-deps/-/no-deps-2.0.0.tgz`,
      },
    }),
  );

  await runBunInstall(env, packageDir);

  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

  expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toMatchObject({
    name: "no-deps",
    version: "2.0.0",
  });
});

describe.concurrent.each(["--production", "without --production"])("%s", flag => {
  const prod = flag === "--production";
  const order = ["devDependencies", "dependencies"];
  // const stdio = process.versions.bun.includes("debug") ? "inherit" : "ignore";
  const stdio = "ignore";

  if (prod) {
    test("modifying package.json with --production should not save lockfile", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "bin-change-dir": "1.0.0",
          },
          devDependencies: {
            "bin-change-dir": "1.0.1",
            "basic-1": "1.0.0",
          },
        }),
      );

      var { exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: stdio,
        stdin: stdio,
        stderr: stdio,
        env,
      });

      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

      const initialHash = Bun.hash(await file(join(packageDir, "bun.lockb")).arrayBuffer());

      expect(await file(join(packageDir, "node_modules", "bin-change-dir", "package.json")).json()).toMatchObject({
        name: "bin-change-dir",
        version: "1.0.1",
      });

      var { exited } = spawn({
        cmd: [bunExe(), "install", "--production"],
        cwd: packageDir,
        stdout: stdio,
        stdin: stdio,
        stderr: stdio,
        env,
      });

      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

      expect(await file(join(packageDir, "node_modules", "bin-change-dir", "package.json")).json()).toMatchObject({
        name: "bin-change-dir",
        version: "1.0.0",
      });

      var { exited } = spawn({
        cmd: [bunExe(), "install", "--production", "bin-change-dir@1.0.1"],
        cwd: packageDir,
        stdout: stdio,
        stdin: stdio,
        stderr: stdio,
        env,
      });

      expect(await exited).toBe(1);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

      // We should not have saved bun.lockb
      expect(Bun.hash(await file(join(packageDir, "bun.lockb")).arrayBuffer())).toBe(initialHash);

      // We should not have installed bin-change-dir@1.0.1
      expect(await file(join(packageDir, "node_modules", "bin-change-dir", "package.json")).json()).toMatchObject({
        name: "bin-change-dir",
        version: "1.0.0",
      });

      // This is a no-op. It should work.
      var { exited } = spawn({
        cmd: [bunExe(), "install", "--production", "bin-change-dir@1.0.0"],
        cwd: packageDir,
        stdout: stdio,
        stdin: stdio,
        stderr: stdio,
        env,
      });

      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

      // We should not have saved bun.lockb
      expect(Bun.hash(await file(join(packageDir, "bun.lockb")).arrayBuffer())).toBe(initialHash);

      // We should have installed bin-change-dir@1.0.0
      expect(await file(join(packageDir, "node_modules", "bin-change-dir", "package.json")).json()).toMatchObject({
        name: "bin-change-dir",
        version: "1.0.0",
      });
    });
  }

  test(`should prefer ${order[+prod % 2]} over ${order[1 - (+prod % 2)]}`, async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        version: "1.0.0",
        dependencies: {
          "bin-change-dir": "1.0.0",
        },
        devDependencies: {
          "bin-change-dir": "1.0.1",
          "basic-1": "1.0.0",
        },
      }),
    );

    let initialLockfileHash;
    async function saveWithoutProd() {
      var hash;
      // First install without --production
      // so that the lockfile is up to date
      var { exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: stdio,
        stdin: stdio,
        stderr: stdio,
        env,
      });
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

      await Promise.all([
        (async () =>
          expect(await file(join(packageDir, "node_modules", "bin-change-dir", "package.json")).json()).toMatchObject({
            name: "bin-change-dir",
            version: "1.0.1",
          }))(),
        (async () =>
          expect(await file(join(packageDir, "node_modules", "basic-1", "package.json")).json()).toMatchObject({
            name: "basic-1",
            version: "1.0.0",
          }))().then(
          async () => await rm(join(packageDir, "node_modules", "basic-1"), { recursive: true, force: true }),
        ),

        (async () => (hash = Bun.hash(await file(join(packageDir, "bun.lockb")).arrayBuffer())))(),
      ]);

      return hash;
    }
    if (prod) {
      initialLockfileHash = await saveWithoutProd();
    }

    var { exited } = spawn({
      cmd: [bunExe(), "install", prod ? "--production" : ""].filter(Boolean),
      cwd: packageDir,
      stdout: stdio,
      stdin: stdio,
      stderr: stdio,
      env,
    });

    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(await file(join(packageDir, "node_modules", "bin-change-dir", "package.json")).json()).toMatchObject({
      name: "bin-change-dir",
      version: prod ? "1.0.0" : "1.0.1",
    });

    if (!prod) {
      expect(await file(join(packageDir, "node_modules", "basic-1", "package.json")).json()).toMatchObject({
        name: "basic-1",
        version: "1.0.0",
      });
    } else {
      // it should not install devDependencies
      expect(await exists(join(packageDir, "node_modules", "basic-1"))).toBeFalse();

      // it should not mutate the lockfile when there were no changes to begin with.
      const newHash = Bun.hash(await file(join(packageDir, "bun.lockb")).arrayBuffer());

      expect(newHash).toBe(initialLockfileHash!);
    }

    if (prod) {
      // lets now try to install again without --production
      const newHash = await saveWithoutProd();
      expect(newHash).toBe(initialLockfileHash);
    }
  });
});

test.concurrent("hardlinks on windows dont fail with long paths", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  await mkdir(join(packageDir, "a-package"));
  await writeFile(
    join(packageDir, "a-package", "package.json"),
    JSON.stringify({
      name: "a-package",
      version: "1.0.0",
    }),
  );

  await writeFile(
    packageJson,
    JSON.stringify({
      name: "foo",
      version: "1.2.3",
      dependencies: {
        // 255 characters
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa":
          "file:./a-package",
      },
    }),
  );

  const { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stderr: "pipe",
    env,
  });

  const err = await stderr.text();
  const out = await stdout.text();
  expect(err).toContain("Saved lockfile");
  expect(err).not.toContain("not found");
  expect(err).not.toContain("error:");
  expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    "+ aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa@a-package",
    "",
    "1 package installed",
  ]);
  expect(await exited).toBe(0);
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
});

test.concurrent("basic 1", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  await writeFile(
    packageJson,
    JSON.stringify({
      name: "foo",
      version: "1.0.0",
      dependencies: {
        "basic-1": "1.0.0",
      },
    }),
  );
  var { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "pipe",
    stderr: "pipe",
    env,
  });
  var err = await stderr.text();
  var out = await stdout.text();
  expect(err).toContain("Saved lockfile");
  expect(err).not.toContain("not found");
  expect(err).not.toContain("error:");
  expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    "+ basic-1@1.0.0",
    "",
    "1 package installed",
  ]);
  expect(await file(join(packageDir, "node_modules", "basic-1", "package.json")).json()).toEqual({
    name: "basic-1",
    version: "1.0.0",
  } as any);
  expect(await exited).toBe(0);

  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

  await rm(join(packageDir, "node_modules"), { recursive: true, force: true });

  ({ stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "pipe",
    stderr: "pipe",
    env,
  }));

  err = await stderr.text();
  out = await stdout.text();
  expect(err).not.toContain("Saved lockfile");
  expect(err).not.toContain("not found");
  expect(err).not.toContain("error:");
  expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    "+ basic-1@1.0.0",
    "",
    "1 package installed",
  ]);
  expect(await exited).toBe(0);
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
});

test.concurrent("manifest cache will invalidate when registry changes", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  const cacheDir = join(packageDir, ".bun-cache");
  await Promise.all([
    write(
      join(packageDir, "bunfig.toml"),
      Bun.TOML.stringify({
        install: {
          cache: cacheDir,
          registry: `http://localhost:${port}`,
          saveTextLockfile: false,
        },
      }),
    ),
    write(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: {
          // Switching the registry should invalidate the manifest cache, the package could be a completely
          // different package.
          "is-number": "2.0.0",
        },
      }),
    ),
  ]);

  // first install this package from registry
  await runBunInstall(env, packageDir);
  expect(parseLockfile(packageDir).packages[1].resolution.resolved).toBe(
    `http://localhost:${port}/is-number/-/is-number-2.0.0.tgz`,
  );

  // now use another registry
  using other = new TestRegistry().start();
  await Promise.all([
    rm(join(packageDir, "node_modules"), { force: true, recursive: true }),
    rm(join(packageDir, "bun.lockb"), { force: true }),
    write(
      join(packageDir, "bunfig.toml"),
      Bun.TOML.stringify({
        install: {
          cache: cacheDir,
          registry: `http://localhost:${other.port}`,
          saveTextLockfile: false,
        },
      }),
    ),
  ]);

  await runBunInstall(env, packageDir);
  expect(parseLockfile(packageDir).packages[1].resolution.resolved).toBe(
    `http://localhost:${other.port}/is-number/-/is-number-2.0.0.tgz`,
  );
});

test.concurrent("dependency from root satisfies range from dependency", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  await writeFile(
    packageJson,
    JSON.stringify({
      name: "foo",
      version: "1.0.0",
      dependencies: {
        "one-range-dep": "1.0.0",
        "no-deps": "1.0.0",
      },
    }),
  );

  var { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "pipe",
    stderr: "pipe",
    env,
  });

  var err = await stderr.text();
  var out = await stdout.text();
  expect(err).toContain("Saved lockfile");
  expect(err).not.toContain("not found");
  expect(err).not.toContain("error:");
  expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    expect.stringContaining("+ no-deps@1.0.0"),
    "+ one-range-dep@1.0.0",
    "",
    "2 packages installed",
  ]);
  expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toEqual({
    name: "no-deps",
    version: "1.0.0",
  } as any);
  expect(await exited).toBe(0);
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

  await rm(join(packageDir, "node_modules"), { recursive: true, force: true });

  ({ stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "pipe",
    stderr: "pipe",
    env,
  }));

  err = await stderr.text();
  out = await stdout.text();
  expect(err).not.toContain("Saved lockfile");
  expect(err).not.toContain("not found");
  expect(err).not.toContain("error:");
  expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    expect.stringContaining("+ no-deps@1.0.0"),
    "+ one-range-dep@1.0.0",
    "",
    "2 packages installed",
  ]);
  expect(await exited).toBe(0);
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
});

test.concurrent("duplicate names and versions in a manifest do not install incorrect packages", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  /**
   * `duplicate-name-and-version` has two versions:
   *   1.0.1:
   *   dependencies: {
   *       "no-deps": "a-dep"
   *   }
   *   1.0.2:
   *   dependencies: {
   *       "a-dep": "1.0.1"
   *   }
   * Note: version for `no-deps` is the same as second dependency name.
   *
   * When this manifest is parsed, the strings for dependency names and versions are stored
   * with different lists offset length pairs, but we were deduping with the same map. Since
   * the version of the first dependency is the same as the name as the second, it would try to
   * dedupe them, and doing so would give the wrong name for the deduped dependency.
   * (`a-dep@1.0.1` would become `no-deps@1.0.1`)
   */
  await write(
    packageJson,
    JSON.stringify({
      name: "foo",
      dependencies: {
        "duplicate-name-and-version": "1.0.2",
      },
    }),
  );

  await runBunInstall(env, packageDir);
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

  const lockfile = parseLockfile(packageDir);
  expect(lockfile).toMatchNodeModulesAt(packageDir);
  const results = await Promise.all([
    file(join(packageDir, "node_modules", "duplicate-name-and-version", "package.json")).json(),
    file(join(packageDir, "node_modules", "a-dep", "package.json")).json(),
    exists(join(packageDir, "node_modules", "no-deps")),
  ]);

  expect(results).toMatchObject([
    { name: "duplicate-name-and-version", version: "1.0.2" },
    { name: "a-dep", version: "1.0.1" },
    false,
  ]);
});

describe.concurrent("peerDependency index out of bounds", async () => {
  // Test for "index of out bounds" errors with peer dependencies when adding/removing a package
  //
  // Repro:
  // - Install `1-peer-dep-a`. It depends on peer dep `no-deps@1.0.0`.
  // - Replace `1-peer-dep-a` with `1-peer-dep-b` (identical other than name), delete manifest cache and
  //   node_modules, then reinstall.
  // - `no-deps` will enqueue a dependency id that goes out of bounds

  const dependencies = ["1-peer-dep-a", "1-peer-dep-b", "2-peer-deps-c"];

  for (const firstDep of dependencies) {
    for (const secondDep of dependencies) {
      if (firstDep === secondDep) continue;
      test(`replacing ${firstDep} with ${secondDep}`, async () => {
        const { packageDir, packageJson, env } = await setupTest();
        await write(
          packageJson,
          JSON.stringify({
            name: "foo",
            dependencies: {
              [firstDep]: "1.0.0",
            },
          }),
        );

        await runBunInstall(env, packageDir);
        assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

        const lockfile = parseLockfile(packageDir);
        expect(lockfile).toMatchNodeModulesAt(packageDir);
        const results = await Promise.all([
          file(join(packageDir, "node_modules", "no-deps", "package.json")).json(),
          file(join(packageDir, "node_modules", firstDep, "package.json")).json(),
          exists(join(packageDir, "node_modules", firstDep, "node_modules", "no-deps")),
        ]);

        expect(results).toMatchObject([
          { name: "no-deps", version: "1.0.0" },
          { name: firstDep, version: "1.0.0" },
          false,
        ]);

        await Promise.all([
          rm(join(packageDir, "node_modules"), { recursive: true, force: true }),
          rm(join(packageDir, ".bun-cache"), { recursive: true, force: true }),
          write(
            packageJson,
            JSON.stringify({
              name: "foo",
              dependencies: {
                [secondDep]: "1.0.0",
              },
            }),
          ),
        ]);

        await runBunInstall(env, packageDir);
        assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

        const newLockfile = parseLockfile(packageDir);
        expect(newLockfile).toMatchNodeModulesAt(packageDir);
        const newResults = await Promise.all([
          file(join(packageDir, "node_modules", "no-deps", "package.json")).json(),
          file(join(packageDir, "node_modules", secondDep, "package.json")).json(),
          exists(join(packageDir, "node_modules", secondDep, "node_modules", "no-deps")),
        ]);

        expect(newResults).toMatchObject([
          { name: "no-deps", version: "1.0.0" },
          { name: secondDep, version: "1.0.0" },
          false,
        ]);
      });
    }
  }

  // Install 2 dependencies, one is a normal dependency, the other is a dependency with a optional
  // peer dependency on the first dependency. Delete node_modules and cache, then update the dependency
  // with the optional peer to a new version. Doing this will cause the peer dependency to get enqueued
  // internally, testing for index out of bounds. It's also important cache is deleted to ensure a tarball
  // task is created for it.
  test("optional", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: {
          "optional-peer-deps": "1.0.0",
          "no-deps": "1.0.0",
        },
      }),
    );

    await runBunInstall(env, packageDir);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    // update version and delete node_modules and cache
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "foo",
          dependencies: {
            "optional-peer-deps": "1.0.1",
            "no-deps": "1.0.0",
          },
        }),
      ),
      rm(join(packageDir, "node_modules"), { recursive: true, force: true }),
      rm(join(packageDir, ".bun-cache"), { recursive: true, force: true }),
    ]);

    // this install would trigger the index out of bounds error
    await runBunInstall(env, packageDir);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    const lockfile = parseLockfile(packageDir);
    expect(lockfile).toMatchNodeModulesAt(packageDir);
  });
});

test.concurrent(
  "peerDependency in child npm dependency should not maintain old version when package is upgraded",
  async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        version: "1.0.0",
        dependencies: {
          "peer-deps-fixed": "1.0.0",
          "no-deps": "1.0.0",
        },
      }),
    );

    var { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    var err = await stderr.text();
    var out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      expect.stringContaining("+ no-deps@1.0.0"),
      "+ peer-deps-fixed@1.0.0",
      "",
      "2 packages installed",
    ]);
    expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toEqual({
      name: "no-deps",
      version: "1.0.0",
    } as any);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        version: "1.0.0",
        dependencies: {
          "peer-deps-fixed": "1.0.0",
          "no-deps": "1.0.1", // upgrade the package
        },
      }),
    );

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    }));

    err = await stderr.text();
    out = await stdout.text();
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toEqual({
      name: "no-deps",
      version: "1.0.1",
    } as any);
    expect(await exists(join(packageDir, "node_modules", "peer-deps-fixed", "node_modules"))).toBeFalse();
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      expect.stringContaining("+ no-deps@1.0.1"),
      "",
      "1 package installed",
    ]);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
  },
);

test.concurrent("package added after install", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  await writeFile(
    packageJson,
    JSON.stringify({
      name: "foo",
      version: "1.0.0",
      dependencies: {
        "one-range-dep": "1.0.0",
      },
    }),
  );

  var { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "pipe",
    stderr: "pipe",
    env,
  });

  var err = await stderr.text();
  var out = await stdout.text();
  expect(err).toContain("Saved lockfile");
  expect(err).not.toContain("not found");
  expect(err).not.toContain("error:");
  expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    "+ one-range-dep@1.0.0",
    "",
    "2 packages installed",
  ]);
  expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toEqual({
    name: "no-deps",
    version: "1.1.0",
  } as any);
  expect(await exited).toBe(0);
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

  // add `no-deps` to root package.json with a smaller but still compatible
  // version for `one-range-dep`.
  await writeFile(
    packageJson,
    JSON.stringify({
      name: "foo",
      version: "1.0.0",
      dependencies: {
        "one-range-dep": "1.0.0",
        "no-deps": "1.0.0",
      },
    }),
  );

  ({ stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "pipe",
    stderr: "pipe",
    env,
  }));

  err = await stderr.text();
  out = await stdout.text();
  expect(err).toContain("Saved lockfile");
  expect(err).not.toContain("not found");
  expect(err).not.toContain("error:");
  expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    expect.stringContaining("+ no-deps@1.0.0"),
    "",
    "2 packages installed",
  ]);
  expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toEqual({
    name: "no-deps",
    version: "1.0.0",
  } as any);
  expect(
    await file(join(packageDir, "node_modules", "one-range-dep", "node_modules", "no-deps", "package.json")).json(),
  ).toEqual({
    name: "no-deps",
    version: "1.1.0",
  } as any);
  expect(await exited).toBe(0);
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

  await rm(join(packageDir, "node_modules"), { recursive: true, force: true });

  ({ stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "pipe",
    stderr: "pipe",
    env,
  }));

  err = await stderr.text();
  out = await stdout.text();
  expect(err).not.toContain("Saved lockfile");
  expect(err).not.toContain("not found");
  expect(err).not.toContain("error:");
  expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    expect.stringContaining("+ no-deps@1.0.0"),
    "+ one-range-dep@1.0.0",
    "",
    "3 packages installed",
  ]);
  expect(await exited).toBe(0);
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
});

test.concurrent("--production excludes devDependencies in workspaces", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  await Promise.all([
    write(
      packageJson,
      JSON.stringify({
        name: "foo",
        workspaces: ["packages/*"],
        dependencies: {
          "no-deps": "1.0.0",
        },
        devDependencies: {
          "a1": "npm:no-deps@1.0.0",
        },
      }),
    ),
    write(
      join(packageDir, "packages", "pkg1", "package.json"),
      JSON.stringify({
        name: "pkg1",
        dependencies: {
          "a-dep": "1.0.2",
        },
        devDependencies: {
          "a2": "npm:a-dep@1.0.2",
        },
      }),
    ),
    write(
      join(packageDir, "packages", "pkg2", "package.json"),
      JSON.stringify({
        name: "pkg2",
        devDependencies: {
          "a3": "npm:a-dep@1.0.3",
          "a4": "npm:a-dep@1.0.4",
          "a5": "npm:a-dep@1.0.5",
        },
      }),
    ),
  ]);

  // without lockfile
  const expectedResults = [
    ["a-dep", "no-deps", "pkg1", "pkg2"],
    { name: "no-deps", version: "1.0.0" },
    { name: "a-dep", version: "1.0.2" },
  ];
  let { out } = await runBunInstall(env, packageDir, { production: true });
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

  expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    expect.stringContaining("+ no-deps@1.0.0"),
    "",
    "4 packages installed",
  ]);
  let results = await Promise.all([
    readdirSorted(join(packageDir, "node_modules")),
    file(join(packageDir, "node_modules", "no-deps", "package.json")).json(),
    file(join(packageDir, "node_modules", "a-dep", "package.json")).json(),
  ]);

  expect(results).toMatchObject(expectedResults);

  // create non-production lockfile, then install with --production
  await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
  ({ out } = await runBunInstall(env, packageDir));
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

  expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    "+ a1@1.0.0",
    expect.stringContaining("+ no-deps@1.0.0"),
    "",
    "7 packages installed",
  ]);
  await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
  ({ out } = await runBunInstall(env, packageDir, { production: true }));
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

  expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    expect.stringContaining("+ no-deps@1.0.0"),
    "",
    "4 packages installed",
  ]);
  results = await Promise.all([
    readdirSorted(join(packageDir, "node_modules")),
    file(join(packageDir, "node_modules", "no-deps", "package.json")).json(),
    file(join(packageDir, "node_modules", "a-dep", "package.json")).json(),
  ]);
  expect(results).toMatchObject(expectedResults);
});

test.concurrent("--production without a lockfile will install and not save lockfile", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  await writeFile(
    packageJson,
    JSON.stringify({
      name: "foo",
      version: "1.2.3",
      dependencies: {
        "no-deps": "1.0.0",
      },
    }),
  );

  var { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install", "--production"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "pipe",
    stderr: "pipe",
    env,
  });

  const out = await stdout.text();
  const err = await stderr.text();
  expect(err).not.toContain("Saved lockfile");
  expect(err).not.toContain("not found");
  expect(err).not.toContain("error:");
  expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    expect.stringContaining("+ no-deps@1.0.0"),
    "",
    "1 package installed",
  ]);
  expect(await exited).toBe(0);
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

  expect(await exists(join(packageDir, "node_modules", "no-deps", "index.js"))).toBeTrue();
});

describe.concurrent("binaries", () => {
  test("a bin that fails to link does not stop the remaining bins of the package from being linked", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    // Longer than a file name may be, so creating the link itself fails. It is
    // the first of the package's bins, both as declared and sorted.
    const longBinName = Buffer.alloc(300, "a").toString();
    await Promise.all([
      write(packageJson, JSON.stringify({ name: "foo", dependencies: { "multi-bin": "file:./multi-bin" } })),
      write(
        join(packageDir, "multi-bin", "package.json"),
        JSON.stringify({
          name: "multi-bin",
          version: "1.0.0",
          bin: { [longBinName]: "cli.js", "multi-b": "cli.js", "multi-c": "cli.js" },
        }),
      ),
      write(join(packageDir, "multi-bin", "cli.js"), "#!/usr/bin/env node\nconsole.log('multi');\n"),
    ]);

    await using proc = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(await readdirSorted(join(packageDir, "node_modules", ".bin"))).toEqual(
      isWindows ? ["multi-b.bunx", "multi-b.exe", "multi-c.bunx", "multi-c.exe"] : ["multi-b", "multi-c"],
    );
    expect(join(packageDir, "node_modules", ".bin", "multi-b")).toBeValidBin(join("..", "multi-bin", "cli.js"));
    expect(stderr).toContain(`error: failed to link multi-bin: ${isWindows ? "ENOENT" : "ENAMETOOLONG"}`);
    expect(exitCode).toBe(1);
  });

  for (const global of [false, true]) {
    describe(`existing destinations${global ? " (global)" : ""}`, () => {
      test("existing non-symlink", async () => {
        const { packageDir, packageJson, env } = await setupTest();
        await Promise.all([
          write(
            packageJson,
            JSON.stringify({
              name: "foo",
              dependencies: {
                "what-bin": "1.0.0",
              },
            }),
          ),
          write(join(packageDir, "node_modules", ".bin", "what-bin"), "hi"),
        ]);

        await runBunInstall(env, packageDir);
        assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

        expect(join(packageDir, "node_modules", ".bin", "what-bin")).toBeValidBin(
          join("..", "what-bin", "what-bin.js"),
        );
      });
    });
  }

  // https://github.com/oven-sh/bun/issues/14736
  test.skipIf(isWindows)("reinstall keeps an already-correct .bin link untouched on a read-only tree", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(packageJson, JSON.stringify({ name: "foo", dependencies: { "what-bin": "1.0.0" } }));

    await runBunInstall(env, packageDir);
    const binDir = join(packageDir, "node_modules", ".bin");
    const binPath = join(binDir, "what-bin");
    expect(binPath).toBeValidBin(join("..", "what-bin", "what-bin.js"));
    // A link that is removed and made again loses this. Root is not stopped by the chmod below.
    lutimesSync(binPath, 1, 1);

    chmodSync(binDir, 0o555);
    let err: string, exitCode: number;
    try {
      await using proc = spawn({ cmd: [bunExe(), "install"], cwd: packageDir, env, stdout: "pipe", stderr: "pipe" });
      [, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    } finally {
      chmodSync(binDir, 0o755);
    }

    expect(err).not.toContain("failed to link");
    expect(err).not.toContain("error:");
    expect(binPath).toBeValidBin(join("..", "what-bin", "what-bin.js"));
    expect(lstatSync(binPath).mtimeMs).toBe(1000);
    expect(exitCode).toBe(0);
  });

  test.skipIf(isWindows)("a stale link, a file and a directory in .bin are replaced", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    const binDir = join(packageDir, "node_modules", ".bin");
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({ name: "foo", dependencies: { "dep-with-map-bins": "1.0.0", "what-bin": "1.0.0" } }),
      ),
      write(join(binDir, "map-bin-1"), "a file"),
      write(join(binDir, "map-bin-2", "inner.txt"), "in a directory"),
    ]);
    await symlink(join("..", "gone", "cli.js"), join(binDir, "what-bin"));

    await runBunInstall(env, packageDir);

    expect(join(binDir, "what-bin")).toBeValidBin(join("..", "what-bin", "what-bin.js"));
    expect(join(binDir, "map-bin-1")).toBeValidBin(join("..", "dep-with-map-bins", "map-bin-1"));
    expect(join(binDir, "map-bin-2")).toBeValidBin(join("..", "dep-with-map-bins", "map-bin-2"));
  });

  describe("existing destinations in the global bin dir", () => {
    // Returns the file that a bin named `name` creates in a bin directory: the symlink itself on POSIX, and the `.exe`
    // half of the `.exe` + `.bunx` shim pair on Windows.
    const binEntry = (name: string) => (isWindows ? `${name}.exe` : name);
    const linkTarget = (pkg: string, file: string) =>
      join("..", "global-install-dir", "install", "global", "node_modules", pkg, file);

    async function runGlobal(packageDir: string, env: NodeJS.Dict<string>, ...args: string[]) {
      await write(
        join(packageDir, "bunfig.toml"),
        Bun.TOML.stringify({
          install: {
            cache: false,
            registry: `http://localhost:${port}/`,
            globalBinDir: join(packageDir, "global-bin-dir"),
          },
        }),
      );
      await using proc = spawn({
        cmd: [
          bunExe(),
          args[0],
          "--linker=hoisted",
          "-g",
          `--config=${join(packageDir, "bunfig.toml")}`,
          ...args.slice(1),
        ],
        cwd: packageDir,
        stdout: "pipe",
        stderr: "pipe",
        env: { ...env, BUN_INSTALL: join(packageDir, "global-install-dir") },
      });
      const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { out, err, exitCode };
    }

    test("a file, a directory and a link that bun didn't create are kept", async () => {
      const { packageDir, env } = await setupTest();
      const binDir = join(packageDir, "global-bin-dir");
      await Promise.all([
        // A regular file, which is what `bun` itself is in this directory.
        write(join(binDir, binEntry("what-bin")), "not a bin of what-bin"),
        // The first bin of the package. The second one is free.
        write(join(binDir, binEntry("map-bin-1"), "inner.txt"), "keep"),
        write(join(packageDir, "elsewhere.txt"), ""),
      ]);
      if (!isWindows) await symlink(join(packageDir, "elsewhere.txt"), join(binDir, "dep-with-file-bin"));

      const { err, exitCode } = await runGlobal(
        packageDir,
        env,
        "install",
        "what-bin",
        "dep-with-map-bins",
        "dep-with-file-bin",
      );
      expect(err).toContain("failed to link what-bin: EEXIST");
      expect(err).toContain("failed to link dep-with-map-bins: EEXIST");
      if (!isWindows) expect(err).toContain("failed to link dep-with-file-bin: EEXIST");

      expect(await file(join(binDir, binEntry("what-bin"))).text()).toBe("not a bin of what-bin");
      expect(await file(join(binDir, binEntry("map-bin-1"), "inner.txt")).text()).toBe("keep");
      if (!isWindows) expect(await readlink(join(binDir, "dep-with-file-bin"))).toBe(join(packageDir, "elsewhere.txt"));
      if (isWindows) expect(await exists(join(binDir, "what-bin.bunx"))).toBeFalse();
      // The refused bin does not take the package's other bin down.
      expect(join(binDir, "map-bin-2")).toBeValidBin(linkTarget("dep-with-map-bins", "map-bin-2"));
      expect(exitCode).toBe(1);
    });

    test("a package with a refused bin is saved, so `bun remove -g` takes its other bin out", async () => {
      const { packageDir, env } = await setupTest();
      const binDir = join(packageDir, "global-bin-dir");
      const globalDir = join(packageDir, "global-install-dir", "install", "global");
      await write(join(binDir, binEntry("map-bin-1")), "not a bin of dep-with-map-bins");

      let result = await runGlobal(packageDir, env, "add", "dep-with-map-bins");
      expect(result.err).toContain("error: failed to link dep-with-map-bins: EEXIST");
      expect(join(binDir, "map-bin-2")).toBeValidBin(linkTarget("dep-with-map-bins", "map-bin-2"));
      expect(await file(join(globalDir, "package.json")).json()).toEqual({
        dependencies: { "dep-with-map-bins": "^1.0.0" },
      });
      expect(result.exitCode).toBe(1);

      result = await runGlobal(packageDir, env, "remove", "dep-with-map-bins");
      expect(result.err).not.toContain("error:");
      expect(await readdirSorted(binDir)).toEqual([binEntry("map-bin-1")]);
      expect(await file(join(binDir, binEntry("map-bin-1"))).text()).toBe("not a bin of dep-with-map-bins");
      expect(await exists(join(globalDir, "node_modules", "dep-with-map-bins"))).toBeFalse();
      expect(result.exitCode).toBe(0);
    });

    test("the package's own bin from an earlier install is replaced", async () => {
      const { packageDir, env } = await setupTest();
      const bin = join(packageDir, "global-bin-dir", "bin-change-dir");

      let result = await runGlobal(packageDir, env, "install", "bin-change-dir@1.0.0");
      expect(result.err).not.toContain("error:");
      expect(bin).toBeValidBin(linkTarget("bin-change-dir", join("bin-1.0.0", "bin.js")));
      expect(result.exitCode).toBe(0);

      result = await runGlobal(packageDir, env, "install", "bin-change-dir@1.0.1");
      expect(result.err).not.toContain("error:");
      expect(bin).toBeValidBin(linkTarget("bin-change-dir", join("bin-1.0.1", "bin.js")));
      expect(result.exitCode).toBe(0);
    });

    test("the package named last takes a bin name from another global package", async () => {
      const { packageDir, env } = await setupTest();
      const bin = join(packageDir, "global-bin-dir", "map-bin");

      let result = await runGlobal(packageDir, env, "install", "map-bin");
      expect(result.err).not.toContain("error:");
      expect(bin).toBeValidBin(linkTarget("map-bin", join("bin", "map-bin")));
      expect(result.exitCode).toBe(0);

      result = await runGlobal(packageDir, env, "install", "map-bin-multiple");
      expect(result.err).not.toContain("error:");
      expect(bin).toBeValidBin(linkTarget("map-bin-multiple", join("bin", "map-bin")));
      expect(result.exitCode).toBe(0);
    });

    test("a foreign entry is reported for a package with a native binlink as well", async () => {
      const { packageDir, env } = await setupTest();
      const binDir = join(packageDir, "global-bin-dir");
      await Promise.all([
        write(join(binDir, binEntry("test-binlink-cmd")), "not a bin of test-native-binlink"),
        // The installer first links the bin of the platform package, then retries with the
        // package's own bin. The error has to survive the retry.
        write(
          join(packageDir, "global-install-dir", "install", "global", "package.json"),
          JSON.stringify({ dependencies: {}, nativeDependencies: ["test-native-binlink"] }),
        ),
      ]);

      const { err, exitCode } = await runGlobal(packageDir, env, "install", "test-native-binlink");
      expect(err).toContain("failed to link test-native-binlink: EEXIST");
      expect(await file(join(binDir, binEntry("test-binlink-cmd"))).text()).toBe("not a bin of test-native-binlink");
      expect(exitCode).toBe(1);
    });

    test("a foreign entry fails the install with --silent too", async () => {
      const { packageDir, env } = await setupTest();
      const binDir = join(packageDir, "global-bin-dir");
      await Promise.all([
        write(join(binDir, binEntry("test-binlink-cmd")), "not a bin of test-native-binlink"),
        write(
          join(packageDir, "global-install-dir", "install", "global", "package.json"),
          JSON.stringify({ dependencies: {}, nativeDependencies: ["test-native-binlink"] }),
        ),
      ]);

      const { out, err, exitCode } = await runGlobal(packageDir, env, "install", "test-native-binlink", "--silent");
      expect({ out, err }).toEqual({ out: "", err: "" });
      expect(await file(join(binDir, binEntry("test-binlink-cmd"))).text()).toBe("not a bin of test-native-binlink");
      expect(exitCode).toBe(1);
    });
  });

  // `--silent` stops the output of a failed bin link. It must not stop the failure: the command
  // ends like the one without the flag, with exit code 1 and nothing saved.
  describe("`node_modules/.bin` is a regular file, so no bin can be linked", () => {
    const installs = { name: "foo", dependencies: { "what-bin": "1.0.0" } };
    const adds = { name: "foo" };

    test.each([
      ["bun install", ["install"], installs],
      ["bun install --silent", ["install", "--silent"], installs],
      ["bun add", ["add", "what-bin@1.0.0"], adds],
      ["bun add --silent", ["add", "what-bin@1.0.0", "--silent"], adds],
    ])("%s fails and saves nothing", async (_command, args, manifest) => {
      const { packageDir, packageJson, env } = await setupTest();
      await Promise.all([
        write(packageJson, JSON.stringify(manifest)),
        write(join(packageDir, "node_modules", ".bin"), "not a folder"),
      ]);

      await using proc = spawn({ cmd: [bunExe(), ...args], cwd: packageDir, stdout: "pipe", stderr: "pipe", env });
      const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      if (args.includes("--silent")) {
        expect({ out, err }).toEqual({ out: "", err: "" });
      } else {
        // A path below a regular file is ENOTDIR on POSIX. Windows reports another errno.
        expect(err).toContain(`error: failed to link what-bin: ${isWindows ? "" : "ENOTDIR"}`);
        expect(out).not.toContain("installed");
      }
      expect({
        packageJson: await file(packageJson).json(),
        lockfiles: (await readdirSorted(packageDir)).filter(name => name.startsWith("bun.lock")),
        // The package itself is installed. Only its bin is missing.
        package: await exists(join(packageDir, "node_modules", "what-bin", "package.json")),
        bin: await exists(join(packageDir, "node_modules", ".bin", "what-bin")),
      }).toEqual({ packageJson: manifest, lockfiles: [], package: true, bin: false });
      expect(exitCode).toBe(1);
    });
  });

  // A link at `.bin` is removed before any bin is linked. When that fails, no bin of the tree is
  // linked, and that has to fail the install with `--silent` too. Root ignores the mode of a
  // directory, so as root the install runs without that capability.
  const setpriv = isRoot ? Bun.which("setpriv") : null;
  describe.skipIf(isWindows || (isRoot && !setpriv))("a link at `.bin` that cannot be removed", () => {
    test.each([
      ["bun install", []],
      ["bun install --silent", ["--silent"]],
    ])("%s fails", async (_command, flags) => {
      const { packageDir, packageJson, env } = await setupTest();
      await write(packageJson, JSON.stringify({ name: "foo", dependencies: { "what-bin": "1.0.0" } }));
      await runBunInstall(env, packageDir);

      const nodeModules = join(packageDir, "node_modules");
      await rm(join(nodeModules, ".bin"), { recursive: true });
      await mkdir(join(packageDir, "elsewhere"));
      await symlink(join("..", "elsewhere"), join(nodeModules, ".bin"));
      chmodSync(nodeModules, 0o555);
      try {
        const unprivileged = setpriv ? [setpriv, "--bounding-set", "-dac_override,-dac_read_search"] : [];
        await using proc = spawn({
          cmd: [...unprivileged, bunExe(), "install", ...flags],
          cwd: packageDir,
          stdout: "pipe",
          stderr: "pipe",
          env,
        });
        const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

        if (flags.length > 0) {
          expect({ out, err }).toEqual({ out: "", err: "" });
        } else {
          expect(err).toContain(`error: failed to link into ${join(realpathSync(nodeModules), ".bin")}: EACCES`);
        }
        // The link is still there, and no bin was written through it.
        expect(await readlink(join(nodeModules, ".bin"))).toBe(join("..", "elsewhere"));
        expect(await readdirSorted(join(packageDir, "elsewhere"))).toEqual([]);
        expect(exitCode).toBe(1);
      } finally {
        chmodSync(nodeModules, 0o755);
      }
    });
  });

  test("it should correctly link binaries after deleting node_modules", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    const json: any = {
      name: "foo",
      version: "1.0.0",
      dependencies: {
        "what-bin": "1.0.0",
        "uses-what-bin": "1.5.0",
      },
    };
    await writeFile(packageJson, JSON.stringify(json));

    var { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    var err = await stderr.text();
    var out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    expect(out.replace(/\s*\[[0-9\.]+m?s\]$/m, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      expect.stringContaining("+ uses-what-bin@1.5.0"),
      expect.stringContaining("+ what-bin@1.0.0"),
      "",
      "3 packages installed",
      "",
      "Blocked 1 postinstall. Run `bun pm untrusted` for details.",
      "",
    ]);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    await rm(join(packageDir, "node_modules"), { recursive: true, force: true });

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    }));

    err = await stderr.text();
    out = await stdout.text();
    expect(err).not.toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    expect(out.replace(/\s*\[[0-9\.]+m?s\]$/m, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      expect.stringContaining("+ uses-what-bin@1.5.0"),
      expect.stringContaining("+ what-bin@1.0.0"),
      "",
      "3 packages installed",
      "",
      "Blocked 1 postinstall. Run `bun pm untrusted` for details.",
      "",
    ]);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
  });

  test("will link binaries for packages installed multiple times", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "uses-what-bin": "1.5.0",
          },
          workspaces: ["packages/*"],
          trustedDependencies: ["uses-what-bin"],
        }),
      ),
      write(
        join(packageDir, "packages", "pkg1", "package.json"),
        JSON.stringify({
          name: "pkg1",
          dependencies: {
            "uses-what-bin": "1.0.0",
          },
        }),
      ),
      write(
        join(packageDir, "packages", "pkg2", "package.json"),
        JSON.stringify({
          name: "pkg2",
          dependencies: {
            "uses-what-bin": "1.0.0",
          },
        }),
      ),
    ]);

    // Root dependends on `uses-what-bin@1.5.0` and both packages depend on `uses-what-bin@1.0.0`.
    // This test makes sure the binaries used by `pkg1` and `pkg2` are the correct version (`1.0.0`)
    // instead of using the root version (`1.5.0`).

    await runBunInstall(env, packageDir);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    const results = await Promise.all([
      file(join(packageDir, "node_modules", "uses-what-bin", "what-bin.txt")).text(),
      file(join(packageDir, "packages", "pkg1", "node_modules", "uses-what-bin", "what-bin.txt")).text(),
      file(join(packageDir, "packages", "pkg2", "node_modules", "uses-what-bin", "what-bin.txt")).text(),
    ]);

    expect(results).toEqual(["what-bin@1.5.0", "what-bin@1.0.0", "what-bin@1.0.0"]);
  });

  test("it should re-symlink binaries that become invalid when updating package versions", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        version: "1.0.0",
        dependencies: {
          "bin-change-dir": "1.0.0",
        },
        scripts: {
          postinstall: "bin-change-dir",
        },
      }),
    );

    var { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    var err = await stderr.text();
    var out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      expect.stringContaining("+ bin-change-dir@1.0.0"),
      "",
      "1 package installed",
    ]);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(await file(join(packageDir, "bin-1.0.0.txt")).text()).toEqual("success!");
    expect(await exists(join(packageDir, "bin-1.0.1.txt"))).toBeFalse();

    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        version: "1.0.0",
        dependencies: {
          "bin-change-dir": "1.0.1",
        },
        scripts: {
          postinstall: "bin-change-dir",
        },
      }),
    );

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    }));

    err = await stderr.text();
    out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      expect.stringContaining("+ bin-change-dir@1.0.1"),
      "",
      "1 package installed",
    ]);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(await file(join(packageDir, "bin-1.0.0.txt")).text()).toEqual("success!");
    expect(await file(join(packageDir, "bin-1.0.1.txt")).text()).toEqual("success!");
  });

  test("will only link global binaries for requested packages", async () => {
    const { packageDir, env } = await setupTest();
    await Promise.all([
      write(
        join(packageDir, "bunfig.toml"),
        Bun.TOML.stringify({
          install: {
            cache: false,
            registry: `http://localhost:${port}/`,
            globalBinDir: join(packageDir, "global-bin-dir"),
          },
        }),
      ),
      ,
    ]);

    let { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "i", "--linker=hoisted", "-g", `--config=${join(packageDir, "bunfig.toml")}`, "uses-what-bin"],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env: { ...env, BUN_INSTALL: join(packageDir, "global-install-dir") },
    });

    let err = await stderr.text();
    expect(err).not.toContain("error:");
    let out = await stdout.text();
    expect(out).toContain("uses-what-bin@1.5.0");
    expect(await exited).toBe(0);

    expect(await exists(join(packageDir, "global-bin-dir", "what-bin"))).toBeFalse();

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "i", "--linker=hoisted", "-g", `--config=${join(packageDir, "bunfig.toml")}`, "what-bin"],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env: { ...env, BUN_INSTALL: join(packageDir, "global-install-dir") },
    }));

    err = await stderr.text();
    expect(err).not.toContain("error:");
    out = await stdout.text();

    expect(out).toContain("what-bin@1.5.0");
    expect(await exited).toBe(0);

    // now `what-bin` should be installed in the global bin directory
    if (isWindows) {
      expect(
        await Promise.all([
          exists(join(packageDir, "global-bin-dir", "what-bin.exe")),
          exists(join(packageDir, "global-bin-dir", "what-bin.bunx")),
        ]),
      ).toEqual([true, true]);
    } else {
      expect(await exists(join(packageDir, "global-bin-dir", "what-bin"))).toBeTrue();
    }
  });

  for (const global of [false, true]) {
    test(`bin types${global ? " (global)" : ""}`, async () => {
      const { packageDir, packageJson, env } = await setupTest();
      if (global) {
        await write(
          join(packageDir, "bunfig.toml"),
          Bun.TOML.stringify({
            install: {
              cache: false,
              registry: `http://localhost:${port}/`,
              globalBinDir: join(packageDir, "global-bin-dir"),
            },
          }),
        );
      } else {
        await write(
          packageJson,
          JSON.stringify({
            name: "foo",
          }),
        );
      }

      const args = [
        bunExe(),
        "install",
        "--linker=hoisted",
        ...(global ? ["-g"] : []),
        ...(global ? [`--config=${join(packageDir, "bunfig.toml")}`] : []),
        "dep-with-file-bin",
        "dep-with-single-entry-map-bin",
        "dep-with-directory-bins",
        "dep-with-map-bins",
      ];
      const { stdout, stderr, exited } = spawn({
        cmd: args,
        cwd: packageDir,
        stdout: "pipe",
        stderr: "pipe",
        env: global ? { ...env, BUN_INSTALL: join(packageDir, "global-install-dir") } : env,
      });

      const [out, err, exitCode] = await Promise.all([stdout.text(), stderr.text(), exited]);
      expect(err).not.toContain("error:");
      expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun add v1."),
        "",
        "installed dep-with-file-bin@1.0.0 with binaries:",
        " - dep-with-file-bin",
        "installed dep-with-single-entry-map-bin@1.0.0 with binaries:",
        " - single-entry-map-bin",
        // the summary does not enumerate `directories.bin` entries
        "installed dep-with-directory-bins@1.0.0",
        "installed dep-with-map-bins@1.0.0 with binaries:",
        " - map-bin-1",
        " - map-bin-2",
        "",
        "4 packages installed",
      ]);
      expect(exitCode).toBe(0);

      await Promise.all([
        runBin(packageDir, env, "dep-with-file-bin", "file-bin\n", global),
        runBin(packageDir, env, "single-entry-map-bin", "single-entry-map-bin\n", global),
        runBin(packageDir, env, "directory-bin-1", "directory-bin-1\n", global),
        runBin(packageDir, env, "directory-bin-2", "directory-bin-2\n", global),
        runBin(packageDir, env, "map-bin-1", "map-bin-1\n", global),
        runBin(packageDir, env, "map-bin-2", "map-bin-2\n", global),
      ]);
    });
  }

  test.serial("each type of binary serializes correctly to text lockfile", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.1.1",
          dependencies: {
            "file-bin": "./file-bin",
            "named-file-bin": "./named-file-bin",
            "dir-bin": "./dir-bin",
            "map-bin": "./map-bin",
          },
        }),
      ),
      write(
        join(packageDir, "file-bin", "package.json"),
        JSON.stringify({
          name: "file-bin",
          version: "1.1.1",
          bin: "./file-bin.js",
        }),
      ),
      write(join(packageDir, "file-bin", "file-bin.js"), `#!/usr/bin/env node\nconsole.log("file-bin")`),
      write(
        join(packageDir, "named-file-bin", "package.json"),
        JSON.stringify({
          name: "named-file-bin",
          version: "1.1.1",
          bin: { "named-file-bin": "./named-file-bin.js" },
        }),
      ),
      write(
        join(packageDir, "named-file-bin", "named-file-bin.js"),
        `#!/usr/bin/env node\nconsole.log("named-file-bin")`,
      ),
      write(
        join(packageDir, "dir-bin", "package.json"),
        JSON.stringify({
          name: "dir-bin",
          version: "1.1.1",
          directories: {
            bin: "./bins",
          },
        }),
      ),
      write(join(packageDir, "dir-bin", "bins", "dir-bin-1.js"), `#!/usr/bin/env node\nconsole.log("dir-bin-1")`),
      write(
        join(packageDir, "map-bin", "package.json"),
        JSON.stringify({
          name: "map-bin",
          version: "1.1.1",
          bin: {
            "map-bin-1": "./map-bin-1.js",
            "map-bin-2": "./map-bin-2.js",
          },
        }),
      ),
      write(join(packageDir, "map-bin", "map-bin-1.js"), `#!/usr/bin/env node\nconsole.log("map-bin-1")`),
      write(join(packageDir, "map-bin", "map-bin-2.js"), `#!/usr/bin/env node\nconsole.log("map-bin-2")`),
    ]);

    let { stderr, exited } = spawn({
      cmd: [bunExe(), "install", "--save-text-lockfile"],
      cwd: packageDir,
      stdout: "ignore",
      stderr: "pipe",
      env,
    });

    let err = await stderr.text();
    expect(err).not.toContain("error:");

    expect(await exited).toBe(0);

    const firstLockfile = (await Bun.file(join(packageDir, "bun.lock")).text()).replaceAll(
      /localhost:\d+/g,
      "localhost:1234",
    );

    expect(join(packageDir, "node_modules", ".bin", "file-bin")).toBeValidBin(join("..", "file-bin", "file-bin.js"));
    expect(join(packageDir, "node_modules", ".bin", "named-file-bin")).toBeValidBin(
      join("..", "named-file-bin", "named-file-bin.js"),
    );
    expect(join(packageDir, "node_modules", ".bin", "dir-bin-1.js")).toBeValidBin(
      join("..", "dir-bin", "bins", "dir-bin-1.js"),
    );
    expect(join(packageDir, "node_modules", ".bin", "map-bin-1")).toBeValidBin(join("..", "map-bin", "map-bin-1.js"));
    expect(join(packageDir, "node_modules", ".bin", "map-bin-2")).toBeValidBin(join("..", "map-bin", "map-bin-2.js"));

    await rm(join(packageDir, "node_modules", ".bin"), { recursive: true, force: true });

    // now install from the lockfile, only linking bins
    ({ stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "ignore",
      stderr: "pipe",
      env,
    }));

    err = await stderr.text();
    expect(err).not.toContain("error:");
    expect(err).not.toContain("Saved lockfile");

    expect(await exited).toBe(0);

    expect(firstLockfile).toBe(
      (await Bun.file(join(packageDir, "bun.lock")).text()).replaceAll(/localhost:\d+/g, "localhost:1234"),
    );
    expect(firstLockfile).toMatchSnapshot();

    expect(join(packageDir, "node_modules", ".bin", "file-bin")).toBeValidBin(join("..", "file-bin", "file-bin.js"));
    expect(join(packageDir, "node_modules", ".bin", "named-file-bin")).toBeValidBin(
      join("..", "named-file-bin", "named-file-bin.js"),
    );
    expect(join(packageDir, "node_modules", ".bin", "dir-bin-1.js")).toBeValidBin(
      join("..", "dir-bin", "bins", "dir-bin-1.js"),
    );
    expect(join(packageDir, "node_modules", ".bin", "map-bin-1")).toBeValidBin(join("..", "map-bin", "map-bin-1.js"));
    expect(join(packageDir, "node_modules", ".bin", "map-bin-2")).toBeValidBin(join("..", "map-bin", "map-bin-2.js"));
  });

  test("text lockfile updates with new bin entry for folder dependencies", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "foo",
          dependencies: {
            "change-bin": "./change-bin",
          },
        }),
      ),
      write(
        join(packageDir, "change-bin", "package.json"),
        JSON.stringify({
          name: "change-bin",
          version: "1.0.0",
          bin: {
            "change-bin-1": "./change-bin-1.js",
          },
        }),
      ),
      write(join(packageDir, "change-bin", "change-bin-1.js"), `#!/usr/bin/env node\nconsole.log("change-bin-1")`),
    ]);

    let { stderr, exited } = spawn({
      cmd: [bunExe(), "install", "--save-text-lockfile"],
      cwd: packageDir,
      stdout: "ignore",
      stderr: "pipe",
      env,
    });

    let err = await stderr.text();
    expect(err).not.toContain("error:");
    expect(err).toContain("Saved lockfile");

    expect(await exited).toBe(0);

    const firstLockfile = (await Bun.file(join(packageDir, "bun.lock")).text()).replaceAll(
      /localhost:\d+/g,
      "localhost:1234",
    );

    expect(join(packageDir, "node_modules", ".bin", "change-bin-1")).toBeValidBin(
      join("..", "change-bin", "change-bin-1.js"),
    );

    await Promise.all([
      write(
        join(packageDir, "change-bin", "package.json"),
        JSON.stringify({
          name: "change-bin",
          version: "1.0.0",
          bin: {
            "change-bin-1": "./change-bin-1.js",
            "change-bin-2": "./change-bin-2.js",
          },
        }),
      ),
      write(join(packageDir, "change-bin", "change-bin-2.js"), `#!/usr/bin/env node\nconsole.log("change-bin-2")`),
    ]);

    ({ stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "ignore",
      stderr: "pipe",
      env,
    }));

    err = await stderr.text();
    expect(err).not.toContain("error:");

    // it should save
    expect(err).toContain("Saved lockfile");

    expect(await exited).toBe(0);

    const secondLockfile = (await Bun.file(join(packageDir, "bun.lock")).text()).replaceAll(
      /localhost:\d+/g,
      "localhost:1234",
    );
    expect(firstLockfile).not.toBe(secondLockfile);

    expect(secondLockfile).toContain(
      `"change-bin": ["change-bin@file:change-bin", { "bin": { "change-bin-1": "./change-bin-1.js", "change-bin-2": "./change-bin-2.js" } }],`,
    );

    expect(join(packageDir, "node_modules", ".bin", "change-bin-1")).toBeValidBin(
      join("..", "change-bin", "change-bin-1.js"),
    );

    expect(join(packageDir, "node_modules", ".bin", "change-bin-2")).toBeValidBin(
      join("..", "change-bin", "change-bin-2.js"),
    );
  });

  test("bin targets with a trailing slash are linked", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    // npm resolves each target with path.resolve, which drops trailing separators,
    // so all of these link the file. Covers the string, single-entry and multi-entry
    // forms of "bin" since each is linked by a separate code path.
    const script = (name: string) => `#!/usr/bin/env node\nconsole.log("${name}")`;
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "foo",
          dependencies: {
            "file-bin": "./file-bin",
            "named-file-bin": "./named-file-bin",
            "map-bin": "./map-bin",
          },
        }),
      ),
      write(
        join(packageDir, "file-bin", "package.json"),
        JSON.stringify({ name: "file-bin", version: "1.0.0", bin: "file-bin.js/" }),
      ),
      write(join(packageDir, "file-bin", "file-bin.js"), script("file-bin")),
      write(
        join(packageDir, "named-file-bin", "package.json"),
        JSON.stringify({
          name: "named-file-bin",
          version: "1.0.0",
          bin: { "named-file-bin": "./bin/named-file-bin.js/" },
        }),
      ),
      write(join(packageDir, "named-file-bin", "bin", "named-file-bin.js"), script("named-file-bin")),
      write(
        join(packageDir, "map-bin", "package.json"),
        JSON.stringify({
          name: "map-bin",
          version: "1.0.0",
          bin: {
            "map-bin-1": "map-bin-1.js//",
            "map-bin-2": "map-bin-2.js\\",
            "map-bin-3": "map-bin-3.js",
          },
        }),
      ),
      write(join(packageDir, "map-bin", "map-bin-1.js"), script("map-bin-1")),
      write(join(packageDir, "map-bin", "map-bin-2.js"), script("map-bin-2")),
      write(join(packageDir, "map-bin", "map-bin-3.js"), script("map-bin-3")),
    ]);

    const expectBins = () => {
      const bin = (name: string) => join(packageDir, "node_modules", ".bin", name);
      expect(bin("file-bin")).toBeValidBin(join("..", "file-bin", "file-bin.js"));
      expect(bin("named-file-bin")).toBeValidBin(join("..", "named-file-bin", "bin", "named-file-bin.js"));
      expect(bin("map-bin-1")).toBeValidBin(join("..", "map-bin", "map-bin-1.js"));
      expect(bin("map-bin-2")).toBeValidBin(join("..", "map-bin", "map-bin-2.js"));
      expect(bin("map-bin-3")).toBeValidBin(join("..", "map-bin", "map-bin-3.js"));
    };

    await runBunInstall(env, packageDir);
    expectBins();

    // The lockfile keeps the targets as written, so linking from it has to normalize them as well.
    await rm(join(packageDir, "node_modules", ".bin"), { recursive: true, force: true });
    await runBunInstall(env, packageDir, { savesLockfile: false });
    expectBins();
  });

  test("bin entries whose value is not a string are skipped, the others are linked", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    // npm (normalize-package-bin) drops an entry whose value is not a string and keeps the rest.
    const script = (name: string) => `#!/usr/bin/env node\nconsole.log("${name}")`;
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "foo",
          dependencies: {
            "one-valid": "./one-valid",
            "two-valid": "./two-valid",
            "none-valid": "./none-valid",
          },
        }),
      ),
      write(
        join(packageDir, "one-valid", "package.json"),
        JSON.stringify({
          name: "one-valid",
          version: "1.0.0",
          bin: { "one-valid-1": "one-valid-1.js", "one-valid-2": 5 },
        }),
      ),
      write(join(packageDir, "one-valid", "one-valid-1.js"), script("one-valid-1")),
      write(
        join(packageDir, "two-valid", "package.json"),
        JSON.stringify({
          name: "two-valid",
          version: "1.0.0",
          bin: { "two-valid-1": "two-valid-1.js", "two-valid-2": { nested: true }, "two-valid-3": "two-valid-3.js" },
        }),
      ),
      write(join(packageDir, "two-valid", "two-valid-1.js"), script("two-valid-1")),
      write(join(packageDir, "two-valid", "two-valid-3.js"), script("two-valid-3")),
      write(
        join(packageDir, "none-valid", "package.json"),
        JSON.stringify({
          name: "none-valid",
          version: "1.0.0",
          bin: { "none-valid-1": null, "none-valid-2": 5 },
        }),
      ),
    ]);

    const expectBins = async () => {
      const bin = (name: string) => join(packageDir, "node_modules", ".bin", name);
      expect(await readdirSorted(join(packageDir, "node_modules", ".bin"))).toHaveBins([
        "one-valid-1",
        "two-valid-1",
        "two-valid-3",
      ]);
      expect(bin("one-valid-1")).toBeValidBin(join("..", "one-valid", "one-valid-1.js"));
      expect(bin("two-valid-1")).toBeValidBin(join("..", "two-valid", "two-valid-1.js"));
      expect(bin("two-valid-3")).toBeValidBin(join("..", "two-valid", "two-valid-3.js"));
    };

    await runBunInstall(env, packageDir, { saveTextLockfile: true });
    await expectBins();

    const lockfile = await file(join(packageDir, "bun.lock")).text();
    expect(lockfile).toContain(
      `"one-valid": ["one-valid@file:one-valid", { "bin": { "one-valid-1": "one-valid-1.js" } }]`,
    );
    expect(lockfile).toContain(
      `"two-valid": ["two-valid@file:two-valid", { "bin": { "two-valid-1": "two-valid-1.js", "two-valid-3": "two-valid-3.js" } }]`,
    );
    expect(lockfile).toContain(`"none-valid": ["none-valid@file:none-valid", {}]`);

    // From the lockfile.
    await rm(join(packageDir, "node_modules", ".bin"), { recursive: true, force: true });
    await runBunInstall(env, packageDir, { savesLockfile: false });
    await expectBins();
  });

  test.serial("root resolution bins", async () => {
    const { packageDir, env } = await setupTest();
    // As of writing this test, the only way to get a root resolution
    // is to migrate a package-lock.json with a root resolution. For now,
    // we'll just mock the bun.lock.

    await Promise.all([
      write(
        join(packageDir, "package.json"),
        JSON.stringify({
          name: "fooooo",
          version: "2.2.2",
          dependencies: {
            "fooooo": ".",
            "no-deps": "1.0.0",
          },
          bin: "fooooo.js",
        }),
      ),
      write(join(packageDir, "fooooo.js"), `#!/usr/bin/env node\nconsole.log("fooooo")`),
      write(
        join(packageDir, "bun.lock"),
        JSON.stringify({
          "lockfileVersion": 0,
          "workspaces": {
            "": {
              "name": "fooooo",
              "dependencies": {
                "fooooo": ".",
                // out of date, no no-deps
              },
            },
          },
          "packages": {
            "fooooo": ["fooooo@root:", { bin: "fooooo.js" }],
          },
        }),
      ),
    ]);

    let { stderr, stdout, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env,
    });

    let err = await stderr.text();
    expect(err).not.toContain("error:");
    expect(err).toContain("Saved lockfile");

    let out = await stdout.text();
    expect(out).toContain("no-deps@1.0.0");

    expect(await exited).toBe(0);

    const firstLockfile = (await Bun.file(join(packageDir, "bun.lock")).text()).replaceAll(
      /localhost:\d+/g,
      "localhost:1234",
    );

    expect(join(packageDir, "node_modules", ".bin", "fooooo")).toBeValidBin(join("..", "fooooo", "fooooo.js"));

    await rm(join(packageDir, "node_modules", ".bin"), { recursive: true, force: true });

    ({ stderr, stdout, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env,
    }));

    err = await stderr.text();
    expect(err).not.toContain("error:");
    expect(err).not.toContain("Saved lockfile");

    out = await stdout.text();
    expect(out).not.toContain("no-deps@1.0.0");

    expect(await exited).toBe(0);

    expect(firstLockfile).toBe(
      (await Bun.file(join(packageDir, "bun.lock")).text()).replaceAll(/localhost:\d+/g, "localhost:1234"),
    );
    expect(firstLockfile).toMatchSnapshot();

    expect(join(packageDir, "node_modules", ".bin", "fooooo")).toBeValidBin(join("..", "fooooo", "fooooo.js"));
  });

  async function runBin(
    packageDir: string,
    env: NodeJS.Dict<string>,
    binName: string,
    expected: string,
    global: boolean,
  ) {
    const args = global ? [`./global-bin-dir/${binName}`] : [bunExe(), binName];
    const result = Bun.spawn({
      cmd: [...args, "--linker=hoisted"],
      stdout: "pipe",
      stderr: "pipe",
      cwd: packageDir,
      env,
    });

    const [out, err, exitCode] = await Promise.all([result.stdout.text(), result.stderr.text(), result.exited]);
    expect({ binName, out, err, exitCode }).toEqual({ binName, out: expected, err: "", exitCode: 0 });
  }

  // Before it appends a bin name, the bin linker writes `<node_modules>/<package>/` and
  // `<node_modules>/.bin/` into two path buffers of MAX_PATH_BYTES (4096 bytes on Linux, 1024 on
  // macOS). A project deep enough for one of them not to fit has to fail like a bin name that does
  // not fit. Windows is left out: its buffer holds more than any path the OS accepts.
  describe.skipIf(isWindows)("directories longer than the path buffer", () => {
    const maxPathBytes = isLinux ? 4096 : 1024;

    // Writes `<dir>/<name>`, a package whose bin is named after it.
    const writeBinPackage = (dir: string, name: string) =>
      Promise.all([
        write(
          join(dir, name, "package.json"),
          JSON.stringify({ name, version: "1.0.0", bin: { [name]: `${name}.js` } }),
        ),
        write(join(dir, name, `${name}.js`), `#!/usr/bin/env node\nconsole.log("${name}")`),
      ]);

    // Directory names of at most 200 bytes which bring `base` to exactly `length` bytes.
    function componentsUpTo(base: string, length: number) {
      const components: string[] = [];
      let remaining = length - Buffer.byteLength(base);
      while (remaining > 0) {
        let len = Math.min(200, remaining - "/".length);
        // Never leave exactly one byte: it would have to be a separator with no name after it.
        if (remaining - "/".length - len === 1) len -= 1;
        components.push(Buffer.alloc(len, "d").toString());
        remaining -= "/".length + len;
      }
      return components;
    }

    // Creates, under `base`, a directory whose `<dir>/<subpath>` is exactly maxPathBytes long. The
    // directory itself fits, so it can be created. Whatever bun creates below `<dir>/<subpath>` does
    // not, so `shorten()` renames the first directory name to one byte before those paths are used.
    function directoryFilledBy(base: string, subpath: string) {
      const components = componentsUpTo(base, maxPathBytes - Buffer.byteLength("/" + subpath));
      const dir = join(base, ...components);
      expect(Buffer.byteLength(join(dir, subpath))).toBe(maxPathBytes);
      mkdirSync(dir, { recursive: true });
      const shorten = async () => {
        await rename(join(base, components[0]), join(base, "x"));
        return join(base, "x", ...components.slice(1));
      };
      return { dir, shorten };
    }

    async function run(args: string[], cwd: string, runEnv: NodeJS.Dict<string>) {
      await using proc = spawn({
        cmd: [bunExe(), ...args],
        cwd,
        stdout: "pipe",
        stderr: "pipe",
        env: runEnv,
      });
      const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { out, err, exitCode };
    }

    // With `has-bin`, `<project>/node_modules/has-bin/` is one byte too long for the buffer. With
    // `a`, the package directory fits and `<project>/node_modules/.bin/` is one byte too long.
    test.each([
      ["package directory", "has-bin", join("node_modules", "has-bin")],
      [".bin directory", "a", join("node_modules", ".bin")],
      ["link in .bin", "a", join("node_modules", ".bin", "a")],
    ])("install reports a %s that does not fit as ENAMETOOLONG", async (_, name, subpath) => {
      const { packageDir, env } = await setupTest();
      await writeBinPackage(packageDir, name);
      const { dir: project, shorten } = directoryFilledBy(packageDir, subpath);
      await write(
        join(project, "package.json"),
        JSON.stringify({ name: "foo", dependencies: { [name]: `file:${join(packageDir, name)}` } }),
      );

      const { out, err, exitCode } = await run(["install"], project, env);
      const shortened = await shorten();

      expect(err).toContain(`error: failed to link ${name}: ENAMETOOLONG`);
      expect(out).not.toContain("installed");
      // The package itself was installed. Only its bin is missing.
      expect(await exists(join(shortened, "node_modules", name, "package.json"))).toBeTrue();
      expect(await exists(join(shortened, "node_modules", ".bin", name))).toBeFalse();
      expect(exitCode).toBe(1);
    });

    // A package is placed from the open `node_modules`, so nothing has to hold the whole path.
    test.skipIf(!isLinux)("install places a scoped package whose @scope directory does not fit", async () => {
      const { packageDir, env } = await setupTest();
      await write(join(packageDir, "scoped", "package.json"), JSON.stringify({ name: "@s/a", version: "1.0.0" }));
      const { dir: project, shorten } = directoryFilledBy(packageDir, join("node_modules", "@s"));
      await write(
        join(project, "package.json"),
        JSON.stringify({ name: "foo", dependencies: { "@s/a": `file:${join(packageDir, "scoped")}` } }),
      );

      const { out, err, exitCode } = await run(["install"], project, env);
      const shortened = await shorten();

      expect(err).not.toContain("error:");
      expect(out).toContain("1 package installed");
      expect(await file(join(shortened, "node_modules", "@s", "a", "package.json")).json()).toEqual({
        name: "@s/a",
        version: "1.0.0",
      });
      expect(exitCode).toBe(0);
    });

    // `bun link` symlinks the package into the global directory's node_modules and links its bins
    // from there, into the global bin directory.
    test("bun link reports a global package directory that does not fit as ENAMETOOLONG", async () => {
      const { packageDir, env } = await setupTest();
      await writeBinPackage(packageDir, "has-bin");
      const { dir: globalDir, shorten } = directoryFilledBy(packageDir, join("node_modules", "has-bin"));
      const globalBinDir = join(packageDir, "global-bin-dir");

      const { out, err, exitCode } = await run(["link"], join(packageDir, "has-bin"), {
        ...env,
        BUN_INSTALL: join(packageDir, "global-install-dir"),
        BUN_INSTALL_GLOBAL_DIR: globalDir,
        BUN_INSTALL_BIN: globalBinDir,
      });
      const shortened = await shorten();

      expect(err).toContain("error: failed to link the package's bin: ENAMETOOLONG");
      expect(out).not.toContain("Success!");
      // The package itself was registered. Only its bin is missing.
      expect(await exists(join(shortened, "node_modules", "has-bin", "package.json"))).toBeTrue();
      expect(await exists(join(globalBinDir, "has-bin"))).toBeFalse();
      expect(exitCode).toBe(1);
    });
  });

  test("it will skip (without errors) if a folder from `directories.bin` does not exist", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "foo",
          dependencies: {
            "missing-directory-bin": "file:missing-directory-bin-1.1.1.tgz",
          },
        }),
      ),
      cp(join(import.meta.dir, "missing-directory-bin-1.1.1.tgz"), join(packageDir, "missing-directory-bin-1.1.1.tgz")),
    ]);

    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env,
    });
    const [out, err, exitCode] = await Promise.all([stdout.text(), stderr.text(), exited]);
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("error:");
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "+ missing-directory-bin@missing-directory-bin-1.1.1.tgz",
      "",
      "1 package installed",
    ]);
    expect(exitCode).toBe(0);

    // the package itself is installed, it just has no bins to link
    expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual(["missing-directory-bin"]);
  });

  describe("bin values longer than the path buffer", () => {
    // Longer than the path buffer (MAX_PATH_BYTES: 96 KiB on Windows, 4 KiB on
    // Linux, 1 KiB on macOS), so on every platform the linker cannot even build
    // the target path.
    const longValue = Buffer.alloc(100_000, "b").toString();
    // Also longer than the buffer as written, but normalizes to a short path.
    const longNormalizingValue = Buffer.alloc(20_000 * "x/../".length, "x/../").toString() + "normalizing-bin.js";
    const script = (name: string) => `#!/usr/bin/env node\nconsole.log("${name}")`;
    const binEntries = (...names: string[]) =>
      names.flatMap(name => (isWindows ? [`${name}.bunx`, `${name}.exe`] : [name])).sort();

    async function setupLongBinTest() {
      const { packageDir, env } = await setupTest();
      async function run(args: string[], { cwd = packageDir, env: runEnv = env } = {}) {
        await using proc = spawn({
          cmd: [bunExe(), ...args],
          cwd,
          stdout: "pipe",
          stderr: "pipe",
          env: runEnv,
        });
        const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        return { out, err, exitCode };
      }
      // Creates `<pkgDir>/bins/<chain>/` holding `entries`. The absolute paths can be
      // too long for the OS to create directly, so descend one component at a time.
      async function createBinChain(pkgDir: string, chain: string[], entries: Record<string, string>) {
        const { err, exitCode } = await run(
          [
            "-e",
            `const fs = require("fs");
           for (const component of process.argv.slice(1)) { fs.mkdirSync(component); process.chdir(component); }
           for (const [name, contents] of Object.entries(${JSON.stringify(entries)})) fs.writeFileSync(name, contents);`,
            "bins",
            ...chain,
          ],
          { cwd: pkgDir },
        );
        expect(err).toBe("");
        expect(exitCode).toBe(0);
      }
      return {
        packageDir,
        env,
        binDir: join(packageDir, "node_modules", ".bin"),
        run,
        install: (linker: "hoisted" | "isolated", cwd = packageDir) => run(["install", `--linker=${linker}`], { cwd }),
        createBinChain,
      };
    }

    // For the tests below that need paths close to the limit (POSIX only: the
    // Windows buffer is far larger than any path the filesystem accepts).
    const maxPathBytes = isMacOS ? 1024 : 4096;
    // Directory components (at most 200 bytes each) that bring `base` to exactly `length` bytes.
    const componentsUpTo = (base: string, length: number, fill: string) => {
      const components: string[] = [];
      let remaining = length - Buffer.byteLength(base);
      while (remaining > 0) {
        let len = Math.min(200, remaining - 1);
        if (remaining - 1 - len === 1) len -= 1;
        components.push(Buffer.alloc(len, fill).toString());
        remaining -= 1 + len;
      }
      return components;
    };
    // Shortens the paths again so that ordinary tools can delete the directory.
    const shortenBinChain = (pkgDir: string, chain: string[]) =>
      rename(join(pkgDir, "bins", chain[0]), join(pkgDir, "bins", "d"));

    for (const linker of ["hoisted", "isolated"] as const) {
      test(`file targets are skipped like missing bins (${linker})`, async () => {
        const { packageDir, binDir, install } = await setupLongBinTest();
        const packageJson = join(packageDir, "package.json");
        // A target this long cannot exist, and the linker silently skips a bin
        // whose target does not exist, so these install without output and the
        // other bins are still linked. Covers the string, single-entry and
        // multi-entry forms of "bin", which are linked by separate code paths.
        await Promise.all([
          write(
            packageJson,
            JSON.stringify({
              name: "foo",
              dependencies: {
                "long-file-bin": "./long-file-bin",
                "long-named-bin": "./long-named-bin",
                "long-map-bin": "./long-map-bin",
                "normalizing-bin": "./normalizing-bin",
              },
            }),
          ),
          write(
            join(packageDir, "long-file-bin", "package.json"),
            JSON.stringify({ name: "long-file-bin", version: "1.0.0", bin: longValue }),
          ),
          write(
            join(packageDir, "long-named-bin", "package.json"),
            JSON.stringify({ name: "long-named-bin", version: "1.0.0", bin: { "long-named-bin": longValue } }),
          ),
          write(
            join(packageDir, "long-map-bin", "package.json"),
            JSON.stringify({
              name: "long-map-bin",
              version: "1.0.0",
              bin: { "long-map-bin-1": longValue, "long-map-bin-2": "long-map-bin-2.js" },
            }),
          ),
          write(join(packageDir, "long-map-bin", "long-map-bin-2.js"), script("long-map-bin-2")),
          write(
            join(packageDir, "normalizing-bin", "package.json"),
            JSON.stringify({
              name: "normalizing-bin",
              version: "1.0.0",
              bin: { "normalizing-bin": longNormalizingValue },
            }),
          ),
          write(join(packageDir, "normalizing-bin", "normalizing-bin.js"), script("normalizing-bin")),
        ]);

        const expectBins = async () => {
          expect(await readdirSorted(binDir)).toEqual(binEntries("long-map-bin-2", "normalizing-bin"));
          if (linker === "hoisted") {
            expect(join(binDir, "long-map-bin-2")).toBeValidBin(join("..", "long-map-bin", "long-map-bin-2.js"));
            expect(join(binDir, "normalizing-bin")).toBeValidBin(join("..", "normalizing-bin", "normalizing-bin.js"));
          }
        };

        let { out, err, exitCode } = await install(linker);
        expect(err).not.toContain("error:");
        expect(err).toContain("Saved lockfile");
        expect(out).toContain("+ long-file-bin@long-file-bin");
        expect(out).toContain("+ long-named-bin@long-named-bin");
        expect(out).toContain("+ long-map-bin@long-map-bin");
        expect(out).toContain("+ normalizing-bin@normalizing-bin");
        expect(exitCode).toBe(0);
        await expectBins();

        // The lockfile stores the values as written, so linking from it hits the same paths.
        await rm(binDir, { recursive: true, force: true });
        ({ err, exitCode } = await install(linker));
        expect(err).not.toContain("error:");
        expect(exitCode).toBe(0);
        await expectBins();
      });

      test(`directories.bin fails with ENAMETOOLONG (${linker})`, async () => {
        const { packageDir, binDir, install } = await setupLongBinTest();
        const packageJson = join(packageDir, "package.json");
        // The linker reports every failure to open a bin directory other than
        // ENOENT, and ENAMETOOLONG is what the OS reports for a directory path it
        // cannot address, so a value that does not fit gets the same error.
        await Promise.all([
          write(
            packageJson,
            JSON.stringify({
              name: "foo",
              dependencies: {
                "long-dir-bin": "./long-dir-bin",
                "ok-bin": "./ok-bin",
              },
            }),
          ),
          write(
            join(packageDir, "long-dir-bin", "package.json"),
            JSON.stringify({ name: "long-dir-bin", version: "1.0.0", directories: { bin: longValue } }),
          ),
          write(
            join(packageDir, "ok-bin", "package.json"),
            JSON.stringify({ name: "ok-bin", version: "1.0.0", bin: { "ok-bin": "ok-bin.js" } }),
          ),
          write(join(packageDir, "ok-bin", "ok-bin.js"), script("ok-bin")),
        ]);

        const { err, exitCode } = await install(linker);
        expect(err).toContain(
          linker === "hoisted"
            ? "error: failed to link long-dir-bin: ENAMETOOLONG"
            : "ENAMETOOLONG: failed to link binaries for package: long-dir-bin@",
        );
        expect(exitCode).toBe(1);

        // The rest of the install still happens.
        expect(await exists(join(packageDir, "node_modules", "ok-bin", "package.json"))).toBeTrue();
        if (linker === "hoisted") {
          expect(await exists(join(packageDir, "node_modules", "long-dir-bin", "package.json"))).toBeTrue();
          expect(await readdirSorted(binDir)).toEqual(binEntries("ok-bin"));
        }
      });
    }

    // The entries of a bin directory are joined onto the directory's path as
    // well, and so is the temporary file used to rewrite a CRLF shebang.
    test.skipIf(isWindows)("entries of a directories.bin close to the path limit", async () => {
      const { packageDir, install, createBinChain } = await setupLongBinTest();
      // Most of the depth goes into the project directory: the `.bin` links are
      // relative, so everything below the package ends up in the link targets,
      // and XFS rejects link targets of 1 KiB or more. The bin directory is then
      // 64 bytes below the limit, so it can be opened. Joined onto it, `short.js`
      // fits, `crlfEntry` fits but the temporary file for its shebang (27 bytes
      // longer) does not, and `longEntry` does not fit at all.
      const project = join(packageDir, ...componentsUpTo(packageDir, maxPathBytes - 768, "p"));
      const pkgDir = join(project, "deep-dir-bin");
      const chain = componentsUpTo(join(project, "node_modules", "deep-dir-bin", "bins"), maxPathBytes - 64, "d");
      const crlfEntry = Buffer.alloc(49, "c").toString() + ".js";
      const crlfScript = `#!/usr/bin/env node\r\nconsole.log("crlf")`;
      const longEntry = Buffer.alloc(128, "e").toString();

      await Promise.all([
        write(join(project, "package.json"), JSON.stringify({ name: "foo", workspaces: ["deep-dir-bin"] })),
        write(
          join(pkgDir, "package.json"),
          JSON.stringify({ name: "deep-dir-bin", version: "1.0.0", directories: { bin: join("bins", ...chain) } }),
        ),
      ]);
      await createBinChain(pkgDir, chain, {
        "short.js": script("short"),
        [crlfEntry]: crlfScript,
        [longEntry]: script("long"),
      });

      try {
        const { err, exitCode } = await install("hoisted", project);
        expect(err).not.toContain("error:");
        expect(exitCode).toBe(0);
        const projectBinDir = join(project, "node_modules", ".bin");
        expect(await readdirSorted(projectBinDir)).toEqual([crlfEntry, "short.js"]);
        expect(join(projectBinDir, "short.js")).toBeValidBin(join("..", "deep-dir-bin", "bins", ...chain, "short.js"));
        expect(join(projectBinDir, crlfEntry)).toBeValidBin(join("..", "deep-dir-bin", "bins", ...chain, crlfEntry));
      } finally {
        await shortenBinChain(pkgDir, chain);
      }
      // Linked, but left as it was since the shebang could not be rewritten in place.
      expect(await file(join(pkgDir, "bins", "d", ...chain.slice(1), crlfEntry)).text()).toBe(crlfScript);
    });

    // The link itself is relative to the bin directory. A global bin directory
    // on another branch of the tree contributes one `..` per component, so the
    // link target can be longer than the target's absolute path.
    test.skipIf(isWindows)("bun link with a link target longer than the path buffer", async () => {
      const { packageDir, env, run, createBinChain } = await setupLongBinTest();
      // As in the previous test, most of the depth has to sit above everything
      // that ends up in a link target that is meant to be created (XFS), so it
      // goes into the global directory itself.
      const globalBase = join(packageDir, "global", "install");
      const globalDir = join(globalBase, ...componentsUpTo(globalBase, maxPathBytes - 768, "g"));
      const pkgDir = join(packageDir, "far-bin");
      // The linker sees the target as <globalDir>/node_modules/far-bin/bins/<chain>/<entry>,
      // 20 bytes below the limit.
      const chain = componentsUpTo(join(globalDir, "node_modules", "far-bin", "bins"), maxPathBytes - 64, "d");
      const entry = Buffer.alloc(43, "e").toString();
      await Promise.all([
        mkdir(globalDir, { recursive: true }),
        write(
          join(pkgDir, "package.json"),
          JSON.stringify({ name: "far-bin", version: "1.0.0", directories: { bin: join("bins", ...chain) } }),
        ),
      ]);
      await createBinChain(pkgDir, chain, { [entry]: script("far") });
      const link = (binDir: string) =>
        run(["link"], {
          cwd: pkgDir,
          env: {
            ...env,
            BUN_INSTALL: join(packageDir, "global"),
            BUN_INSTALL_GLOBAL_DIR: globalDir,
            BUN_INSTALL_BIN: binDir,
          },
        });

      try {
        // Below the global directory the link target drops that common prefix and
        // fits (about 770 bytes), even though the per-component estimate says it
        // might not.
        const nearBinDir = join(globalDir, "a", "b", "c", "d", "e", "bin");
        let { out, err, exitCode } = await link(nearBinDir);
        expect(err).not.toContain("error:");
        expect(out).toContain('Success! Registered "far-bin"');
        expect(exitCode).toBe(0);
        expect(await readdirSorted(nearBinDir)).toEqual([entry]);
        expect(join(nearBinDir, entry)).toBeValidBin(
          join("..", "..", "..", "..", "..", "..", "node_modules", "far-bin", "bins", ...chain, entry),
        );

        // Far enough away for the `..`s to outweigh the prefix they replace: the
        // link target no longer fits, and the OS refuses to create the link.
        const farBinDir = join(
          packageDir,
          ...Array(Math.ceil(Buffer.byteLength(packageDir) / 3) + 40).fill("x"),
          "bin",
        );
        ({ err, exitCode } = await link(farBinDir));
        expect(err).toContain("error: failed to link the package's bin: ENAMETOOLONG");
        expect(exitCode).toBe(1);
        expect(await readdirSorted(farBinDir)).toEqual([]);
      } finally {
        await shortenBinChain(pkgDir, chain);
      }
    });

    // On POSIX a `\` is part of a directory name, so it adds no `..` to the link. With one `..`
    // for each `a` below, the link target is longer than the path buffer.
    test.skipIf(isWindows)("bun link into a bin directory with backslashes in its names", async () => {
      const { packageDir, env, run } = await setupLongBinTest();
      const pkgDir = join(packageDir, "backslash-bin");
      // A name is 255 bytes at most: 128 times `a`.
      const names: string[] = [];
      for (let count = Math.ceil(maxPathBytes / 3); count > 0; count -= 128) {
        names.push(Array(Math.min(count, 128)).fill("a").join("\\"));
      }
      const binDir = join(packageDir, "bin", ...names);
      await Promise.all([
        mkdir(binDir, { recursive: true }),
        write(join(pkgDir, "package.json"), JSON.stringify({ name: "backslash-bin", version: "1.0.0", bin: "cli.js" })),
        write(join(pkgDir, "cli.js"), script("backslash-bin")),
      ]);

      const { out, err, exitCode } = await run(["link"], {
        cwd: pkgDir,
        env: { ...env, BUN_INSTALL: join(packageDir, "global"), BUN_INSTALL_BIN: binDir },
      });
      expect(err).not.toContain("error:");
      expect(out).toContain('Success! Registered "backslash-bin"');
      expect(exitCode).toBe(0);
      const bin = join(binDir, "backslash-bin");
      // One `..` for each directory, and one for `bin`.
      expect(bin).toBeValidBin(
        join(...names.map(() => ".."), "..", "global", "install", "global", "node_modules", "backslash-bin", "cli.js"),
      );
      expect(await file(bin).text()).toBe(script("backslash-bin"));
    });

    test("bun link and bun unlink", async () => {
      const { packageDir, env, run } = await setupLongBinTest();
      // `bun link` links a package's bins into the global bin directory with the
      // same linker, and `bun unlink` is the only caller of its unlink side, which
      // has to open the same bin directory.
      const globalDir = join(packageDir, "global");
      const globalEnv = {
        ...env,
        BUN_INSTALL: globalDir,
        BUN_INSTALL_GLOBAL_DIR: join(globalDir, "install", "global"),
        BUN_INSTALL_BIN: join(globalDir, "bin"),
      };
      const globalBins = () => readdirSorted(join(globalDir, "bin"));
      await Promise.all([
        write(
          join(packageDir, "long-map-bin", "package.json"),
          JSON.stringify({
            name: "long-map-bin",
            version: "1.0.0",
            bin: { "long-map-bin-1": longValue, "long-map-bin-2": "long-map-bin-2.js" },
          }),
        ),
        write(join(packageDir, "long-map-bin", "long-map-bin-2.js"), script("long-map-bin-2")),
        write(
          join(packageDir, "long-dir-bin", "package.json"),
          JSON.stringify({ name: "long-dir-bin", version: "1.0.0", directories: { bin: longValue } }),
        ),
      ]);

      let { out, err, exitCode } = await run(["link"], { cwd: join(packageDir, "long-map-bin"), env: globalEnv });
      expect(err).not.toContain("error:");
      expect(out).toContain('Success! Registered "long-map-bin"');
      expect(exitCode).toBe(0);
      expect(await globalBins()).toEqual(binEntries("long-map-bin-2"));

      ({ out, exitCode } = await run(["unlink"], { cwd: join(packageDir, "long-map-bin"), env: globalEnv }));
      expect(out).toContain('success: unlinked package "long-map-bin"');
      expect(exitCode).toBe(0);
      expect(await globalBins()).toEqual([]);

      // The package is registered before its bins are linked, so the failed link
      // still leaves something for `bun unlink` to remove.
      ({ err, exitCode } = await run(["link"], { cwd: join(packageDir, "long-dir-bin"), env: globalEnv }));
      expect(err).toContain("error: failed to link the package's bin: ENAMETOOLONG");
      expect(exitCode).toBe(1);

      ({ out, exitCode } = await run(["unlink"], { cwd: join(packageDir, "long-dir-bin"), env: globalEnv }));
      expect(out).toContain('success: unlinked package "long-dir-bin"');
      expect(exitCode).toBe(0);
    });
  });

  // An empty `bin` names no file, so the bins come from `directories.bin`. Each path below is
  // longer than the room that a parsed package.json or manifest has for a string that its
  // counting pass missed. The `./` segments drop out of the resolved path, so each one still
  // names the folder in its last segment.
  describe("`directories.bin` next to an empty `bin`", () => {
    const longDirOf = (folder: string) => Buffer.alloc(512, "./").toString() + folder;

    /** Runs `bun install` in `packageDir`, expects it to succeed, and returns `bun.lock`. */
    async function install(packageDir: string, env: NodeJS.Dict<string>, expectedOut: string) {
      await using proc = spawn({
        cmd: [bunExe(), "install", "--save-text-lockfile"],
        cwd: packageDir,
        stdout: "pipe",
        stderr: "pipe",
        env,
      });
      const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ out, err, exitCode, signalCode: proc.signalCode }).toEqual({
        out: expect.stringContaining(expectedOut),
        err: expect.not.stringContaining("error:"),
        exitCode: 0,
        signalCode: null,
      });
      const lockfile = file(join(packageDir, "bun.lock"));
      return (await lockfile.exists()) ? ((Bun.JSONC.parse(await lockfile.text()) as any).packages ?? {}) : undefined;
    }

    test("in the root package.json", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await write(packageJson, JSON.stringify({ name: "foo", bin: "", directories: { bin: longDirOf("bins") } }));

      expect(await install(packageDir, env, "done")).toBeUndefined();
    });

    test("in a folder dependency", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      const binDir = longDirOf("executables");
      await Promise.all([
        write(packageJson, JSON.stringify({ name: "foo", dependencies: { "dir-bin": "./dir-bin" } })),
        write(
          join(packageDir, "dir-bin", "package.json"),
          JSON.stringify({ name: "dir-bin", version: "1.1.1", bin: "", directories: { bin: binDir } }),
        ),
        write(
          join(packageDir, "dir-bin", "executables", "dir-bin-1.js"),
          `#!/usr/bin/env node\nconsole.log("dir-bin-1")`,
        ),
      ]);

      expect(await install(packageDir, env, "1 package installed")).toEqual({
        "dir-bin": ["dir-bin@file:dir-bin", { binDir }],
      });
      expect(join(packageDir, "node_modules", ".bin", "dir-bin-1.js")).toBeValidBin(
        join("..", "dir-bin", "executables", "dir-bin-1.js"),
      );
    });

    test("in a registry manifest", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      const name = "dep-with-directory-bins";
      const binDir = longDirOf("bins");
      await using server = Bun.serve({
        port: 0,
        fetch(request) {
          const { origin, pathname } = new URL(request.url);
          if (pathname.endsWith(".tgz")) {
            return new Response(file(join(import.meta.dir, "registry", "packages", name, `${name}-1.0.0.tgz`)));
          }
          return Response.json({
            name,
            "dist-tags": { latest: "1.0.0" },
            versions: {
              "1.0.0": {
                name,
                version: "1.0.0",
                bin: "",
                directories: { bin: binDir },
                dist: { tarball: `${origin}/${name}-1.0.0.tgz` },
              },
            },
          });
        },
      });
      await Promise.all([
        write(packageJson, JSON.stringify({ name: "foo", dependencies: { [name]: "1.0.0" } })),
        write(
          join(packageDir, "bunfig.toml"),
          Bun.TOML.stringify({ install: { cache: false, registry: server.url.href, linker: "hoisted" } }),
        ),
      ]);

      expect(await install(packageDir, env, "1 package installed")).toEqual({
        [name]: [`${name}@1.0.0`, `${server.url.origin}/${name}-1.0.0.tgz`, { binDir }, ""],
      });
      await runBin(packageDir, env, "directory-bin-1", "directory-bin-1\n", false);
      await runBin(packageDir, env, "directory-bin-2", "directory-bin-2\n", false);
    });
  });

  // A `.bin` has one link per name. With both linkers, the order of precedence is: direct dependencies of the root
  // package or a workspace first, then registry, tarball and git packages before workspace, `file:` and `link:`
  // directories, then the dependency name.
  describe("a bin name that several packages declare", () => {
    // `aaa` sorts before the registry package `what-bin`, `zzz` after it. Both declare its bin.
    const claim = (dir: string, name: string) => ({
      [`${dir}/package.json`]: { name, version: "1.0.0", bin: { "what-bin": "claim.js" } },
      [`${dir}/claim.js`]: "#!/usr/bin/env node\n",
    });
    const registryBin = join("..", "what-bin", "what-bin.js");
    const aaa = join("..", "aaa", "claim.js");
    const zzz = join("..", "zzz", "claim.js");
    const transitive = { "uses-what-bin": "1.0.0" };
    const direct = { "what-bin": "1.0.0" };

    const cases: [title: string, linker: string, files: Record<string, object | string>, bin: string, wins: string][] =
      [
        [
          "a direct file: directory, over a transitive registry package",
          "hoisted",
          {
            "package.json": { name: "foo", dependencies: { ...transitive, zzz: "file:./zzz" } },
            ...claim("zzz", "zzz"),
          },
          "node_modules/.bin/what-bin",
          zzz,
        ],
        [
          "a workspace package, over a transitive registry package",
          "hoisted",
          {
            "package.json": { name: "foo", workspaces: ["packages/*"], dependencies: transitive },
            ...claim("packages/zzz", "zzz"),
          },
          "node_modules/.bin/what-bin",
          zzz,
        ],
        [
          "a tarball that a workspace member depends on, over a transitive registry package",
          "hoisted",
          {
            "package.json": { name: "foo", workspaces: ["packages/*"], dependencies: transitive },
            "packages/app/package.json": { name: "app", dependencies: { zzz: "file:../../zzz.tgz" } },
            "zzz.tgz": claim("package", "zzz"),
          },
          "node_modules/.bin/what-bin",
          zzz,
        ],
        [
          "a direct registry package, over a workspace package",
          "hoisted",
          {
            "package.json": { name: "foo", workspaces: ["packages/*"], dependencies: direct },
            ...claim("packages/aaa", "aaa"),
          },
          "node_modules/.bin/what-bin",
          registryBin,
        ],
        [
          "a direct registry package, over a direct file: directory",
          "hoisted",
          { "package.json": { name: "foo", dependencies: { ...direct, aaa: "file:./aaa" } }, ...claim("aaa", "aaa") },
          "node_modules/.bin/what-bin",
          registryBin,
        ],
        [
          "a registry package that a workspace member depends on, over a workspace package",
          "hoisted",
          {
            "package.json": { name: "foo", workspaces: ["packages/*"] },
            "packages/app/package.json": { name: "app", dependencies: direct },
            ...claim("packages/aaa", "aaa"),
          },
          "node_modules/.bin/what-bin",
          registryBin,
        ],
        [
          // The hoisted copy belongs to the dependency that reached it first, which is the transitive one.
          "a registry package that is both transitive and a member's dependency, over a workspace package",
          "hoisted",
          {
            "package.json": { name: "foo", workspaces: ["packages/*"], dependencies: transitive },
            "packages/app/package.json": { name: "app", dependencies: direct },
            ...claim("packages/aaa", "aaa"),
          },
          "node_modules/.bin/what-bin",
          registryBin,
        ],
        [
          "a workspace package, over a transitive registry package that sorts after it",
          "hoisted",
          {
            "package.json": { name: "foo", workspaces: ["packages/*"], dependencies: transitive },
            ...claim("packages/aaa", "aaa"),
          },
          "node_modules/.bin/what-bin",
          aaa,
        ],
        [
          "a registry package, over a workspace package in a member's .bin",
          "isolated",
          {
            "package.json": { name: "foo", workspaces: ["packages/*"] },
            "packages/app/package.json": { name: "app", dependencies: { ...direct, aaa: "workspace:*" } },
            ...claim("packages/aaa", "aaa"),
          },
          "packages/app/node_modules/.bin/what-bin",
          registryBin,
        ],
        [
          "a registry package, over a file: directory in the root's .bin",
          "isolated",
          { "package.json": { name: "foo", dependencies: { ...direct, aaa: "file:./aaa" } }, ...claim("aaa", "aaa") },
          "node_modules/.bin/what-bin",
          registryBin,
        ],
      ];

    test.each(cases)("is linked to %s (%s)", async (_, linker, files, bin, wins) => {
      const { packageDir, env } = await setupTest();
      const text = (content: object | string) => (typeof content === "string" ? content : JSON.stringify(content));
      await Promise.all(
        Object.entries(files).map(([path, content]) =>
          path.endsWith(".tgz")
            ? Bun.Archive.write(
                join(packageDir, path),
                Object.fromEntries(Object.entries(content).map(([name, member]) => [name, text(member)])),
                { compress: "gzip" },
              )
            : write(join(packageDir, path), text(content)),
        ),
      );

      // The second run finds node_modules in place.
      for (const run of ["fresh", "again"]) {
        await using proc = spawn({
          cmd: [bunExe(), "install", "--linker", linker],
          cwd: packageDir,
          env,
          stdout: "pipe",
          stderr: "pipe",
        });
        const [, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect(err).not.toContain("error:");
        expect(join(packageDir, bin)).toBeValidBin(wins);
        expect({ run, exitCode }).toEqual({ run, exitCode: 0 });
      }
    });

    // `bunx <package>` starts the file of the package itself when another package has the name. So the file gets
    // what a linked bin gets: the mode, and a `#!` line without a carriage return.
    const claimWithCRLF = (dir: string, name: string) => ({
      ...claim(dir, name),
      [`${dir}/claim.js`]: "#!/usr/bin/env node\r\n",
    });
    test
      .skipIf(isWindows)
      .each<[title: string, linker: string, files: Record<string, object | string>, loser: string]>([
        [
          "a workspace package",
          "hoisted",
          {
            "package.json": { name: "foo", workspaces: ["packages/*"], dependencies: direct },
            ...claimWithCRLF("packages/aaa", "aaa"),
          },
          "packages/aaa/claim.js",
        ],
        [
          "a file: directory",
          "hoisted",
          {
            "package.json": { name: "foo", dependencies: { ...direct, aaa: "file:./aaa" } },
            ...claimWithCRLF("aaa", "aaa"),
          },
          "node_modules/aaa/claim.js",
        ],
        [
          "a workspace package in a member's .bin",
          "isolated",
          {
            "package.json": { name: "foo", workspaces: ["packages/*"] },
            "packages/app/package.json": { name: "app", dependencies: { ...direct, aaa: "workspace:*" } },
            ...claimWithCRLF("packages/aaa", "aaa"),
          },
          "packages/aaa/claim.js",
        ],
      ])("the file of %s that does not get it is made executable (%s)", async (_, linker, files, loser) => {
      const { packageDir, env } = await setupTest();
      await Promise.all(
        Object.entries(files).map(([path, content]) =>
          write(join(packageDir, path), typeof content === "string" ? content : JSON.stringify(content)),
        ),
      );

      // The second run finds a tree in which the file is not executable, as an earlier version left it.
      for (const run of ["fresh", "again"]) {
        await using proc = spawn({
          cmd: [bunExe(), "install", "--linker", linker],
          cwd: packageDir,
          env,
          stdout: "pipe",
          stderr: "pipe",
        });
        const [, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect(err).not.toContain("error:");
        expect({
          run,
          ownerExecute: statSync(join(packageDir, loser)).mode & 0o100,
          file: readFileSync(join(packageDir, loser), "utf8"),
          exitCode,
        }).toEqual({ run, ownerExecute: 0o100, file: "#!/usr/bin/env node\n", exitCode: 0 });
        chmodSync(join(packageDir, loser), 0o644);
      }
    });

    test("is linked to the registry package once it's added next to a workspace package", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      const bin = join(packageDir, "node_modules", ".bin", "what-bin");
      await Promise.all([
        write(packageJson, JSON.stringify({ name: "foo", workspaces: ["packages/*"] })),
        ...Object.entries(claim("packages/aaa", "aaa")).map(([path, content]) =>
          write(join(packageDir, path), typeof content === "string" ? content : JSON.stringify(content)),
        ),
      ]);

      await runBunInstall(env, packageDir);
      expect(bin).toBeValidBin(aaa);

      await using proc = spawn({
        cmd: [bunExe(), "add", "what-bin@1.0.0"],
        cwd: packageDir,
        env,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(err).not.toContain("error:");
      expect(bin).toBeValidBin(registryBin);
      expect(exitCode).toBe(0);
    });
  });
});

test.concurrent("--config cli flag works", async () => {
  const { packageDir, env } = await setupTest();
  await Promise.all([
    write(
      join(packageDir, "package.json"),
      JSON.stringify({
        name: "foo",
        dependencies: {
          "no-deps": "1.0.0",
        },
        devDependencies: {
          "a-dep": "1.0.1",
        },
      }),
    ),
    write(
      join(packageDir, "bunfig2.toml"),
      Bun.TOML.stringify({
        install: {
          cache: join(packageDir, ".bun-cache"),
          registry: `http://localhost:${port}/`,
          dev: false,
        },
      }),
    ),
  ]);

  // should install dev dependencies
  let { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "i"],
    cwd: packageDir,
    stdout: "pipe",
    stderr: "pipe",
    env,
  });

  let [out, err, exitCode] = await Promise.all([stdout.text(), stderr.text(), exited]);
  expect(err).toContain("Saved lockfile");
  expect(err).not.toContain("error:");
  expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    expect.stringContaining("+ a-dep@1.0.1"),
    expect.stringContaining("+ no-deps@1.0.0"),
    "",
    "2 packages installed",
  ]);
  expect(exitCode).toBe(0);
  expect(await file(join(packageDir, "node_modules", "a-dep", "package.json")).json()).toEqual({
    name: "a-dep",
    version: "1.0.1",
  });

  await rm(join(packageDir, "node_modules"), { recursive: true, force: true });

  // should not install dev dependencies
  ({ stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "i", "--config=bunfig2.toml"],
    cwd: packageDir,
    stdout: "pipe",
    stderr: "pipe",
    env,
  }));

  [out, err, exitCode] = await Promise.all([stdout.text(), stderr.text(), exited]);
  expect(err).not.toContain("Saved lockfile");
  expect(err).not.toContain("error:");
  expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    "+ no-deps@1.0.0",
    "",
    "1 package installed",
  ]);
  expect(exitCode).toBe(0);
  expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual(["no-deps"]);
});

test.concurrent("it should invalid cached package if package.json is missing", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  await Promise.all([
    write(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: {
          "no-deps": "2.0.0",
        },
      }),
    ),
  ]);

  let { out } = await runBunInstall(env, packageDir);
  expect(out).toContain("+ no-deps@2.0.0");
  const cacheEntry = readdirSync(join(packageDir, ".bun-cache")).find(name => name.startsWith("no-deps@2.0.0@@"))!;

  // node_modules and cache should be populated
  expect(
    await Promise.all([
      readdirSorted(join(packageDir, "node_modules", "no-deps")),
      readdirSorted(join(packageDir, ".bun-cache", cacheEntry)),
    ]),
  ).toEqual([
    ["index.js", "package.json"],
    ["index.js", "package.json"],
  ]);

  // with node_modules package.json deleted, the package should be reinstalled
  await rm(join(packageDir, "node_modules", "no-deps", "package.json"));
  ({ out } = await runBunInstall(env, packageDir, { savesLockfile: false }));
  expect(out).toContain("+ no-deps@2.0.0");

  // another install is a no-op
  ({ out } = await runBunInstall(env, packageDir, { savesLockfile: false }));
  expect(out).not.toContain("+ no-deps@2.0.0");

  // with cache package.json deleted, install is a no-op and cache is untouched
  await rm(join(packageDir, ".bun-cache", cacheEntry, "package.json"));
  ({ out } = await runBunInstall(env, packageDir, { savesLockfile: false }));
  expect(out).not.toContain("+ no-deps@2.0.0");
  expect(
    await Promise.all([
      readdirSorted(join(packageDir, "node_modules", "no-deps")),
      readdirSorted(join(packageDir, ".bun-cache", cacheEntry)),
    ]),
  ).toEqual([["index.js", "package.json"], ["index.js"]]);

  // now with node_modules package.json deleted, the package AND the cache should
  // be repopulated
  await rm(join(packageDir, "node_modules", "no-deps", "package.json"));
  ({ out } = await runBunInstall(env, packageDir, { savesLockfile: false }));
  expect(out).toContain("+ no-deps@2.0.0");
  expect(
    await Promise.all([
      readdirSorted(join(packageDir, "node_modules", "no-deps")),
      readdirSorted(join(packageDir, ".bun-cache", cacheEntry)),
    ]),
  ).toEqual([
    ["index.js", "package.json"],
    ["index.js", "package.json"],
  ]);
});

// The dependency set below includes optional-native, whose optional dependencies include
// native-libc-glibc and native-libc-musl. On Linux the one for the other libc is skipped;
// elsewhere libc is not filtered.
const installsWithOptionalNative = isLinux ? 18 : 19;
const installedCountWithOptionalNative = `${installsWithOptionalNative} packages installed`;
const checkedCountWithOptionalNative = expect.stringContaining(
  `Checked ${installsWithOptionalNative} installs across 23 packages (no changes)`,
);

test.concurrent("it should install with missing bun.lockb, node_modules, and/or cache", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  // first clean install
  await writeFile(
    packageJson,
    JSON.stringify({
      name: "foo",
      version: "1.0.0",
      dependencies: {
        "what-bin": "1.0.0",
        "uses-what-bin": "1.5.0",
        "optional-native": "1.0.0",
        "peer-deps-too": "1.0.0",
        "two-range-deps": "1.0.0",
        "one-fixed-dep": "2.0.0",
        "no-deps-bins": "2.0.0",
        "left-pad": "1.0.0",
        "native": "1.0.0",
        "dep-loop-entry": "1.0.0",
        "dep-with-tags": "3.0.0",
        "dev-deps": "1.0.0",
      },
    }),
  );

  var { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "pipe",
    stderr: "pipe",
    env,
  });

  var err = await stderr.text();
  var out = await stdout.text();
  expect(err).toContain("Saved lockfile");
  expect(err).not.toContain("not found");
  expect(err).not.toContain("error:");
  expect(out.replace(/\s*\[[0-9\.]+m?s\]$/m, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    "+ dep-loop-entry@1.0.0",
    expect.stringContaining("+ dep-with-tags@3.0.0"),
    "+ dev-deps@1.0.0",
    "+ left-pad@1.0.0",
    "+ native@1.0.0",
    "+ no-deps-bins@2.0.0",
    expect.stringContaining("+ one-fixed-dep@2.0.0"),
    "+ optional-native@1.0.0",
    "+ peer-deps-too@1.0.0",
    "+ two-range-deps@1.0.0",
    expect.stringContaining("+ uses-what-bin@1.5.0"),
    expect.stringContaining("+ what-bin@1.0.0"),
    "",
    installedCountWithOptionalNative,
    "",
    "Blocked 1 postinstall. Run `bun pm untrusted` for details.",
    "",
  ]);
  expect(await exited).toBe(0);
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

  let lockfile = parseLockfile(packageDir);
  expect(lockfile).toMatchNodeModulesAt(packageDir);

  // delete node_modules
  await rm(join(packageDir, "node_modules"), { recursive: true, force: true });

  ({ stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "pipe",
    stderr: "pipe",
    env,
  }));

  [err, out] = await Promise.all([stderr.text(), stdout.text()]);

  expect(err).not.toContain("Saved lockfile");
  expect(err).not.toContain("not found");
  expect(err).not.toContain("error:");
  expect(out.replace(/\s*\[[0-9\.]+m?s\]$/m, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    "+ dep-loop-entry@1.0.0",
    expect.stringContaining("+ dep-with-tags@3.0.0"),
    "+ dev-deps@1.0.0",
    "+ left-pad@1.0.0",
    "+ native@1.0.0",
    "+ no-deps-bins@2.0.0",
    "+ one-fixed-dep@2.0.0",
    "+ optional-native@1.0.0",
    "+ peer-deps-too@1.0.0",
    "+ two-range-deps@1.0.0",
    expect.stringContaining("+ uses-what-bin@1.5.0"),
    expect.stringContaining("+ what-bin@1.0.0"),
    "",
    installedCountWithOptionalNative,
    "",
    "Blocked 1 postinstall. Run `bun pm untrusted` for details.",
    "",
  ]);
  expect(await exited).toBe(0);
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

  lockfile = parseLockfile(packageDir);
  expect(lockfile).toMatchNodeModulesAt(packageDir);

  // Iterating more than once matters: this repeatedly re-resolves from a deleted
  // lockfile to catch nondeterministic peer-dep hoisting. Do not collapse to 1.
  for (var i = 0; i < 10; i++) {
    // Situation:
    //
    // Root package has a dependency on one-fixed-dep, peer-deps-too and two-range-deps.
    // Each of these dependencies depends on no-deps.
    //
    // - one-fixed-dep: no-deps@2.0.0
    // - two-range-deps: no-deps@^1.0.0 (will choose 1.1.0)
    // - peer-deps-too: peer no-deps@*
    //
    // We want peer-deps-too to choose the version of no-deps from one-fixed-dep because
    // it's the highest version. It should hoist to the root.

    // delete bun.lockb
    await rm(join(packageDir, "bun.lockb"), { recursive: true, force: true });

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    }));

    [err, out] = await Promise.all([stderr.text(), stdout.text()]);

    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      checkedCountWithOptionalNative,
    ]);

    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
  }

  // delete cache
  await rm(join(packageDir, ".bun-cache"), { recursive: true, force: true });

  ({ stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "pipe",
    stderr: "pipe",
    env,
  }));

  [err, out] = await Promise.all([stderr.text(), stdout.text()]);

  expect(err).not.toContain("Saved lockfile");
  expect(err).not.toContain("not found");
  expect(err).not.toContain("error:");
  expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    checkedCountWithOptionalNative,
  ]);
  expect(await exited).toBe(0);
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

  // delete bun.lockb and cache
  await rm(join(packageDir, "bun.lockb"), { recursive: true, force: true });
  await rm(join(packageDir, ".bun-cache"), { recursive: true, force: true });

  ({ stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "pipe",
    stderr: "pipe",
    env,
  }));

  expect(await exited).toBe(0);
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

  [err, out] = await Promise.all([stderr.text(), stdout.text()]);

  expect(err).toContain("Saved lockfile");
  expect(err).not.toContain("not found");
  expect(err).not.toContain("error:");
  expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    checkedCountWithOptionalNative,
  ]);
});

describe.concurrent("hoisting", async () => {
  // https://github.com/oven-sh/bun/issues/7241
  test("nested dependency is preserved when its parent is reinstalled from an empty cache", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    // `one-fixed-dep@1.0.0` depends on `no-deps@1.0.0`. With `no-deps@2.0.0`
    // at the root, `no-deps@1.0.0` is forced to nest under
    // `node_modules/one-fixed-dep/node_modules/no-deps`.
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: {
          "one-fixed-dep": "1.0.0",
          "no-deps": "2.0.0",
        },
      }),
    );

    await runBunInstall(env, packageDir);

    const nestedPkg = join(packageDir, "node_modules", "one-fixed-dep", "node_modules", "no-deps", "package.json");
    expect(await file(nestedPkg).json()).toMatchObject({ name: "no-deps", version: "1.0.0" });

    // Simulate a CI build cache restore: node_modules survives, the install
    // cache does not, and the parent package needs a reinstall.
    await rm(join(packageDir, ".bun-cache"), { recursive: true, force: true });
    await rm(join(packageDir, "node_modules", "one-fixed-dep", "package.json"));

    // The nested child is still correct on disk. The bug was that the installer
    // verified it before `one-fixed-dep` had finished re-downloading, marked it
    // as done, and then the parent reinstall deleted `one-fixed-dep/` wholesale.
    await runBunInstall(env, packageDir, { savesLockfile: false });

    expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toMatchObject({
      name: "no-deps",
      version: "2.0.0",
    });
    expect(await file(join(packageDir, "node_modules", "one-fixed-dep", "package.json")).json()).toMatchObject({
      name: "one-fixed-dep",
      version: "1.0.0",
    });
    expect(await file(nestedPkg).json()).toMatchObject({
      name: "no-deps",
      version: "1.0.0",
    });

    const lockfile = parseLockfile(packageDir);
    expect(lockfile).toMatchNodeModulesAt(packageDir);
  });

  // https://github.com/oven-sh/bun/issues/16968
  test("nested dependency is preserved when its parent changes version via lockfile", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    // has-bin-entries@1.0.0 and @2.0.0 both depend on no-deps@1.0.0. With
    // no-deps@2.0.0 at the root, no-deps@1.0.0 nests under has-bin-entries.

    // First produce the "after git pull" lockfile: has-bin-entries@2.0.0.
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: { "has-bin-entries": "2.0.0", "no-deps": "2.0.0" },
      }),
    );
    await runBunInstall(env, packageDir);

    const nested = join(packageDir, "node_modules", "has-bin-entries", "node_modules", "no-deps", "package.json");
    expect(await file(nested).json()).toMatchObject({ name: "no-deps", version: "1.0.0" });

    const savedLockb = await file(join(packageDir, "bun.lockb")).arrayBuffer();
    const savedPkgJson = await file(packageJson).text();

    // Now produce the "before git pull" on-disk state: has-bin-entries@1.0.0.
    await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
    await rm(join(packageDir, "bun.lockb"), { force: true });
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: { "has-bin-entries": "1.0.0", "no-deps": "2.0.0" },
      }),
    );
    await runBunInstall(env, packageDir);
    expect(await file(join(packageDir, "node_modules", "has-bin-entries", "package.json")).json()).toMatchObject({
      version: "1.0.0",
    });
    expect(await file(nested).json()).toMatchObject({ name: "no-deps", version: "1.0.0" });

    // Simulate `git pull`: lockfile + package.json now say 2.0.0, node_modules is
    // still at 1.0.0. Clear the cache so has-bin-entries@2.0.0 is downloaded
    // during the install loop (the lockfile matches, so the resolve-phase
    // prefetch is skipped).
    await writeFile(join(packageDir, "bun.lockb"), new Uint8Array(savedLockb));
    await writeFile(packageJson, savedPkgJson);
    await rm(join(packageDir, ".bun-cache"), { recursive: true, force: true });

    const { err } = await runBunInstall(env, packageDir, { savesLockfile: false });
    expect(err).not.toContain("Saved lockfile");

    expect(await file(join(packageDir, "node_modules", "has-bin-entries", "package.json")).json()).toMatchObject({
      version: "2.0.0",
    });
    expect(await file(nested).json()).toMatchObject({ name: "no-deps", version: "1.0.0" });

    const lockfile = parseLockfile(packageDir);
    expect(lockfile).toMatchNodeModulesAt(packageDir);
  });

  test("a nested dependency isn't touched when only an unrelated root sibling is reinstalled", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: {
          "one-fixed-dep": "1.0.0",
          "no-deps": "2.0.0",
        },
      }),
    );
    await runBunInstall(env, packageDir);

    const nested = join(packageDir, "node_modules", "one-fixed-dep", "node_modules", "no-deps", "package.json");
    const { ino } = await lstat(nested);

    // Only the root `no-deps@2.0.0` needs a reinstall. `one-fixed-dep/` is not
    // being replaced, so the nested `no-deps@1.0.0` inside it must still be
    // skipped as installed rather than downloaded again.
    await rm(join(packageDir, ".bun-cache"), { recursive: true, force: true });
    await rm(join(packageDir, "node_modules", "no-deps", "package.json"));

    const { out } = await runBunInstall(env, packageDir, { savesLockfile: false });
    expect(out).toContain("1 package installed");

    expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toMatchObject({
      name: "no-deps",
      version: "2.0.0",
    });
    expect((await lstat(nested)).ino).toBe(ino);

    const lockfile = parseLockfile(packageDir);
    expect(lockfile).toMatchNodeModulesAt(packageDir);
  });

  test("dependencies nested two levels below a reinstalled package are reinstalled", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    // See registry/packages/create-two-level-nest-package.ts for the layout.
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: {
          "two-level-nest": "1.0.0",
          "one-fixed-dep": "2.0.0",
          "no-deps": "2.0.0",
        },
      }),
    );
    await runBunInstall(env, packageDir);

    const nestedDir = join(packageDir, "node_modules", "two-level-nest", "node_modules");
    const expected = async () => ({
      "one-fixed-dep": (await file(join(nestedDir, "one-fixed-dep", "package.json")).json()).version,
      "no-deps": (await file(join(nestedDir, "no-deps", "package.json")).json()).version,
      "one-fixed-dep/no-deps": (
        await file(join(nestedDir, "one-fixed-dep", "node_modules", "no-deps", "package.json")).json()
      ).version,
    });
    expect(await expected()).toEqual({
      "one-fixed-dep": "1.0.0",
      "no-deps": "1.1.0",
      "one-fixed-dep/no-deps": "1.0.0",
    });

    // Reinstalling `two-level-nest` replaces its whole folder. The package
    // under `two-level-nest/node_modules/one-fixed-dep/node_modules` is only
    // marked through its parent tree, not by a direct entry in the root's.
    await rm(join(packageDir, ".bun-cache"), { recursive: true, force: true });
    await rm(join(packageDir, "node_modules", "two-level-nest", "package.json"));

    const { out } = await runBunInstall(env, packageDir, { savesLockfile: false });
    expect(out).toContain("4 packages installed");

    expect(await expected()).toEqual({
      "one-fixed-dep": "1.0.0",
      "no-deps": "1.1.0",
      "one-fixed-dep/no-deps": "1.0.0",
    });

    const lockfile = parseLockfile(packageDir);
    expect(lockfile).toMatchNodeModulesAt(packageDir);
  });

  test("recreating a workspace link doesn't touch the workspace's nested dependencies", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({ name: "foo", workspaces: ["packages/*"], dependencies: { "no-deps": "2.0.0" } }),
    );
    await mkdir(join(packageDir, "packages", "ws"), { recursive: true });
    await writeFile(
      join(packageDir, "packages", "ws", "package.json"),
      JSON.stringify({ name: "ws", version: "1.0.0", dependencies: { "no-deps": "1.0.0" } }),
    );
    await runBunInstall(env, packageDir);

    // `node_modules/ws` is a link to `packages/ws`, so its nested `no-deps`
    // lives in `packages/ws/node_modules` and survives the link being redone.
    const nested = join(packageDir, "packages", "ws", "node_modules", "no-deps", "package.json");
    expect(await file(nested).json()).toMatchObject({ name: "no-deps", version: "1.0.0" });
    const { ino } = await lstat(nested);

    await rm(join(packageDir, "node_modules", "ws"), { recursive: true, force: true });

    const { out } = await runBunInstall(env, packageDir, { savesLockfile: false });
    expect(out).toContain("1 package installed");

    expect(await file(join(packageDir, "node_modules", "ws", "package.json")).json()).toMatchObject({ name: "ws" });
    expect((await lstat(nested)).ino).toBe(ino);

    const lockfile = parseLockfile(packageDir);
    expect(lockfile).toMatchNodeModulesAt(packageDir);
  });

  test("dependency nested in a reinstalled file: dependency of a workspace is reinstalled", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({ name: "foo", workspaces: ["packages/*"], dependencies: { "no-deps": "2.0.0" } }),
    );
    await mkdir(join(packageDir, "packages", "ws"), { recursive: true });
    await mkdir(join(packageDir, "local-dep"));
    await writeFile(
      join(packageDir, "local-dep", "package.json"),
      JSON.stringify({ name: "local-dep", version: "1.0.0", dependencies: { "no-deps": "1.0.0" } }),
    );
    await writeFile(
      join(packageDir, "packages", "ws", "package.json"),
      JSON.stringify({
        name: "ws",
        version: "1.0.0",
        dependencies: { "local-dep": "file:../../local-dep", "no-deps": "1.1.0" },
      }),
    );
    await runBunInstall(env, packageDir);

    // Unlike a workspace, a file: dependency of a workspace is copied into its
    // node_modules, so reinstalling it replaces the folder and the no-deps@1.0.0
    // nested inside it (neither no-deps above it satisfies local-dep).
    const wsNodeModules = join(packageDir, "packages", "ws", "node_modules");
    const nested = join(wsNodeModules, "local-dep", "node_modules", "no-deps", "package.json");
    expect(await file(join(wsNodeModules, "no-deps", "package.json")).json()).toMatchObject({ version: "1.1.0" });
    expect(await file(nested).json()).toMatchObject({ name: "no-deps", version: "1.0.0" });

    // The root no-deps@2.0.0 has to be downloaded again, so the root tree is
    // still pending while local-dep is found stale, and local-dep's own
    // reinstall is held back until after its nested tree has been visited.
    await rm(join(packageDir, ".bun-cache"), { recursive: true, force: true });
    await rm(join(packageDir, "node_modules", "no-deps", "package.json"));
    await rm(join(wsNodeModules, "local-dep", "package.json"));

    const { out } = await runBunInstall(env, packageDir, { savesLockfile: false });
    expect(out).toContain("3 packages installed");

    expect(await file(join(wsNodeModules, "local-dep", "package.json")).json()).toMatchObject({ name: "local-dep" });
    expect(await file(nested).json()).toMatchObject({ name: "no-deps", version: "1.0.0" });

    const lockfile = parseLockfile(packageDir);
    expect(lockfile).toMatchNodeModulesAt(packageDir);
  });

  // Compare the exact version: `toContain("1.0.1")` also matches "1.0.10".
  async function hoistedADepVersion(packageDir: string): Promise<string> {
    return (await file(join(packageDir, "node_modules", "a-dep", "package.json")).json()).version;
  }

  var tests: any = [
    {
      situation: "1.0.0 - 1.0.10 is in order",
      dependencies: {
        "uses-a-dep-1": "1.0.0",
        "uses-a-dep-2": "1.0.0",
        "uses-a-dep-3": "1.0.0",
        "uses-a-dep-4": "1.0.0",
        "uses-a-dep-5": "1.0.0",
        "uses-a-dep-6": "1.0.0",
        "uses-a-dep-7": "1.0.0",
        "uses-a-dep-8": "1.0.0",
        "uses-a-dep-9": "1.0.0",
        "uses-a-dep-10": "1.0.0",
      },
      expected: "1.0.1",
    },
    {
      situation: "1.0.1 in the middle",
      dependencies: {
        "uses-a-dep-2": "1.0.0",
        "uses-a-dep-3": "1.0.0",
        "uses-a-dep-4": "1.0.0",
        "uses-a-dep-5": "1.0.0",
        "uses-a-dep-6": "1.0.0",
        "uses-a-dep-7": "1.0.0",
        "uses-a-dep-1": "1.0.0",
        "uses-a-dep-8": "1.0.0",
        "uses-a-dep-9": "1.0.0",
        "uses-a-dep-10": "1.0.0",
      },
      expected: "1.0.1",
    },
    {
      situation: "1.0.1 is missing",
      dependencies: {
        "uses-a-dep-2": "1.0.0",
        "uses-a-dep-3": "1.0.0",
        "uses-a-dep-4": "1.0.0",
        "uses-a-dep-5": "1.0.0",
        "uses-a-dep-6": "1.0.0",
        "uses-a-dep-7": "1.0.0",
        "uses-a-dep-8": "1.0.0",
        "uses-a-dep-9": "1.0.0",
        "uses-a-dep-10": "1.0.0",
      },
      expected: "1.0.10",
    },
    {
      situation: "1.0.10 and 1.0.1 are missing",
      dependencies: {
        "uses-a-dep-2": "1.0.0",
        "uses-a-dep-3": "1.0.0",
        "uses-a-dep-4": "1.0.0",
        "uses-a-dep-5": "1.0.0",
        "uses-a-dep-6": "1.0.0",
        "uses-a-dep-7": "1.0.0",
        "uses-a-dep-8": "1.0.0",
        "uses-a-dep-9": "1.0.0",
      },
      expected: "1.0.2",
    },
    {
      situation: "1.0.10 is missing and 1.0.1 is last",
      dependencies: {
        "uses-a-dep-2": "1.0.0",
        "uses-a-dep-3": "1.0.0",
        "uses-a-dep-4": "1.0.0",
        "uses-a-dep-5": "1.0.0",
        "uses-a-dep-6": "1.0.0",
        "uses-a-dep-7": "1.0.0",
        "uses-a-dep-8": "1.0.0",
        "uses-a-dep-9": "1.0.0",
        "uses-a-dep-1": "1.0.0",
      },
      expected: "1.0.1",
    },
  ];

  for (const { dependencies, expected, situation } of tests) {
    test(`it should hoist ${expected} when ${situation}`, async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          dependencies,
        }),
      );

      var { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "pipe",
        stderr: "pipe",
        env,
      });

      var err = await stderr.text();
      var out = await stdout.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      for (const dep of Object.keys(dependencies)) {
        expect(out).toContain(`+ ${dep}@${dependencies[dep]}`);
      }
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

      expect(await hoistedADepVersion(packageDir)).toBe(expected);

      await rm(join(packageDir, "bun.lockb"));

      ({ stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "pipe",
        stderr: "pipe",
        env,
      }));

      err = await stderr.text();
      out = await stdout.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(out).not.toContain("package installed");
      expect(out).toContain(`Checked ${Object.keys(dependencies).length * 2} installs across`);
      expect(await exited).toBe(0);
    });
  }

  describe("peers", async () => {
    var peerTests: any = [
      {
        situation: "peer 1.0.2",
        dependencies: {
          "uses-a-dep-1": "1.0.0",
          "uses-a-dep-2": "1.0.0",
          "uses-a-dep-3": "1.0.0",
          "uses-a-dep-4": "1.0.0",
          "uses-a-dep-5": "1.0.0",
          "uses-a-dep-6": "1.0.0",
          "uses-a-dep-7": "1.0.0",
          "uses-a-dep-8": "1.0.0",
          "uses-a-dep-9": "1.0.0",
          "uses-a-dep-10": "1.0.0",
          "peer-a-dep-1-0-2": "1.0.0",
        },
        expected: "1.0.2",
      },
      {
        situation: "peer >= 1.0.2",
        dependencies: {
          "uses-a-dep-1": "1.0.0",
          "uses-a-dep-2": "1.0.0",
          "uses-a-dep-3": "1.0.0",
          "uses-a-dep-4": "1.0.0",
          "uses-a-dep-5": "1.0.0",
          "uses-a-dep-6": "1.0.0",
          "uses-a-dep-7": "1.0.0",
          "uses-a-dep-8": "1.0.0",
          "uses-a-dep-9": "1.0.0",
          "uses-a-dep-10": "1.0.0",
          "peer-a-dep-gte-1-0-2": "1.0.0",
        },
        expected: "1.0.10",
      },
      {
        situation: "peer ^1.0.2",
        dependencies: {
          "uses-a-dep-1": "1.0.0",
          "uses-a-dep-2": "1.0.0",
          "uses-a-dep-3": "1.0.0",
          "uses-a-dep-4": "1.0.0",
          "uses-a-dep-5": "1.0.0",
          "uses-a-dep-6": "1.0.0",
          "uses-a-dep-7": "1.0.0",
          "uses-a-dep-8": "1.0.0",
          "uses-a-dep-9": "1.0.0",
          "uses-a-dep-10": "1.0.0",
          "peer-a-dep-caret-1-0-2": "1.0.0",
        },
        expected: "1.0.10",
      },
      {
        situation: "peer ~1.0.2",
        dependencies: {
          "uses-a-dep-1": "1.0.0",
          "uses-a-dep-2": "1.0.0",
          "uses-a-dep-3": "1.0.0",
          "uses-a-dep-4": "1.0.0",
          "uses-a-dep-5": "1.0.0",
          "uses-a-dep-6": "1.0.0",
          "uses-a-dep-7": "1.0.0",
          "uses-a-dep-8": "1.0.0",
          "uses-a-dep-9": "1.0.0",
          "uses-a-dep-10": "1.0.0",
          "peer-a-dep-tilde-1-0-2": "1.0.0",
        },
        expected: "1.0.10",
      },
      {
        situation: "peer *",
        dependencies: {
          "uses-a-dep-1": "1.0.0",
          "uses-a-dep-2": "1.0.0",
          "uses-a-dep-3": "1.0.0",
          "uses-a-dep-4": "1.0.0",
          "uses-a-dep-5": "1.0.0",
          "uses-a-dep-6": "1.0.0",
          "uses-a-dep-7": "1.0.0",
          "uses-a-dep-8": "1.0.0",
          "uses-a-dep-9": "1.0.0",
          "uses-a-dep-10": "1.0.0",
          "peer-a-dep-star": "1.0.0",
        },
        // `*` is satisfied by every a-dep in the tree, so the peer takes the
        // highest one, regardless of which manifest the registry returned first.
        expected: "1.0.10",
      },
      {
        situation: "peer * and peer 1.0.2",
        dependencies: {
          "uses-a-dep-1": "1.0.0",
          "uses-a-dep-2": "1.0.0",
          "uses-a-dep-3": "1.0.0",
          "uses-a-dep-4": "1.0.0",
          "uses-a-dep-5": "1.0.0",
          "uses-a-dep-6": "1.0.0",
          "uses-a-dep-7": "1.0.0",
          "uses-a-dep-8": "1.0.0",
          "uses-a-dep-9": "1.0.0",
          "uses-a-dep-10": "1.0.0",
          "peer-a-dep-1-0-2": "1.0.0",
          "peer-a-dep-star": "1.0.0",
        },
        expected: "1.0.2",
      },
    ];
    for (const { dependencies, expected, situation } of peerTests) {
      test(`it should hoist ${expected} when ${situation}`, async () => {
        const { packageDir, packageJson, env } = await setupTest();
        await writeFile(
          packageJson,
          JSON.stringify({
            name: "foo",
            dependencies,
          }),
        );

        var { stdout, stderr, exited } = spawn({
          cmd: [bunExe(), "install"],
          cwd: packageDir,
          stdout: "pipe",
          stdin: "pipe",
          stderr: "pipe",
          env,
        });

        var err = await stderr.text();
        var out = await stdout.text();
        expect(err).toContain("Saved lockfile");
        expect(err).not.toContain("not found");
        expect(err).not.toContain("error:");
        for (const dep of Object.keys(dependencies)) {
          expect(out).toContain(`+ ${dep}@${dependencies[dep]}`);
        }
        expect(await exited).toBe(0);
        assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

        expect(await hoistedADepVersion(packageDir)).toBe(expected);

        await rm(join(packageDir, "bun.lockb"));

        ({ stdout, stderr, exited } = spawn({
          cmd: [bunExe(), "install"],
          cwd: packageDir,
          stdout: "pipe",
          stdin: "pipe",
          stderr: "pipe",
          env,
        }));

        err = await stderr.text();
        out = await stdout.text();
        expect(err).toContain("Saved lockfile");
        expect(err).not.toContain("not found");
        expect(err).not.toContain("error:");
        // re-resolving without a lockfile must land on the same tree
        expect(out).toMatch(/Checked \d+ installs across \d+ packages \(no changes\)/);
        expect(await exited).toBe(0);
        assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

        expect(await hoistedADepVersion(packageDir)).toBe(expected);

        await rm(join(packageDir, "node_modules"), { recursive: true, force: true });

        ({ stdout, stderr, exited } = spawn({
          cmd: [bunExe(), "install"],
          cwd: packageDir,
          stdout: "pipe",
          stdin: "pipe",
          stderr: "pipe",
          env,
        }));

        err = await stderr.text();
        out = await stdout.text();
        expect(err).not.toContain("Saved lockfile");
        expect(err).not.toContain("not found");
        expect(err).not.toContain("error:");
        for (const dep of Object.keys(dependencies)) {
          expect(out).toContain(`+ ${dep}@${dependencies[dep]}`);
        }
        expect(out).toMatch(/\d+ packages installed/);
        expect(await exited).toBe(0);
        assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

        expect(await hoistedADepVersion(packageDir)).toBe(expected);
      });
    }

    test("peer * hoists the same version no matter which manifest the registry answers first", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      // Proxy in front of the registry that forces the arrival order seen on slow
      // CI machines: peer-a-dep-star's manifest arrives after bun has read the
      // manifest of a uses-a-dep-N (only those lead to a-dep), and
      // uses-a-dep-10's manifest (the one pinning a-dep@1.0.10) arrives after
      // peer-a-dep-star has been processed. Each held response is released by
      // a request bun only makes once the earlier step has happened, so no
      // timers are involved.
      const upstream = registryUrl().replace(/\/$/, "");
      const aDepRequested = Promise.withResolvers<void>();
      const peerTarballRequested = Promise.withResolvers<void>();
      using proxy = Bun.serve({
        port: 0,
        // The held responses stay open until bun reaches the next step.
        idleTimeout: 0,
        async fetch(req) {
          const { pathname } = new URL(req.url);
          const isTarball = pathname.includes("/-/");
          if (pathname === "/a-dep") aDepRequested.resolve();
          if (pathname.startsWith("/peer-a-dep-star/-/")) peerTarballRequested.resolve();
          if (pathname === "/peer-a-dep-star") await aDepRequested.promise;
          if (pathname === "/uses-a-dep-10") await peerTarballRequested.promise;

          const res = await fetch(upstream + pathname, { headers: { accept: req.headers.get("accept") ?? "*/*" } });
          if (isTarball) return new Response(await res.arrayBuffer(), { status: res.status });
          // Tarball urls inside the manifests point at the registry; keep every request on the proxy.
          return new Response((await res.text()).replaceAll(upstream, proxy.url.origin), {
            status: res.status,
            headers: { "content-type": "application/json" },
          });
        },
      });

      const dependencies: Record<string, string> = { "peer-a-dep-star": "1.0.0" };
      for (let i = 1; i <= 10; i++) dependencies[`uses-a-dep-${i}`] = "1.0.0";
      await writeFile(packageJson, JSON.stringify({ name: "foo", dependencies }));

      await using proc = spawn({
        cmd: [bunExe(), "install", "--registry", proxy.url.href],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "pipe",
        stderr: "pipe",
        env,
      });
      const [err, out, exitCode] = await Promise.all([proc.stderr.text(), proc.stdout.text(), proc.exited]);
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("error:");
      expect(out).toContain("21 packages installed");
      expect(exitCode).toBe(0);

      expect(await hoistedADepVersion(packageDir)).toBe("1.0.10");
    });

    test("peer * binds to the same version when bun.lock is loaded as when it was resolved", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      // Nothing above `peer-a-dep-star` provides a-dep, so the isolated linker
      // installs the peer from the version the edge resolved to and keys the
      // store entry by it. The root of the printed tree holds a-dep@1.0.1 (from
      // uses-a-dep-1), while the resolver picks the highest a-dep, 1.0.5. The
      // second install loads bun.lock and has to arrive at the same 1.0.5, or it
      // creates a second store entry for peer-a-dep-star.
      await Promise.all([
        write(
          packageJson,
          JSON.stringify({
            name: "foo",
            workspaces: ["packages/*"],
            dependencies: { "uses-a-dep-1": "1.0.0", "uses-a-dep-5": "1.0.0" },
          }),
        ),
        write(
          join(packageDir, "packages", "pkg", "package.json"),
          JSON.stringify({ name: "pkg", dependencies: { "peer-a-dep-star": "1.0.0" } }),
        ),
      ]);
      const store = join(packageDir, "node_modules", ".bun");

      async function install() {
        await using proc = spawn({
          cmd: [bunExe(), "install", "--save-text-lockfile", "--linker", "isolated"],
          cwd: packageDir,
          stdout: "pipe",
          stdin: "pipe",
          stderr: "pipe",
          env,
        });
        const [err, out, exitCode] = await Promise.all([proc.stderr.text(), proc.stdout.text(), proc.exited]);
        expect(err).not.toContain("error:");
        expect(exitCode).toBe(0);
        return {
          err,
          out,
          entries: (await readdirSorted(store)).filter(entry => entry.startsWith("peer-a-dep-star@")),
        };
      }

      const first = await install();
      expect(first.err).toContain("Saved lockfile");
      expect(first.entries).toHaveLength(1);
      expect(await file(join(store, first.entries[0], "node_modules", "a-dep", "package.json")).json()).toMatchObject({
        version: "1.0.5",
      });

      const second = await install();
      expect(second.err).not.toContain("Saved lockfile");
      expect(second.out).toContain("(no changes)");
      expect(second.entries).toEqual(first.entries);
    });
  });

  test("hoisting/using incorrect peer dep after install", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: {
          "peer-deps-fixed": "1.0.0",
          "no-deps": "1.0.0",
        },
      }),
    );

    var { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install", "--verbose"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    var err = await stderr.text();
    var out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    expect(err).not.toContain("incorrect peer dependency");

    expect(
      out
        .replace(/\s*\[[0-9\.]+m?s\]\s*$/, "")
        .split(/\r?\n/)
        .slice(-4),
    ).toEqual([expect.stringContaining("+ no-deps@1.0.0"), "+ peer-deps-fixed@1.0.0", "", "2 packages installed"]);

    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toEqual({
      name: "no-deps",
      version: "1.0.0",
    } as any);
    expect(await file(join(packageDir, "node_modules", "peer-deps-fixed", "package.json")).json()).toEqual({
      name: "peer-deps-fixed",
      version: "1.0.0",
      peerDependencies: {
        "no-deps": "^1.0.0",
      },
    } as any);
    expect(await exists(join(packageDir, "node_modules", "peer-deps-fixed", "node_modules"))).toBeFalse();

    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: {
          "peer-deps-fixed": "1.0.0",
          "no-deps": "2.0.0",
        },
      }),
    );

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    }));

    err = await stderr.text();
    out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");

    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "+ no-deps@2.0.0",
      "",
      "1 package installed",
    ]);

    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toEqual({
      name: "no-deps",
      version: "2.0.0",
    } as any);
    expect(await file(join(packageDir, "node_modules", "peer-deps-fixed", "package.json")).json()).toEqual({
      name: "peer-deps-fixed",
      version: "1.0.0",
      peerDependencies: {
        "no-deps": "^1.0.0",
      },
    } as any);
    expect(await exists(join(packageDir, "node_modules", "peer-deps-fixed", "node_modules"))).toBeFalse();
  });

  test("root workspace (other than root) dependency will not hoist incorrect peer", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "foo",
          workspaces: ["bar"],
        }),
      ),
      write(
        join(packageDir, "bar", "package.json"),
        JSON.stringify({
          name: "bar",
          dependencies: {
            "peer-deps-fixed": "1.0.0",
            "no-deps": "1.0.0",
          },
        }),
      ),
    ]);

    let { exited, stdout } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stderr: "ignore",
      stdout: "pipe",
      env,
    });

    let out = await stdout.text();
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "3 packages installed",
    ]);
    expect(await exited).toBe(0);

    // now run the install again but from the workspace and with `no-deps@2.0.0`
    await write(
      join(packageDir, "bar", "package.json"),
      JSON.stringify({
        name: "bar",
        dependencies: {
          "peer-deps-fixed": "1.0.0",
          "no-deps": "2.0.0",
        },
      }),
    );

    ({ exited, stdout } = spawn({
      cmd: [bunExe(), "install"],
      cwd: join(packageDir, "bar"),
      stderr: "ignore",
      stdout: "pipe",
      env,
    }));

    out = await stdout.text();
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "+ no-deps@2.0.0",
      "",
      "2 packages installed",
    ]);
    expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toMatchObject({
      version: "2.0.0",
    });
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
  });

  test("hoisting/using incorrect peer dep on initial install", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: {
          "peer-deps-fixed": "1.0.0",
          "no-deps": "2.0.0",
        },
      }),
    );

    var { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install", "--verbose"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    var err = await stderr.text();
    var out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    expect(err).toContain("incorrect peer dependency");

    expect(
      out
        .replace(/\s*\[[0-9\.]+m?s\]\s*$/, "")
        .split(/\r?\n/)
        .slice(-4),
    ).toEqual(["+ no-deps@2.0.0", "+ peer-deps-fixed@1.0.0", "", "2 packages installed"]);

    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toEqual({
      name: "no-deps",
      version: "2.0.0",
    } as any);
    expect(await file(join(packageDir, "node_modules", "peer-deps-fixed", "package.json")).json()).toEqual({
      name: "peer-deps-fixed",
      version: "1.0.0",
      peerDependencies: {
        "no-deps": "^1.0.0",
      },
    } as any);
    expect(await exists(join(packageDir, "node_modules", "peer-deps-fixed", "node_modules"))).toBeFalse();

    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: {
          "peer-deps-fixed": "1.0.0",
          "no-deps": "1.0.0",
        },
      }),
    );

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    }));

    err = await stderr.text();
    out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");

    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      expect.stringContaining("+ no-deps@1.0.0"),
      "",
      "1 package installed",
    ]);

    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toEqual({
      name: "no-deps",
      version: "1.0.0",
    } as any);
    expect(await file(join(packageDir, "node_modules", "peer-deps-fixed", "package.json")).json()).toEqual({
      name: "peer-deps-fixed",
      version: "1.0.0",
      peerDependencies: {
        "no-deps": "^1.0.0",
      },
    } as any);
    expect(await exists(join(packageDir, "node_modules", "peer-deps-fixed", "node_modules"))).toBeFalse();
  });

  // The layout decides which copy of a peer a package loads, so the range is checked against the layout, by the
  // install that resolved something (#7403).
  describe.each(["hoisted", "isolated"] as const)("a peer that gets a version outside its range, %s linker", linker => {
    async function project(files: Record<string, object>) {
      const { packageDir } = await registry.createTestDir({
        bunfigOpts: { linker },
        files: Object.fromEntries(Object.entries(files).map(([path, json]) => [path, JSON.stringify(json)])),
      });
      return packageDir;
    }

    const peerWarnings = (dir: string, ...args: string[]) => peerWarningLines(dir, "--verbose", ...args);

    /** The `incorrect peer dependency` lines an install prints, sorted (their order follows the layout). */
    async function peerWarningLines(dir: string, ...args: string[]) {
      const tmp = join(dir, ".bun-tmp");
      await using proc = spawn({
        // With --verbose the other backends print from other threads, on Windows into the middle of a warning.
        cmd: [bunExe(), "install", "--linker", linker, "--backend", "copyfile", ...args],
        cwd: dir,
        stdout: "ignore",
        stderr: "pipe",
        env: { ...bunEnv, BUN_INSTALL_CACHE_DIR: join(dir, ".bun-cache"), BUN_TMPDIR: tmp, TMPDIR: tmp, TEMP: tmp },
      });
      const [err, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
      expect(err).not.toContain("error:");
      expect(exitCode).toBe(0);
      return err
        .split(/\r?\n/)
        .filter(line => line.includes("incorrect peer dependency"))
        .sort();
    }

    /** The version of `name` that is loaded from the real directory of `from`, each resolved from the one before. */
    async function versionSeenFrom(dir: string, from: string[], name: string) {
      let at = join(dir, "package.json");
      for (const step of [...from, name]) at = realpathSync(createRequire(at).resolve(`${step}/package.json`));
      return (await file(at).json()).version;
    }

    const rootsNoDeps2 =
      'warn: incorrect peer dependency "no-deps@2.0.0": "peer-deps-fixed@1.0.0" requires "no-deps@^1.0.0"';

    test("is only reported with --verbose", async () => {
      const files = {
        "package.json": { name: "foo", dependencies: { "no-deps": "2.0.0", "peer-deps-fixed": "1.0.0" } },
      };
      expect(await peerWarningLines(await project(files))).toEqual([]);
      expect(await peerWarningLines(await project(files), "--verbose")).toEqual([rootsNoDeps2]);
    });

    test("a copy inside the range somewhere else does not hide it", async () => {
      // one-fixed-dep has its own no-deps@1.0.0. peer-deps-fixed loads the root's.
      const dir = await project({
        "package.json": {
          name: "foo",
          dependencies: { "one-fixed-dep": "1.0.0", "no-deps": "2.0.0", "peer-deps-fixed": "1.0.0" },
        },
      });
      expect(await peerWarnings(dir)).toEqual([rootsNoDeps2]);
      expect(await versionSeenFrom(dir, ["peer-deps-fixed"], "no-deps")).toBe("2.0.0");
      expect(await versionSeenFrom(dir, ["one-fixed-dep"], "no-deps")).toBe("1.0.0");

      // There's nothing to resolve, so nothing is printed again.
      expect(await peerWarnings(dir)).toEqual([]);
      expect(await peerWarnings(dir, "--frozen-lockfile")).toEqual([]);
      await rm(join(dir, "node_modules"), { recursive: true, force: true });
      expect(await peerWarnings(dir, "--frozen-lockfile")).toEqual([]);

      // An install that resolves something else says it again.
      expect(await peerWarnings(dir, "a-dep@1.0.1")).toEqual([rootsNoDeps2]);
    });

    test("nothing is printed when the copy that the dependent loads is inside the range", async () => {
      const dir = await project({
        "package.json": { name: "foo", dependencies: { "one-fixed-dep": "1.0.0", "peer-deps-fixed": "1.0.0" } },
      });
      expect(await peerWarnings(dir)).toEqual([]);
      expect(await versionSeenFrom(dir, ["peer-deps-fixed"], "no-deps")).toBe("1.0.0");
    });

    // Example: elysia has a peer dependency on @sinclair/typebox >=0.34.0, and @jest/schemas depends on ^0.27.8.
    describe("doesn't fall back to a version that only unrelated packages depend on", () => {
      // one-fixed-dep@2.0.0 depends on no-deps@2.0.0. peer-deps-fixed has a peer dependency on no-deps@^1.0.0.
      async function expectSeparateVersions(dir: string, unrelated: string[]) {
        expect(await versionSeenFrom(dir, ["peer-deps-fixed"], "no-deps")).toBe("1.1.0");
        expect(await versionSeenFrom(dir, unrelated, "no-deps")).toBe("2.0.0");
      }

      test("on a fresh install", async () => {
        const dir = await project({
          "package.json": { name: "foo", dependencies: { "one-fixed-dep": "2.0.0", "peer-deps-fixed": "1.0.0" } },
        });
        expect(await peerWarnings(dir)).toEqual([]);
        await expectSeparateVersions(dir, ["one-fixed-dep"]);

        const lock = await file(join(dir, "bun.lock")).text();
        await rm(join(dir, "node_modules"), { recursive: true, force: true });
        expect(await peerWarnings(dir, "--frozen-lockfile")).toEqual([]);
        await expectSeparateVersions(dir, ["one-fixed-dep"]);
        expect(await file(join(dir, "bun.lock")).text()).toBe(lock);
      });

      test("when the package with the peer dependency is added later", async () => {
        const dir = await project({ "package.json": { name: "foo", dependencies: { "one-fixed-dep": "2.0.0" } } });
        expect(await peerWarnings(dir)).toEqual([]);
        expect(await peerWarnings(dir, "peer-deps-fixed@1.0.0")).toEqual([]);
        await expectSeparateVersions(dir, ["one-fixed-dep"]);
      });

      test("when the unrelated package is another workspace", async () => {
        const dir = await project({
          "package.json": { name: "mono", workspaces: ["packages/*"] },
          "packages/a/package.json": { name: "a", version: "1.0.0", dependencies: { "no-deps": "2.0.0" } },
          "packages/b/package.json": { name: "b", version: "1.0.0", dependencies: { "peer-deps-fixed": "1.0.0" } },
        });
        expect(await peerWarnings(dir)).toEqual([]);
        expect(await versionSeenFrom(join(dir, "packages", "b"), ["peer-deps-fixed"], "no-deps")).toBe("1.1.0");
        expect(await versionSeenFrom(join(dir, "packages", "a"), [], "no-deps")).toBe("2.0.0");
      });
    });

    test("a package two levels below a workspace uses the workspace's version", async () => {
      // dedupe-divergent-peers depends on dedupe-divergent-strict, which has a peer dependency on no-deps@^2.0.0.
      const dir = await project({
        "package.json": { name: "mono", workspaces: ["packages/*"] },
        "packages/a/package.json": {
          name: "a",
          version: "1.0.0",
          dependencies: { "no-deps": "1.0.0", "dedupe-divergent-peers": "1.0.0" },
        },
      });
      expect(await peerWarnings(dir)).toEqual([
        'warn: incorrect peer dependency "no-deps@1.0.0": "dedupe-divergent-strict@1.0.0" requires "no-deps@^2.0.0"',
      ]);
      const below = ["dedupe-divergent-peers", "dedupe-divergent-strict"];
      expect(await versionSeenFrom(join(dir, "packages", "a"), below, "no-deps")).toBe("1.0.0");
    });

    test("packages below a workspace use the version that satisfies the workspace's own peer dependency", async () => {
      // one-fixed-dep@1.0.0 depends on no-deps@1.0.0. dedupe-divergent-strict has a peer dependency on no-deps@^2.0.0.
      const dir = await project({
        "package.json": { name: "mono", workspaces: ["packages/*"] },
        "packages/a/package.json": {
          name: "a",
          version: "1.0.0",
          dependencies: { "one-fixed-dep": "1.0.0", "dedupe-divergent-strict": "1.0.0" },
          peerDependencies: { "no-deps": "^1.0.0" },
        },
      });
      expect(await peerWarnings(dir)).toEqual([
        'warn: incorrect peer dependency "no-deps@1.0.0": "dedupe-divergent-strict@1.0.0" requires "no-deps@^2.0.0"',
      ]);
      expect(await versionSeenFrom(join(dir, "packages", "a"), ["dedupe-divergent-strict"], "no-deps")).toBe("1.0.0");
      expect(await file(join(dir, "bun.lock")).text()).not.toContain("no-deps@2.0.0");
    });

    test("the root's own peer dependency doesn't fall back to an unrelated package's version either", async () => {
      // one-fixed-dep@2.0.0 depends on no-deps@2.0.0.
      const dir = await project({
        "package.json": {
          name: "foo",
          dependencies: { "one-fixed-dep": "2.0.0", "peer-deps-fixed": "1.0.0" },
          peerDependencies: { "no-deps": "^1.0.0" },
        },
      });
      expect(await peerWarnings(dir)).toEqual([]);
      expect(await versionSeenFrom(dir, [], "no-deps")).toBe("1.1.0");
      expect(await versionSeenFrom(dir, ["peer-deps-fixed"], "no-deps")).toBe("1.1.0");
      expect(await versionSeenFrom(dir, ["one-fixed-dep"], "no-deps")).toBe("2.0.0");
    });

    test("a direct dependency of a workspace uses the workspace's version", async () => {
      const dir = await project({
        "package.json": { name: "mono", workspaces: ["packages/*"] },
        "packages/a/package.json": {
          name: "a",
          version: "1.0.0",
          dependencies: { "no-deps": "2.0.0", "peer-deps-fixed": "1.0.0" },
        },
      });
      expect(await peerWarnings(dir)).toEqual([rootsNoDeps2]);
      expect(await versionSeenFrom(join(dir, "packages", "a"), ["peer-deps-fixed"], "no-deps")).toBe("2.0.0");
    });

    test("one line for each dependent", async () => {
      const dir = await project({
        "package.json": {
          name: "foo",
          dependencies: { "no-deps": "2.0.0", "1-peer-dep-a": "1.0.0", "1-peer-dep-b": "1.0.0" },
        },
      });
      expect(await peerWarnings(dir)).toEqual([
        'warn: incorrect peer dependency "no-deps@2.0.0": "1-peer-dep-a@1.0.0" requires "no-deps@1.0.0"',
        'warn: incorrect peer dependency "no-deps@2.0.0": "1-peer-dep-b@1.0.0" requires "no-deps@1.0.0"',
      ]);
    });

    test("the range that an override sets is the one that's checked", async () => {
      const flat = await project({
        "package.json": {
          name: "foo",
          dependencies: { "no-deps": "2.0.0", "peer-deps-fixed": "1.0.0" },
          overrides: { "no-deps": "2.0.0" },
        },
      });
      expect(await peerWarnings(flat)).toEqual([]);
      expect(await versionSeenFrom(flat, ["peer-deps-fixed"], "no-deps")).toBe("2.0.0");

      const scoped = await project({
        "package.json": {
          name: "foo",
          dependencies: { "no-deps": "1.1.0", "peer-deps-fixed": "1.0.0" },
          overrides: { "peer-deps-fixed": { "no-deps": "1.0.0" } },
        },
      });
      expect(await peerWarnings(scoped)).toEqual([
        'warn: incorrect peer dependency "no-deps@1.1.0": "peer-deps-fixed@1.0.0" requires "no-deps@1.0.0"',
      ]);
      expect(await versionSeenFrom(scoped, ["peer-deps-fixed"], "no-deps")).toBe("1.1.0");
    });

    test("the root and a workspace are dependents too", async () => {
      const dir = await project({
        "package.json": {
          name: "mono",
          workspaces: ["packages/*"],
          dependencies: { "no-deps": "2.0.0" },
          peerDependencies: { "no-deps": "^1.0.0" },
        },
        "packages/pkg1/package.json": {
          name: "pkg1",
          version: "1.0.0",
          dependencies: { "peer-deps-fixed": "1.0.0" },
          peerDependencies: { "no-deps": "1.0.0" },
        },
      });
      expect(await peerWarnings(dir)).toEqual([
        'warn: incorrect peer dependency "no-deps@2.0.0": "mono@root" requires "no-deps@^1.0.0"',
        rootsNoDeps2,
        'warn: incorrect peer dependency "no-deps@2.0.0": "pkg1@workspace:packages/pkg1" requires "no-deps@1.0.0"',
      ]);
    });

    test.each(["--omit=peer", "--lockfile-only", "--dry-run"])("%s prints nothing", async flag => {
      const dir = await project({
        "package.json": { name: "foo", dependencies: { "no-deps": "2.0.0", "peer-deps-fixed": "1.0.0" } },
      });
      expect(await peerWarnings(dir, flag)).toEqual([]);
    });

    // Only the isolated linker resolves a peer in a subtree that it then does not install.
    test.skipIf(linker !== "isolated")("a copy is reported only if a dependent loads it from disk", async () => {
      // Both workspaces depend on dedupe-divergent-peers, whose dedupe-divergent-strict wants no-deps@^2.0.0. Only
      // `provider` has a no-deps of its own, 1.0.0. The peer is resolved once for each workspace, then one store
      // entry is kept for both, so one of the two resolutions is never installed.
      let reported = 0;
      for (const [bare, provider] of [
        ["ws-a", "ws-b"],
        ["ws-b", "ws-a"],
      ]) {
        const dir = await project({
          "package.json": { name: "mono", workspaces: ["ws-a", "ws-b", "ws-seed"] },
          [`${bare}/package.json`]: {
            name: bare,
            version: "1.0.0",
            dependencies: { "dedupe-divergent-peers": "1.0.0" },
          },
          [`${provider}/package.json`]: {
            name: provider,
            version: "1.0.0",
            dependencies: { "dedupe-divergent-peers": "1.0.0", "no-deps": "1.0.0" },
          },
          // An alias puts no-deps@2.0.0 in the lockfile without providing the name `no-deps`.
          "ws-seed/package.json": {
            name: "ws-seed",
            version: "1.0.0",
            dependencies: { "aliased-no-deps": "npm:no-deps@2.0.0" },
          },
        });
        const warnings = await peerWarnings(dir);

        const loaded = new Set<string>();
        for (const workspace of [bare, provider]) {
          loaded.add(
            await versionSeenFrom(
              join(dir, workspace),
              ["dedupe-divergent-peers", "dedupe-divergent-strict"],
              "no-deps",
            ),
          );
        }
        const expected = [...loaded]
          .filter(version => !Bun.semver.satisfies(version, "^2.0.0"))
          .map(
            version =>
              `warn: incorrect peer dependency "no-deps@${version}": "dedupe-divergent-strict@1.0.0" requires "no-deps@^2.0.0"`,
          );
        expect({ bare, warnings }).toEqual({ bare, warnings: expected });
        reported += expected.length;
      }
      // One of the two layouts installs the provider's resolution, so a line was compared.
      expect(reported).toBeGreaterThan(0);
    });

    test("a workspace reached twice is reported for what its one node_modules holds", async () => {
      // `lib` is a workspace named no-deps. It wants a-dep@1.0.1 and its peer-a-dep-1-0-2 wants a-dep@1.0.2. The root
      // provides one a-dep and `app` the other. The peer of peer-deps-fixed reaches `lib` again from `app`, but `lib`
      // has one node_modules, and the root's side fills it.
      for (const [atRoot, atApp, unmet] of [
        ["1.0.1", "1.0.2", '"a-dep@1.0.1": "peer-a-dep-1-0-2@1.0.0" requires "a-dep@1.0.2"'],
        ["1.0.2", "1.0.1", '"a-dep@1.0.2": "no-deps@workspace:lib" requires "a-dep@1.0.1"'],
      ]) {
        const dir = await project({
          "package.json": { name: "mono", workspaces: ["lib", "app"], dependencies: { "a-dep": atRoot } },
          "lib/package.json": {
            name: "no-deps",
            version: "2.0.0",
            dependencies: { "peer-a-dep-1-0-2": "1.0.0" },
            peerDependencies: { "a-dep": "1.0.1" },
          },
          "app/package.json": {
            name: "app",
            version: "1.0.0",
            dependencies: { "no-deps": "workspace:*", "peer-deps-fixed": "1.0.0", "a-dep": atApp },
          },
        });
        expect({
          warnings: await peerWarnings(dir),
          lib: await versionSeenFrom(join(dir, "lib"), [], "a-dep"),
          dependency: await versionSeenFrom(join(dir, "lib"), ["peer-a-dep-1-0-2"], "a-dep"),
        }).toEqual({
          warnings: [
            `warn: incorrect peer dependency ${unmet}`,
            'warn: incorrect peer dependency "no-deps@workspace:lib": "peer-deps-fixed@1.0.0" requires "no-deps@^1.0.0"',
          ],
          lib: atRoot,
          dependency: atRoot,
        });
      }
    });
  });

  describe("devDependencies", () => {
    test("from normal dependency", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      // Root package should choose no-deps@1.0.1.
      //
      // `normal-dep-and-dev-dep` should install `no-deps@1.0.0` and `normal-dep@1.0.1`.
      // It should not hoist (skip) `no-deps` for `normal-dep-and-dev-dep`.
      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "no-deps": "1.0.0",
            "normal-dep-and-dev-dep": "1.0.2",
          },
          devDependencies: {
            "no-deps": "1.0.1",
          },
        }),
      );

      const { stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "ignore",
        stderr: "pipe",
        stdin: "ignore",
        env,
      });

      const err = await stderr.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

      expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toEqual({
        name: "no-deps",
        version: "1.0.1",
      });

      expect(
        await file(
          join(packageDir, "node_modules", "normal-dep-and-dev-dep", "node_modules", "no-deps", "package.json"),
        ).json(),
      ).toEqual({
        name: "no-deps",
        version: "1.0.0",
      });
    });

    test("from workspace", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          workspaces: ["packages/*"],
          dependencies: {
            "no-deps": "1.0.0",
          },
          devDependencies: {
            "no-deps": "1.0.1",
          },
        }),
      );

      await mkdir(join(packageDir, "packages", "moo"), { recursive: true });
      await writeFile(
        join(packageDir, "packages", "moo", "package.json"),
        JSON.stringify({
          name: "moo",
          version: "1.2.3",
          dependencies: {
            "no-deps": "2.0.0",
            "normal-dep-and-dev-dep": "1.0.0",
          },
          devDependencies: {
            "no-deps": "1.1.0",
          },
        }),
      );

      const { stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stderr: "pipe",
        stdout: "ignore",
        stdin: "ignore",
        env,
      });

      const err = await stderr.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

      expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toEqual({
        name: "no-deps",
        version: "1.0.1",
      });

      expect(
        await file(join(packageDir, "node_modules", "moo", "node_modules", "no-deps", "package.json")).json(),
      ).toEqual({
        name: "no-deps",
        version: "1.1.0",
      });
    });

    test("from linked package", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "no-deps": "1.1.0",
            "folder-dep": "file:./folder-dep",
          },
          devDependencies: {
            "no-deps": "2.0.0",
          },
        }),
      );

      await mkdir(join(packageDir, "folder-dep"));
      await writeFile(
        join(packageDir, "folder-dep", "package.json"),
        JSON.stringify({
          name: "folder-dep",
          version: "1.2.3",
          dependencies: {
            "no-deps": "1.0.0",
            "normal-dep-and-dev-dep": "1.0.1",
          },
          devDependencies: {
            "no-deps": "1.0.1",
          },
        }),
      );

      const { stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stderr: "pipe",
        stdout: "ignore",
        stdin: "ignore",
        env,
      });

      const err = await stderr.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

      expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toEqual({
        name: "no-deps",
        version: "2.0.0",
      });
      expect(
        await file(
          join(packageDir, "node_modules", "normal-dep-and-dev-dep", "node_modules", "no-deps", "package.json"),
        ).json(),
      ).toEqual({
        "name": "no-deps",
        "version": "1.1.0",
      });
      expect(
        await file(join(packageDir, "node_modules", "folder-dep", "node_modules", "no-deps", "package.json")).json(),
      ).toEqual({
        name: "no-deps",
        version: "1.0.1",
      });
    });

    test("dependency with normal dependency same as root", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "no-deps": "1.0.0",
            "one-dep": "1.0.0",
          },
          devDependencies: {
            "no-deps": "2.0.0",
          },
        }),
      );

      const { stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stderr: "pipe",
        stdout: "ignore",
        stdin: "ignore",
        env,
      });

      const err = await stderr.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

      expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toEqual({
        name: "no-deps",
        version: "2.0.0",
      });
      expect(
        await file(join(packageDir, "node_modules", "one-dep", "node_modules", "no-deps", "package.json")).json(),
      ).toEqual({
        name: "no-deps",
        version: "1.0.1",
      });
    });
  });

  test.serial.todoIf(isFlaky && isWindows)("text lockfile is hoisted", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    // Each dependency depends on 'hoist-lockfile-shared'.
    // 1 - "*"
    // 2 - "^1.0.1"
    // 3 - ">=1.0.1"
    await write(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: {
          "hoist-lockfile-1": "1.0.0",
          "hoist-lockfile-2": "1.0.0",
          "hoist-lockfile-3": "1.0.0",
        },
      }),
    );

    let { exited, stderr } = spawn({
      cmd: [bunExe(), "install", "--save-text-lockfile"],
      cwd: packageDir,
      stderr: "pipe",
      stdout: "ignore",
      env,
    });

    let err = await stderr.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("error:");

    expect(await exited).toBe(0);

    const lockfile = (await Bun.file(join(packageDir, "bun.lock")).text()).replaceAll(
      /localhost:\d+/g,
      "localhost:1234",
    );
    expect(lockfile).toMatchSnapshot();

    // second install should not save the lockfile
    // with a different set of resolutions
    ({ exited, stderr } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stderr: "pipe",
      stdout: "ignore",
      env,
    }));

    err = await stderr.text();
    expect(err).not.toContain("Saved lockfile");
    expect(err).not.toContain("error:");

    expect(await exited).toBe(0);

    expect((await Bun.file(join(packageDir, "bun.lock")).text()).replaceAll(/localhost:\d+/g, "localhost:1234")).toBe(
      lockfile,
    );
  });

  // hoist-lockfile-1@1.0.0 depends on `hoist-lockfile-shared: *`; the registry has 1.0.1, 1.0.2, 2.0.1 and 2.0.2.
  // The project's own range decides which copy that `*` shares, the same way an exact pin would.
  async function sharedResolutions({ packageDir, env }: { packageDir: string; env: NodeJS.Dict<string> }) {
    await runBunInstall(env, packageDir, { saveTextLockfile: true });
    return lockedShared(packageDir);
  }

  async function lockedShared(packageDir: string) {
    const { packages } = Bun.JSONC.parse(await file(join(packageDir, "bun.lock")).text()) as {
      packages: Record<string, [string]>;
    };
    return Object.fromEntries(
      Object.entries(packages)
        .filter(([, [resolution]]) => resolution.startsWith("hoist-lockfile-shared@"))
        .map(([key, [resolution]]) => [key, resolution]),
    );
  }

  test("a dependency's `*` shares the version the root's own range resolved to", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: { "hoist-lockfile-1": "1.0.0", "hoist-lockfile-shared": "^1.0.1" },
      }),
    );

    expect(await sharedResolutions({ packageDir, env })).toStrictEqual({
      "hoist-lockfile-shared": "hoist-lockfile-shared@1.0.2",
    });
    expect(await exists(join(packageDir, "node_modules", "hoist-lockfile-1", "node_modules"))).toBeFalse();
  });

  test("a dependency's `*` shares the version a workspace's own range resolved to", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({ name: "foo", workspaces: ["packages/*"], dependencies: { "hoist-lockfile-1": "1.0.0" } }),
      ),
      write(
        join(packageDir, "packages", "pkg1", "package.json"),
        JSON.stringify({ name: "pkg1", dependencies: { "hoist-lockfile-shared": "^1.0.1" } }),
      ),
    ]);

    expect(await sharedResolutions({ packageDir, env })).toStrictEqual({
      "hoist-lockfile-shared": "hoist-lockfile-shared@1.0.2",
    });
    expect(await exists(join(packageDir, "node_modules", "hoist-lockfile-1", "node_modules"))).toBeFalse();
  });

  test("`bun add` of a dependency with a `*` range shares the copy the root's own range already resolved to", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(packageJson, JSON.stringify({ name: "foo", dependencies: { "hoist-lockfile-shared": "^1.0.1" } }));
    expect(await sharedResolutions({ packageDir, env })).toStrictEqual({
      "hoist-lockfile-shared": "hoist-lockfile-shared@1.0.2",
    });

    await using proc = spawn({
      cmd: [bunExe(), "add", "hoist-lockfile-1@1.0.0"],
      cwd: packageDir,
      stdout: "ignore",
      stderr: "pipe",
      env,
    });
    const [err, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(err).not.toContain("error:");

    expect((await file(packageJson).json()).dependencies).toEqual({
      "hoist-lockfile-1": "1.0.0",
      "hoist-lockfile-shared": "^1.0.1",
    });
    expect(await lockedShared(packageDir)).toStrictEqual({ "hoist-lockfile-shared": "hoist-lockfile-shared@1.0.2" });
    expect(await exists(join(packageDir, "node_modules", "hoist-lockfile-1", "node_modules"))).toBeFalse();
    expect(exitCode).toBe(0);
  });
});

describe.concurrent("transitive file dependencies", () => {
  async function checkHoistedFiles(packageDir: string) {
    const aliasedFileDepFilesPackageJson = join(
      packageDir,
      "node_modules",
      "aliased-file-dep",
      "node_modules",
      "files",
      "the-files",
      "package.json",
    );
    const results = await Promise.all([
      (
        await lstat(join(packageDir, "node_modules", "file-dep", "node_modules", "files", "package.json"))
      ).isSymbolicLink(),
      readdirSorted(join(packageDir, "node_modules", "missing-file-dep", "node_modules")),
      exists(join(packageDir, "node_modules", "aliased-file-dep", "package.json")),
      isWindows
        ? file(await readlink(aliasedFileDepFilesPackageJson)).json()
        : file(aliasedFileDepFilesPackageJson).json(),
      (
        await lstat(
          join(packageDir, "node_modules", "@scoped", "file-dep", "node_modules", "@scoped", "files", "package.json"),
        )
      ).isSymbolicLink(),
      (
        await lstat(
          join(
            packageDir,
            "node_modules",
            "@another-scope",
            "file-dep",
            "node_modules",
            "@scoped",
            "files",
            "package.json",
          ),
        )
      ).isSymbolicLink(),
      (
        await lstat(join(packageDir, "node_modules", "self-file-dep", "node_modules", "self-file-dep", "package.json"))
      ).isSymbolicLink(),
    ]);

    // Only a package that depends on itself (`file:.`) is installed as symlinks.
    expect(results).toEqual([
      false,
      [],
      true,
      {
        "name": "files",
        "version": "1.1.1",
        "dependencies": {
          "no-deps": "2.0.0",
        },
      },
      false,
      false,
      true,
    ]);
  }

  async function checkUnhoistedFiles(packageDir: string) {
    const results = await Promise.all([
      file(join(packageDir, "node_modules", "dep-file-dep", "package.json")).json(),
      file(join(packageDir, "node_modules", "file-dep", "package.json")).json(),
      file(join(packageDir, "node_modules", "missing-file-dep", "package.json")).json(),
      file(join(packageDir, "node_modules", "aliased-file-dep", "package.json")).json(),
      file(join(packageDir, "node_modules", "@scoped", "file-dep", "package.json")).json(),
      file(join(packageDir, "node_modules", "@another-scope", "file-dep", "package.json")).json(),
      file(join(packageDir, "node_modules", "self-file-dep", "package.json")).json(),

      (
        await lstat(join(packageDir, "pkg1", "node_modules", "file-dep", "node_modules", "files", "package.json"))
      ).isSymbolicLink(),
      readdirSorted(join(packageDir, "pkg1", "node_modules", "missing-file-dep", "node_modules")), // []
      file(join(packageDir, "pkg1", "node_modules", "aliased-file-dep", "package.json")).json(),
      (
        await lstat(
          join(packageDir, "pkg1", "node_modules", "aliased-file-dep", "node_modules", "files", "package.json"),
        )
      ).isSymbolicLink(),
      (
        await lstat(
          join(
            packageDir,
            "pkg1",
            "node_modules",
            "@scoped",
            "file-dep",
            "node_modules",
            "@scoped",
            "files",
            "package.json",
          ),
        )
      ).isSymbolicLink(),
      (
        await lstat(
          join(
            packageDir,
            "pkg1",
            "node_modules",
            "@another-scope",
            "file-dep",
            "node_modules",
            "@scoped",
            "files",
            "package.json",
          ),
        )
      ).isSymbolicLink(),
      (
        await lstat(
          join(packageDir, "pkg1", "node_modules", "self-file-dep", "node_modules", "self-file-dep", "package.json"),
        )
      ).isSymbolicLink(),
      readdirSorted(join(packageDir, "pkg1", "node_modules")),
    ]);

    const expected = [
      ...(Array(7).fill({ name: "a-dep", version: "1.0.1" }) as any),
      false,
      [] as string[],
      { name: "file-dep", version: "1.0.1", dependencies: { files: "file:." } },
      true,
      false,
      false,
      true,
      [
        "@another-scope",
        "@scoped",
        "aliased-file-dep",
        "dep-file-dep",
        "file-dep",
        "missing-file-dep",
        "self-file-dep",
      ],
    ];

    // @ts-ignore
    expect(results).toEqual(expected);
  }

  test("from hoisted workspace dependencies", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "foo",
          workspaces: ["pkg1"],
        }),
      ),
      write(
        join(packageDir, "pkg1", "package.json"),
        JSON.stringify({
          name: "pkg1",
          dependencies: {
            // hoisted
            "dep-file-dep": "1.0.0",
            // root
            "file-dep": "1.0.0",
            // dangling symlink
            "missing-file-dep": "1.0.0",
            // aliased. has `"file-dep": "file:."`
            "aliased-file-dep": "npm:file-dep@1.0.1",
            // scoped
            "@scoped/file-dep": "1.0.0",
            // scoped with different names
            "@another-scope/file-dep": "1.0.0",
            // file dependency on itself
            "self-file-dep": "1.0.0",
          },
        }),
      ),
    ]);

    var { out } = await runBunInstall(env, packageDir);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "14 packages installed",
    ]);

    await checkHoistedFiles(packageDir);
    expect(await exists(join(packageDir, "pkg1", "node_modules"))).toBeFalse();

    await rm(join(packageDir, "node_modules"), { recursive: true, force: true });

    // reinstall
    ({ out } = await runBunInstall(env, packageDir, { savesLockfile: false }));
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "14 packages installed",
    ]);

    await checkHoistedFiles(packageDir);

    ({ out } = await runBunInstall(env, packageDir, { savesLockfile: false }));
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "1 package installed",
    ]);

    await checkHoistedFiles(packageDir);

    await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
    await rm(join(packageDir, "bun.lockb"), { force: true });

    // install from workspace
    ({ out } = await runBunInstall(env, join(packageDir, "pkg1")));
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "+ @another-scope/file-dep@1.0.0",
      "+ @scoped/file-dep@1.0.0",
      "+ aliased-file-dep@1.0.1",
      "+ dep-file-dep@1.0.0",
      expect.stringContaining("+ file-dep@1.0.0"),
      "+ missing-file-dep@1.0.0",
      "+ self-file-dep@1.0.0",
      "",
      "14 packages installed",
    ]);

    await checkHoistedFiles(packageDir);
    expect(await exists(join(packageDir, "pkg1", "node_modules"))).toBeFalse();

    ({ out } = await runBunInstall(env, join(packageDir, "pkg1"), { savesLockfile: false }));
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "1 package installed",
    ]);

    await rm(join(packageDir, "node_modules"), { recursive: true, force: true });

    ({ out } = await runBunInstall(env, join(packageDir, "pkg1"), { savesLockfile: false }));
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "+ @another-scope/file-dep@1.0.0",
      "+ @scoped/file-dep@1.0.0",
      "+ aliased-file-dep@1.0.1",
      "+ dep-file-dep@1.0.0",
      expect.stringContaining("+ file-dep@1.0.0"),
      "+ missing-file-dep@1.0.0",
      "+ self-file-dep@1.0.0",
      "",
      "14 packages installed",
    ]);

    await checkHoistedFiles(packageDir);
  });

  test("from non-hoisted workspace dependencies", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "foo",
          workspaces: ["pkg1"],
          // these dependencies exist to make the workspace
          // dependencies non-hoisted
          dependencies: {
            "dep-file-dep": "npm:a-dep@1.0.1",
            "file-dep": "npm:a-dep@1.0.1",
            "missing-file-dep": "npm:a-dep@1.0.1",
            "aliased-file-dep": "npm:a-dep@1.0.1",
            "@scoped/file-dep": "npm:a-dep@1.0.1",
            "@another-scope/file-dep": "npm:a-dep@1.0.1",
            "self-file-dep": "npm:a-dep@1.0.1",
          },
        }),
      ),
      write(
        join(packageDir, "pkg1", "package.json"),
        JSON.stringify({
          name: "pkg1",
          dependencies: {
            // hoisted
            "dep-file-dep": "1.0.0",
            // root
            "file-dep": "1.0.0",
            // dangling symlink
            "missing-file-dep": "1.0.0",
            // aliased. has `"file-dep": "file:."`
            "aliased-file-dep": "npm:file-dep@1.0.1",
            // scoped
            "@scoped/file-dep": "1.0.0",
            // scoped with different names
            "@another-scope/file-dep": "1.0.0",
            // file dependency on itself
            "self-file-dep": "1.0.0",
          },
        }),
      ),
    ]);

    var { out } = await runBunInstall(env, packageDir);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "+ @another-scope/file-dep@1.0.1",
      "+ @scoped/file-dep@1.0.1",
      "+ aliased-file-dep@1.0.1",
      "+ dep-file-dep@1.0.1",
      expect.stringContaining("+ file-dep@1.0.1"),
      "+ missing-file-dep@1.0.1",
      "+ self-file-dep@1.0.1",
      "",
      "15 packages installed",
    ]);

    await checkUnhoistedFiles(packageDir);

    await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
    await rm(join(packageDir, "pkg1", "node_modules"), { recursive: true, force: true });

    // reinstall
    ({ out } = await runBunInstall(env, packageDir, { savesLockfile: false }));
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "+ @another-scope/file-dep@1.0.1",
      "+ @scoped/file-dep@1.0.1",
      "+ aliased-file-dep@1.0.1",
      "+ dep-file-dep@1.0.1",
      expect.stringContaining("+ file-dep@1.0.1"),
      "+ missing-file-dep@1.0.1",
      "+ self-file-dep@1.0.1",
      "",
      "15 packages installed",
    ]);

    await checkUnhoistedFiles(packageDir);

    ({ out } = await runBunInstall(env, packageDir, { savesLockfile: false }));
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "1 package installed",
    ]);

    await checkUnhoistedFiles(packageDir);

    await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
    await rm(join(packageDir, "pkg1", "node_modules"), { recursive: true, force: true });
    await rm(join(packageDir, "bun.lockb"), { force: true });

    // install from workspace
    ({ out } = await runBunInstall(env, join(packageDir, "pkg1")));
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "+ @another-scope/file-dep@1.0.0",
      "+ @scoped/file-dep@1.0.0",
      "+ aliased-file-dep@1.0.1",
      "+ dep-file-dep@1.0.0",
      expect.stringContaining("+ file-dep@1.0.0"),
      "+ missing-file-dep@1.0.0",
      "+ self-file-dep@1.0.0",
      "",
      "15 packages installed",
    ]);

    await checkUnhoistedFiles(packageDir);

    ({ out } = await runBunInstall(env, join(packageDir, "pkg1"), { savesLockfile: false }));
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "1 package installed",
    ]);

    await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
    await rm(join(packageDir, "pkg1", "node_modules"), { recursive: true, force: true });

    ({ out } = await runBunInstall(env, join(packageDir, "pkg1"), { savesLockfile: false }));
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "+ @another-scope/file-dep@1.0.0",
      "+ @scoped/file-dep@1.0.0",
      "+ aliased-file-dep@1.0.1",
      "+ dep-file-dep@1.0.0",
      expect.stringContaining("+ file-dep@1.0.0"),
      "+ missing-file-dep@1.0.0",
      "+ self-file-dep@1.0.0",
      "",
      "15 packages installed",
    ]);

    await checkUnhoistedFiles(packageDir);
  });

  test("from root dependencies", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        version: "1.0.0",
        dependencies: {
          // hoisted
          "dep-file-dep": "1.0.0",
          // root
          "file-dep": "1.0.0",
          // dangling symlink
          "missing-file-dep": "1.0.0",
          // aliased. has `"file-dep": "file:."`
          "aliased-file-dep": "npm:file-dep@1.0.1",
          // scoped
          "@scoped/file-dep": "1.0.0",
          // scoped with different names
          "@another-scope/file-dep": "1.0.0",
          // file dependency on itself
          "self-file-dep": "1.0.0",
        },
      }),
    );

    var { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    var err = await stderr.text();
    var out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    expect(err).not.toContain("panic:");
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "+ @another-scope/file-dep@1.0.0",
      "+ @scoped/file-dep@1.0.0",
      "+ aliased-file-dep@1.0.1",
      "+ dep-file-dep@1.0.0",
      expect.stringContaining("+ file-dep@1.0.0"),
      "+ missing-file-dep@1.0.0",
      "+ self-file-dep@1.0.0",
      "",
      "13 packages installed",
    ]);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual([
      "@another-scope",
      "@scoped",
      "aliased-file-dep",
      "dep-file-dep",
      "file-dep",
      "missing-file-dep",
      "self-file-dep",
    ]);

    await checkHoistedFiles(packageDir);

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    }));

    err = await stderr.text();
    out = await stdout.text();
    expect(err).not.toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    expect(err).not.toContain("panic:");
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "1 package installed",
    ]);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    await checkHoistedFiles(packageDir);

    await rm(join(packageDir, "node_modules"), { recursive: true, force: true });

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    }));

    err = await stderr.text();
    out = await stdout.text();
    expect(err).not.toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    expect(err).not.toContain("panic:");
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "+ @another-scope/file-dep@1.0.0",
      "+ @scoped/file-dep@1.0.0",
      "+ aliased-file-dep@1.0.1",
      "+ dep-file-dep@1.0.0",
      expect.stringContaining("+ file-dep@1.0.0"),
      "+ missing-file-dep@1.0.0",
      "+ self-file-dep@1.0.0",
      "",
      "13 packages installed",
    ]);
    expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual([
      "@another-scope",
      "@scoped",
      "aliased-file-dep",
      "dep-file-dep",
      "file-dep",
      "missing-file-dep",
      "self-file-dep",
    ]);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    await checkHoistedFiles(packageDir);
  });
  test("it should install folder dependencies with absolute paths", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    async function writePackages(num: number) {
      await rm(join(packageDir, `pkg0`), { recursive: true, force: true });
      for (let i = 0; i < num; i++) {
        await mkdir(join(packageDir, `pkg${i}`));
        await writeFile(
          join(packageDir, `pkg${i}`, "package.json"),
          JSON.stringify({
            name: `pkg${i}`,
            version: "1.1.1",
          }),
        );
      }
    }

    await writePackages(2);

    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        version: "1.0.0",
        dependencies: {
          // without and without file protocol
          "pkg0": `file:${resolve(packageDir, "pkg0").replace(/\\/g, "\\\\")}`,
          "pkg1": `${resolve(packageDir, "pkg1").replace(/\\/g, "\\\\")}`,
        },
      }),
    );

    var { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      stdin: "pipe",
      env,
    });

    var err = await stderr.text();
    var out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    expect(err).not.toContain("panic:");
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "+ pkg0@pkg0",
      "+ pkg1@pkg1",
      "",
      "2 packages installed",
    ]);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual(["pkg0", "pkg1"]);
    expect(await file(join(packageDir, "node_modules", "pkg0", "package.json")).json()).toEqual({
      name: "pkg0",
      version: "1.1.1",
    });
    expect(await file(join(packageDir, "node_modules", "pkg1", "package.json")).json()).toEqual({
      name: "pkg1",
      version: "1.1.1",
    });
  });

  // `file-dep@1.0.0` declares `"files": "file:./the-files"` and ships `the-files/`
  // (index.js + package.json) in its tarball.
  test("a root override redirects a registry package's own file: dependency to a folder in the project", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "foo",
          dependencies: { "file-dep": "1.0.0" },
          overrides: { files: "file:./vendor/files" },
        }),
      ),
      write(join(packageDir, "vendor", "files", "package.json"), JSON.stringify({ name: "files", version: "9.9.9" })),
      write(join(packageDir, "vendor", "files", "vendored.js"), ""),
    ]);

    for (const frozenLockfile of [false, true]) {
      await rm(join(packageDir, "node_modules"), { recursive: true, force: true });

      const { out } = await runBunInstall(env, packageDir, { frozenLockfile });

      expect(out).toContain("2 packages installed");
      expect(await readdirSorted(join(packageDir, "node_modules", "file-dep", "node_modules", "files"))).toEqual([
        "package.json",
        "vendored.js",
      ]);
    }
  });

  test("a scoped override for another dependent doesn't affect a registry package's own file: dependency", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: { "file-dep": "1.0.0" },
        // Names `files`, but only as a dependency of `other`, which file-dep is not.
        overrides: { other: { files: "file:./vendor/files" } },
      }),
    );

    const { out } = await runBunInstall(env, packageDir);

    expect(out).toContain("2 packages installed");
    expect(await readdirSorted(join(packageDir, "node_modules", "file-dep", "node_modules", "files"))).toEqual([
      "index.js",
      "package.json",
    ]);
  });

  /**
   * The rows of bun.lock that have no files in a hoisted node_modules, each as `<node_modules of its tree>/<name>`.
   * An install that exits 0 and leaves such a row looks like one that worked.
   */
  function rowsWithoutFiles(packageDir: string) {
    const rows: string[] = [];
    for (const { path, dependencies } of parseLockfile(packageDir).trees) {
      for (const name of Object.keys(dependencies)) {
        if (!existsSync(join(packageDir, path, name, "package.json"))) rows.push(`${path}/${name}`);
      }
    }
    return rows.sort();
  }
  /** With the hoisted linker, only the rows `empty` of bun.lock may be without files after the install. */
  async function installWith(
    flags: string[],
    empty: string[],
    packageDir: string,
    env: NodeJS.Dict<string>,
    ...args: string[]
  ) {
    await using proc = spawn({
      cmd: [bunExe(), "install", ...flags, ...args],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env,
    });
    const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(err).not.toContain("error:");
    expect(exitCode).toBe(0);
    if (flags.includes("hoisted")) expect(rowsWithoutFiles(packageDir)).toEqual(empty);
    return out;
  }
  /**
   * The directory of the last of `names`, each found from the real directory of the one before. The files of a folder
   * dependency can be links to their sources, so only directories are followed.
   */
  function seenThrough(packageDir: string, ...names: string[]) {
    let at = packageDir;
    for (const name of names) {
      let from = at;
      while (!existsSync(join(from, "node_modules", name, "package.json"))) {
        if (from === dirname(from)) throw new Error(`${name} is not installed for ${at}`);
        from = dirname(from);
      }
      at = realpathSync(join(from, "node_modules", name));
    }
    return at;
  }
  async function versionSeenThrough(packageDir: string, ...names: string[]) {
    return (await file(join(seenThrough(packageDir, ...names), "package.json")).json()).version;
  }

  // The rule is written in the root package.json, so the folder is read like a root `file:` dependency (#44299).
  describe.each(["hoisted", "isolated"])("a file: override of a transitive dependency, %s linker", linker => {
    const install = installWith.bind(null, ["--linker", linker, "--save-text-lockfile"], []);

    test.each([
      ["a file: package", { "outer": "file:./outer" }, "outer", { inner: "file:./vendor" }, "inner"],
      ["a registry package", { "one-dep": "1.0.0" }, "one-dep", { "no-deps": "file:./vendor" }, "no-deps"],
      [
        "a registry package, scoped",
        { "one-dep": "1.0.0" },
        "one-dep",
        { "one-dep": { "no-deps": "file:./vendor" } },
        "no-deps",
      ],
    ] as const)(
      "of %s is installed with its dependencies",
      async (_, dependencies, declarer, overrides, overridden) => {
        const { packageDir, packageJson, env } = await setupTest();
        await Promise.all([
          write(packageJson, JSON.stringify({ name: "foo", dependencies, overrides })),
          write(
            join(packageDir, "outer", "package.json"),
            JSON.stringify({ name: "outer", version: "1.0.0", dependencies: { inner: "^1.0.0" } }),
          ),
          write(
            join(packageDir, "vendor", "package.json"),
            JSON.stringify({ name: overridden, version: "9.9.9", dependencies: { "a-dep": "1.0.1" } }),
          ),
        ]);
        const check = async () => {
          expect(await file(join(packageDir, "bun.lock")).text()).toContain(
            `"${overridden}@file:vendor", { "dependencies": { "a-dep": "1.0.1" } }`,
          );
          expect(await versionSeenThrough(packageDir, declarer, overridden)).toBe("9.9.9");
          expect(await versionSeenThrough(packageDir, declarer, overridden, "a-dep")).toBe("1.0.1");
        };

        expect(await install(packageDir, env)).toContain("3 packages installed");
        await check();
        const lockfile = await file(join(packageDir, "bun.lock")).text();
        expect(await install(packageDir, env)).toContain("(no changes)");
        await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
        await install(packageDir, env, "--frozen-lockfile");
        await check();
        expect(await file(join(packageDir, "bun.lock")).text()).toBe(lockfile);
      },
    );

    // file-dep@1.0.0 declares `"files": "file:./the-files"` and ships that folder as files@1.1.1. The path of a rule is
    // relative to the project, whichever way the rule names the package it is for.
    test.each([
      ["a nested object in overrides", { overrides: { "file-dep": { files: "file:./vendor" } } }, "vendor"],
      ["parent>child in overrides", { overrides: { "file-dep>files": "file:./vendor" } }, "vendor"],
      ["parent@range>child in overrides", { overrides: { "file-dep@1>files": "file:./vendor" } }, "vendor"],
      ["parent/child in resolutions", { resolutions: { "file-dep/files": "file:./vendor" } }, "vendor"],
      [
        "a rule with the path that the package ships",
        { overrides: { "file-dep": { files: "file:./the-files" } } },
        "the-files",
      ],
    ] as const)("of a file: dependency of a registry package, for that package only: %s", async (_, rules, folder) => {
      const { packageDir, packageJson, env } = await setupTest();
      await Promise.all([
        write(packageJson, JSON.stringify({ name: "foo", dependencies: { "file-dep": "1.0.0" }, ...rules })),
        write(join(packageDir, folder, "package.json"), JSON.stringify({ name: "files", version: "9.9.9" })),
      ]);

      expect(await install(packageDir, env)).toContain("2 packages installed");
      expect(await versionSeenThrough(packageDir, "file-dep", "files")).toBe("9.9.9");
      const lockfile = await file(join(packageDir, "bun.lock")).text();
      expect(lockfile).toContain(`"file-dep/files": ["files@file:${folder}", {}]`);
      expect(await install(packageDir, env)).toContain("(no changes)");
      await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
      expect(await install(packageDir, env, "--frozen-lockfile")).toContain("2 packages installed");
      expect(await versionSeenThrough(packageDir, "file-dep", "files")).toBe("9.9.9");
      expect(await file(join(packageDir, "bun.lock")).text()).toBe(lockfile);
    });

    // The package.json of a tarball is read from the disk, and so is that of each `file:` folder that it declares.
    // `host` declares `"x": "file:./x"`. `shipped` has the package.json of each folder of its tarball.
    async function setupHostTarball(overrides: object, shipped: Record<string, object> = {}) {
      const { packageDir, packageJson, env } = await setupTest();
      const host = { name: "host", version: "1.0.0", dependencies: { x: "file:./x" } };
      const files: Record<string, string> = { "package/package.json": JSON.stringify(host) };
      for (const [folder, json] of Object.entries(shipped)) {
        files[`package/${folder}/package.json`] = JSON.stringify(json);
      }
      await Promise.all([
        write(packageJson, JSON.stringify({ name: "foo", dependencies: { host: "file:./host.tgz" }, overrides })),
        write(join(packageDir, "host.tgz"), await new Bun.Archive(files, { compress: "gzip" }).bytes()),
        write(join(packageDir, "vendor", "package.json"), JSON.stringify({ name: "x", version: "9.9.9" })),
      ]);
      return { packageDir, packageJson, env };
    }

    describe("of a file: dependency that a tarball does not ship", () => {
      test.each([
        ["every package", { x: "file:./vendor" }],
        ["that package only", { host: { x: "file:./vendor" } }],
      ])("installs the folder of a rule for %s", async (_, overrides) => {
        const { packageDir, env } = await setupHostTarball(overrides);

        expect(await install(packageDir, env)).toContain("2 packages installed");
        expect(await versionSeenThrough(packageDir, "host", "x")).toBe("9.9.9");
        expect(await file(join(packageDir, "bun.lock")).text()).toContain(`"host/x": ["x@file:vendor", {}]`);
        await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
        expect(await install(packageDir, env, "--frozen-lockfile")).toContain("2 packages installed");
        expect(await versionSeenThrough(packageDir, "host", "x")).toBe("9.9.9");
      });

      test("is still an error with a rule for another package", async () => {
        const { packageDir, env } = await setupHostTarball({ other: { x: "file:./vendor" } });
        await using proc = spawn({
          cmd: [bunExe(), "install", "--linker", linker],
          cwd: packageDir,
          stdout: "pipe",
          stderr: "pipe",
          env,
        });
        const [, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

        expect(err).toContain('error: failed to read package.json of "x@file:./x" declared by host@./host.tgz: ENOENT');
        expect(await exists(join(packageDir, "bun.lock"))).toBe(false);
        expect(exitCode).toBe(1);
      });
    });

    // `host` gets the dependencies of the folder that it ships when its tarball is resolved, and only then. A rule for
    // every package makes the resolver skip that folder. A rule for one package does not.
    describe("of a file: dependency that a tarball ships with a dependency of its own", () => {
      const x = { name: "x", version: "1.1.1", dependencies: { y: "file:./y" } };
      const y = { name: "y", version: "1.0.0" };

      async function removeTheRule(overrides: object) {
        const shipped = { x, "x/y": y };
        const { packageDir, packageJson, env } = await setupHostTarball(overrides, shipped);
        await install(packageDir, env);
        expect(await versionSeenThrough(packageDir, "host", "x")).toBe("9.9.9");

        await write(packageJson, JSON.stringify({ name: "foo", dependencies: { host: "file:./host.tgz" } }));
        await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
        await install(packageDir, env);
        expect(await versionSeenThrough(packageDir, "host", "x")).toBe("1.1.1");
        expect(await versionSeenThrough(packageDir, "host", "x", "y")).toBe("1.0.0");
      }
      test("is installed with that dependency once a rule for that package only is removed", async () => {
        await removeTheRule({ host: { x: "file:./vendor" } });
      });
      // The last line throws `y is not installed`, until bun.lock is deleted.
      test.todo("is installed with that dependency once a rule for every package is removed", async () => {
        await removeTheRule({ x: "file:./vendor" });
      });

      async function installWithoutY(overrides: object) {
        const { packageDir, env } = await setupHostTarball(overrides, { x });
        expect(await install(packageDir, env)).toContain("2 packages installed");
        expect(await versionSeenThrough(packageDir, "host", "x")).toBe("9.9.9");
      }
      test("installs the folder of a rule for every package if the tarball does not ship that dependency", async () => {
        await installWithoutY({ x: "file:./vendor" });
      });
      // `error: failed to read package.json of "y@file:x/y" declared by host@./host.tgz: ENOENT`, and the exit code is 1.
      test.todo(
        "installs the folder of a rule for that package only if the tarball does not ship that dependency",
        async () => {
          await installWithoutY({ host: { x: "file:./vendor" } });
        },
      );
    });

    // Its path is trusted like one that a root `file:` package declares.
    test("outside the project is installed with its own file: dependency", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      using dir = tempDir("override-outside-project", {
        "vendor/package.json": JSON.stringify({
          name: "no-deps",
          version: "9.9.9",
          dependencies: { sub: "file:./sub" },
        }),
        "vendor/sub/package.json": JSON.stringify({ name: "sub", version: "1.2.3" }),
      });
      const vendor = join(String(dir), "vendor").replaceAll("\\", "/");
      await write(
        packageJson,
        JSON.stringify({
          name: "foo",
          dependencies: { "one-dep": "1.0.0" },
          overrides: { "no-deps": `file:${vendor}` },
        }),
      );

      expect(await install(packageDir, env)).toContain("3 packages installed");
      const lockfile = (await file(join(packageDir, "bun.lock")).text()).replaceAll("\\\\", "/");
      expect(lockfile).toContain(`"one-dep/no-deps": ["no-deps@file:`);
      expect(lockfile).toContain(`{ "dependencies": { "sub": "file:./sub" } }`);
      expect(lockfile).toContain(`"one-dep/no-deps/sub": ["sub@file:`);
      expect(await versionSeenThrough(packageDir, "one-dep", "no-deps", "sub")).toBe("1.2.3");
    });
  });

  // `bb` and the root's `workspaces` entry both lead to packages/b, so its node_modules has two trees in bun.lock.
  test.each(["hoisted", "isolated"])(
    "a workspace's folder is installed when a second dependency leads to the workspace, %s linker",
    async linker => {
      const { packageDir, packageJson, env } = await setupTest();
      const manifests = {
        "package.json": {
          workspaces: ["packages/*"],
          dependencies: { bb: "workspace:packages/b", dep: "file:./other" },
        },
        "packages/b/package.json": { name: "b", version: "1.0.0", dependencies: { dep: "file:../../held" } },
        "held/package.json": { name: "held", version: "1.0.0" },
        "other/package.json": { name: "other", version: "1.0.0" },
      };
      await Promise.all(
        Object.entries(manifests).map(([path, manifest]) =>
          write(join(packageDir, path), JSON.stringify({ name: "foo", ...manifest })),
        ),
      );
      const install = installWith.bind(null, ["--linker", linker, "--save-text-lockfile"], []);

      await install(packageDir, env);
      expect(await versionSeenThrough(join(packageDir, "packages", "b"), "dep")).toBe("1.0.0");
      expect(seenThrough(join(packageDir, "packages", "b"), "dep")).toBe(
        realpathSync(join(packageDir, "packages", "b", "node_modules", "dep")),
      );
      expect((await file(join(packageDir, "packages", "b", "node_modules", "dep", "package.json")).json()).name).toBe(
        "held",
      );
      expect(await install(packageDir, env)).toContain("(no changes)");
    },
  );

  // `--filter foo` installs for the root only. The tree of `bb` is then the only one for packages/b.
  test.each(["hoisted", "isolated"])(
    "a workspace's folders are installed for a dependency on the workspace with --filter, %s linker",
    async linker => {
      const { packageDir, packageJson, env } = await setupTest();
      const manifests = {
        "package.json": {
          workspaces: { packages: ["packages/*"], catalog: { named: "file:./in-catalog" } },
          dependencies: { bb: "workspace:packages/b" },
        },
        "packages/b/package.json": {
          name: "b",
          version: "1.0.0",
          dependencies: { dep: "file:../../held", named: "catalog:" },
        },
        "packages/c/package.json": { name: "c", version: "1.0.0" },
        "held/package.json": { name: "held", version: "1.0.0" },
        "in-catalog/package.json": { name: "named", version: "2.0.0" },
      };
      await Promise.all(
        Object.entries(manifests).map(([path, manifest]) =>
          write(join(packageDir, path), JSON.stringify({ name: "foo", ...manifest })),
        ),
      );
      // The rows of the workspaces that the filter leaves out.
      const empty = ["node_modules/b", "node_modules/b/node_modules/dep", "node_modules/b/node_modules/named"];
      const install = installWith.bind(
        null,
        ["--linker", linker, "--save-text-lockfile"],
        [...empty, "node_modules/c"],
      );

      await install(packageDir, env, "--filter", "foo");
      const seen = ["dep", "named"].map(name => versionSeenThrough(join(packageDir, "node_modules", "bb"), name));
      expect(await Promise.all(seen)).toEqual(["1.0.0", "2.0.0"]);
      expect(await install(packageDir, env, "--filter", "foo")).toContain("(no changes)");
    },
  );

  // packages/b depends on a range of `held`, and bun.lock alone gives it the folder. In the tree of `bb`, the range is
  // still that of a package of the project, and not of an installed package that loads a copy above itself.
  test.each(["hoisted", "isolated"])(
    "a range of a workspace that bun.lock gives a folder is linked for a dependency on the workspace, %s linker",
    async linker => {
      const { packageDir, packageJson, env } = await setupTest();
      const member = (held: string) =>
        write(
          join(packageDir, "packages", "b", "package.json"),
          JSON.stringify({ name: "b", version: "1.0.0", dependencies: { held } }),
        );
      await Promise.all([
        write(
          packageJson,
          JSON.stringify({ name: "foo", workspaces: ["packages/*"], dependencies: { bb: "workspace:packages/b" } }),
        ),
        member("file:../../held"),
        write(join(packageDir, "held", "package.json"), JSON.stringify({ name: "held", version: "1.0.0" })),
      ]);
      const flags = ["--linker", linker, "--save-text-lockfile"];

      await installWith(flags, [], packageDir, env);
      const lockfile = await file(join(packageDir, "bun.lock")).text();
      const edited = lockfile.replace(`"held": "file:../../held"`, `"held": "^1.0.0"`);
      expect(edited).not.toBe(lockfile);
      await Promise.all([
        write(join(packageDir, "bun.lock"), edited),
        member("^1.0.0"),
        ...["node_modules", join("packages", "b", "node_modules")].map(dir =>
          rm(join(packageDir, dir), { recursive: true, force: true }),
        ),
      ]);
      // The rows of the workspace itself, which the filter leaves out.
      const empty = ["node_modules/b", "node_modules/b/node_modules/held"];
      await installWith(flags, empty, packageDir, env, "--frozen-lockfile", "--filter", "foo");
      expect(await versionSeenThrough(join(packageDir, "node_modules", "bb"), "held")).toBe("1.0.0");
    },
  );

  // A peer names no folder. It is bound to the folder of another dependency, and both linkers read that folder from the
  // project. `provides-peer-deps-1-0-0` and `forward-peer-deps` depend on `peer-deps`, which has the peer `no-deps`.
  describe.each(["hoisted", "isolated"] as const)("a peer bound to a folder of the project, %s linker", linker => {
    const install = installWith.bind(null, ["--linker", linker, "--save-text-lockfile"], []);
    const host = "provides-peer-deps-1-0-0";
    const member = { dependencies: { "no-deps": "file:../vendor", "peer-deps": "1.0.0" } };
    const vendor = (name = "no-deps") => JSON.stringify({ name, version: "9.9.9" });
    /** A tarball of a package with the dependencies `manifest`, which is not in the registry. */
    const tarball = (name: string, manifest: object, files: Record<string, string> = {}) =>
      new Bun.Archive(
        { "package/package.json": JSON.stringify({ name, version: "1.0.0", ...manifest }), ...files },
        { compress: "gzip" },
      ).bytes();

    // The last item is where the dependency on `peer-deps` is: a directory of the project, and a package name in it.
    test.each<[string, Record<string, object>, string[]]>([
      [
        "that a rule gives to one dependent",
        { "package.json": { dependencies: { [host]: "1.0.0" }, overrides: { [`${host}>no-deps`]: "file:./vendor" } } },
        [".", host],
      ],
      [
        "that a nested rule gives to one dependent",
        {
          "package.json": { dependencies: { [host]: "1.0.0" }, overrides: { [host]: { "no-deps": "file:./vendor" } } },
        },
        [".", host],
      ],
      [
        "that a resolution gives to one dependent",
        {
          "package.json": { dependencies: { [host]: "1.0.0" }, resolutions: { [`${host}/no-deps`]: "file:./vendor" } },
        },
        [".", host],
      ],
      [
        "that a rule gives to the peer of one dependent",
        {
          "package.json": {
            dependencies: { "forward-peer-deps": "1.0.0" },
            overrides: { "forward-peer-deps>no-deps": "file:./vendor" },
          },
        },
        [".", "forward-peer-deps"],
      ],
      ["that a workspace depends on", { "package.json": { workspaces: ["a"] }, "a/package.json": member }, ["a"]],
      [
        "that a workspace depends on through a catalog",
        {
          "package.json": { workspaces: { packages: ["a"], catalog: { "no-deps": "file:./vendor" } } },
          "a/package.json": { dependencies: { "no-deps": "catalog:", "peer-deps": "1.0.0" } },
        },
        ["a"],
      ],
      [
        "that a workspace names for its own peer through a catalog",
        {
          "package.json": { workspaces: { packages: ["a"], catalog: { "no-deps": "file:./vendor" } } },
          "a/package.json": { dependencies: { "peer-deps": "1.0.0" }, peerDependencies: { "no-deps": "catalog:" } },
        },
        ["a"],
      ],
      [
        "that a file: package depends on",
        { "package.json": { dependencies: { a: "file:./a" } }, "a/package.json": { version: "1.0.0", ...member } },
        [".", "a"],
      ],
    ])("%s", async (_, manifests, [directory, ...dependent]) => {
      const { packageDir, env } = await setupTest();
      await Promise.all([
        ...Object.entries(manifests).map(([path, manifest]) =>
          write(join(packageDir, path), JSON.stringify({ name: dirname(path) === "." ? "foo" : "a", ...manifest })),
        ),
        write(join(packageDir, "vendor", "package.json"), vendor()),
      ]);
      const from = [join(packageDir, directory), ...dependent];
      const check = async () => {
        expect(await versionSeenThrough(...from, "no-deps")).toBe("9.9.9");
        expect(await versionSeenThrough(...from, "peer-deps", "no-deps")).toBe("9.9.9");
      };

      await install(packageDir, env);
      await check();
      const lockfile = await file(join(packageDir, "bun.lock")).text();
      expect(lockfile).toContain(`"peer-deps/no-deps": ["no-deps@file:vendor", {}]`);
      expect(await install(packageDir, env)).toContain("(no changes)");
      await Promise.all(
        ["node_modules", join("a", "node_modules")].map(dir =>
          rm(join(packageDir, dir), { recursive: true, force: true }),
        ),
      );
      await install(packageDir, env, "--frozen-lockfile");
      await check();
      expect(await file(join(packageDir, "bun.lock")).text()).toBe(lockfile);
    });

    test("that a rule gives to one dependent, from bun.lockb", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await Promise.all([
        write(
          packageJson,
          JSON.stringify({
            name: "foo",
            dependencies: { [host]: "1.0.0" },
            overrides: { [`${host}>no-deps`]: "file:./vendor" },
          }),
        ),
        write(join(packageDir, "vendor", "package.json"), vendor()),
      ]);
      const installBinary = installWith.bind(null, ["--linker", linker], []);

      await installBinary(packageDir, env);
      expect(await versionSeenThrough(packageDir, host, "peer-deps", "no-deps")).toBe("9.9.9");
      expect(["bun.lock", "bun.lockb"].map(name => existsSync(join(packageDir, name)))).toEqual([false, true]);
      await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
      await installBinary(packageDir, env, "--frozen-lockfile");
      expect(await versionSeenThrough(packageDir, host, "peer-deps", "no-deps")).toBe("9.9.9");
    });

    // A copy is made of hard links. A file that is replaced in the folder is no longer the file that a copy has, so
    // each copy is made again, the one for the peer too.
    describe.each<[string, Record<string, object>, string[]]>([
      [
        "that a rule gives to one dependent",
        { "package.json": { dependencies: { [host]: "1.0.0" }, overrides: { [`${host}>no-deps`]: "file:./vendor" } } },
        [".", host],
      ],
      ["that a workspace depends on", { "package.json": { workspaces: ["a"] }, "a/package.json": member }, ["a"]],
    ])("%s follows the folder", (_, manifests, [directory, ...dependent]) => {
      async function project() {
        const { packageDir, env } = await setupTest();
        await Promise.all([
          ...Object.entries(manifests).map(([path, manifest]) =>
            write(join(packageDir, path), JSON.stringify({ name: dirname(path) === "." ? "foo" : "a", ...manifest })),
          ),
          write(join(packageDir, "vendor", "package.json"), vendor()),
          write(join(packageDir, "vendor", "index.js"), "module.exports = 'first';"),
        ]);
        const from = [join(packageDir, directory), ...dependent];
        /** What the dependent and the package with the peer load. */
        const copies = () =>
          Promise.all(
            [["no-deps"], ["peer-deps", "no-deps"]].map(async names => {
              const copy = seenThrough(...from, ...names);
              return { files: await readdirSorted(copy), index: await file(join(copy, "index.js")).text() };
            }),
          );
        const change = async () => {
          await write(join(packageDir, "vendor", "index.js.tmp"), "module.exports = 'second';");
          await rename(join(packageDir, "vendor", "index.js.tmp"), join(packageDir, "vendor", "index.js"));
          await write(join(packageDir, "vendor", "added.js"), "");
        };
        const changed = { files: ["added.js", "index.js", "package.json"], index: "module.exports = 'second';" };
        return { packageDir, env, copies, change, changed };
      }

      test("a replaced file and a new file are in both copies after the next install", async () => {
        const { packageDir, env, copies, change, changed } = await project();

        await install(packageDir, env);
        expect(await install(packageDir, env)).toContain("(no changes)");
        await change();
        expect(await install(packageDir, env)).not.toContain("(no changes)");
        expect(await copies()).toEqual([changed, changed]);
        expect(await install(packageDir, env)).toContain("(no changes)");
      });

      // A copy that is not made of hard links is made again by each install.
      test("with --backend=copyfile", async () => {
        const { packageDir, env, copies, change, changed } = await project();

        await install(packageDir, env, "--backend=copyfile");
        await change();
        await install(packageDir, env, "--backend=copyfile");
        expect(await copies()).toEqual([changed, changed]);
      });
    });

    // The rule names the folder, so the copy for the peer gets the links of the folder, like the copy for the rule.
    // symlink() needs Developer Mode or elevation on Windows.
    test.skipIf(isWindows)("that a rule gives to one dependent and that has a link", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await Promise.all([
        write(
          packageJson,
          JSON.stringify({
            name: "foo",
            dependencies: { [host]: "1.0.0" },
            overrides: { [`${host}>no-deps`]: "file:./vendor" },
          }),
        ),
        write(join(packageDir, "vendor", "package.json"), vendor()),
        write(join(packageDir, "vendor", "plain.js"), "module.exports = 'plain';"),
      ]);
      await symlink("plain.js", join(packageDir, "vendor", "alias.js"));

      await install(packageDir, env);
      const copies = [["no-deps"], ["peer-deps", "no-deps"]].map(names => seenThrough(packageDir, host, ...names));
      expect(await Promise.all(copies.map(copy => readlink(join(copy, "alias.js"))))).toEqual(["plain.js", "plain.js"]);
      expect(await install(packageDir, env)).toContain("(no changes)");
    });

    // The workspace names the folder, so its copy for the peer is set up like the workspace's own copy.
    describe("that a workspace depends on and that has", () => {
      const workspace = async (root: object, folder: object) => {
        const { packageDir, packageJson, env } = await setupTest();
        await Promise.all([
          // `bun pm trust` takes the linker from bunfig.toml.
          registry.writeBunfig(packageDir, { saveTextLockfile: false, linker }),
          write(packageJson, JSON.stringify({ name: "foo", workspaces: ["a"], ...root })),
          write(join(packageDir, "a", "package.json"), JSON.stringify({ name: "a", ...member })),
          write(join(packageDir, "vendor", "package.json"), JSON.stringify({ ...JSON.parse(vendor()), ...folder })),
          write(join(packageDir, "vendor", "build.js"), `require("fs").writeFileSync("built.txt", "");`),
        ]);
        const copies = () =>
          [["no-deps"], ["peer-deps", "no-deps"]].map(names => seenThrough(join(packageDir, "a"), ...names));
        return { packageDir, env, copies };
      };
      const postinstall = { scripts: { postinstall: `${bunExe()} build.js` } };

      test("a trusted script: bun install runs it in the copy for the peer", async () => {
        const { packageDir, env, copies } = await workspace({ trustedDependencies: ["no-deps"] }, postinstall);

        await install(packageDir, env);
        expect(copies().map(copy => existsSync(join(copy, "built.txt")))).toEqual([true, true]);
      });

      test("a blocked script: bun pm trust runs it in the copy for the peer", async () => {
        const { packageDir, env, copies } = await workspace({}, postinstall);

        await install(packageDir, env);
        expect(copies().map(copy => existsSync(join(copy, "built.txt")))).toEqual([false, false]);
        await using proc = spawn({
          cmd: [bunExe(), "pm", "trust", "--all"],
          cwd: packageDir,
          stdout: "pipe",
          stderr: "pipe",
          env,
        });
        const [err, exitCode] = await Promise.all([proc.stderr.text(), proc.exited, proc.stdout.text()]);
        expect(err).not.toContain("error:");
        expect(exitCode).toBe(0);
        expect(copies().map(copy => existsSync(join(copy, "built.txt")))).toEqual([true, true]);
      });

      // symlink() needs Developer Mode or elevation on Windows.
      test.skipIf(isWindows)("a link: the copy for the peer has it", async () => {
        const { packageDir, env, copies } = await workspace({}, {});
        await symlink("build.js", join(packageDir, "vendor", "alias.js"));

        await install(packageDir, env);
        expect(await Promise.all(copies().map(copy => readlink(join(copy, "alias.js"))))).toEqual([
          "build.js",
          "build.js",
        ]);
        expect(await install(packageDir, env)).toContain("(no changes)");
      });
    });

    // The workspace may name a folder anywhere, and so the copy for the peer may come from there too.
    test("that a workspace depends on, outside the project", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      using outside = tempDir("peer-folder-outside-project", { "vendor/package.json": vendor() });
      const folder = join(String(outside), "vendor").replaceAll("\\", "/");
      await Promise.all([
        write(packageJson, JSON.stringify({ name: "foo", workspaces: ["a"] })),
        write(
          join(packageDir, "a", "package.json"),
          JSON.stringify({ name: "a", dependencies: { "no-deps": `file:${folder}`, "peer-deps": "1.0.0" } }),
        ),
      ]);

      await install(packageDir, env);
      expect(await versionSeenThrough(join(packageDir, "a"), "peer-deps", "no-deps")).toBe("9.9.9");
    });

    // A self-contained workspace keeps everything that it needs below itself. `peer-deps` stays there, and the
    // root's copy of the folder is above it, so the peer gets a copy of its own. bun.lock has the trees of the layout
    // without that setting.
    test.skipIf(linker === "isolated")("that the root depends on, below a self-contained workspace", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await Promise.all([
        write(
          packageJson,
          JSON.stringify({
            name: "foo",
            workspaces: ["a"],
            dependencies: { "no-deps": "file:./vendor" },
            trustedDependencies: ["no-deps"],
          }),
        ),
        write(
          join(packageDir, "a", "package.json"),
          JSON.stringify({
            name: "a",
            dependencies: { "peer-deps": "1.0.0" },
            installConfig: { hoistingLimits: "workspaces" },
          }),
        ),
        write(
          join(packageDir, "vendor", "package.json"),
          JSON.stringify({ ...JSON.parse(vendor()), scripts: { postinstall: `${bunExe()} build.js` } }),
        ),
        write(join(packageDir, "vendor", "build.js"), `require("fs").writeFileSync("built.txt", "");`),
      ]);
      const selfContained = installWith.bind(
        null,
        ["--linker", linker, "--save-text-lockfile"],
        ["node_modules/peer-deps"],
      );

      await selfContained(packageDir, env);
      const copies = [
        join(packageDir, "node_modules", "no-deps"),
        join(packageDir, "a", "node_modules", "peer-deps", "node_modules", "no-deps"),
      ];
      expect(seenThrough(join(packageDir, "a"), "peer-deps", "no-deps")).toBe(realpathSync(copies[1]));
      expect(copies.map(copy => existsSync(join(copy, "built.txt")))).toEqual([true, true]);
    });

    // `--production` leaves the workspace's own dependency on the folder out. The peer still needs the folder, and
    // its copy is set up as the workspace's copy would be.
    test("that a workspace depends on for development, with --production", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await Promise.all([
        write(packageJson, JSON.stringify({ name: "foo", workspaces: ["a"] })),
        write(
          join(packageDir, "a", "package.json"),
          JSON.stringify({
            name: "a",
            dependencies: { "peer-deps": "1.0.0" },
            devDependencies: { "no-deps": "file:../vendor" },
          }),
        ),
        write(join(packageDir, "vendor", "package.json"), vendor()),
        write(join(packageDir, "vendor", "plain.js"), "module.exports = 'plain';"),
      ]);
      if (!isWindows) await symlink("plain.js", join(packageDir, "vendor", "alias.js"));
      const production = installWith.bind(
        null,
        ["--linker", linker, "--production"],
        ["node_modules/a/node_modules/no-deps"],
      );

      await install(packageDir, env);
      await Promise.all(
        ["node_modules", join("a", "node_modules")].map(dir =>
          rm(join(packageDir, dir), { recursive: true, force: true }),
        ),
      );
      await production(packageDir, env);
      const copy = seenThrough(join(packageDir, "a"), "peer-deps", "no-deps");
      expect((await file(join(copy, "package.json")).json()).version).toBe("9.9.9");
      if (!isWindows) expect(await readlink(join(copy, "alias.js"))).toBe("plain.js");
      expect(await production(packageDir, env)).toContain("(no changes)");
    });

    // The root's own `peer-deps` keeps the one of `ships-folder` below that package, next to the folder that it ships.
    // `--omit=optional` leaves the dependency on that folder out. The hoisted linker then links the folder for the
    // peer, and is given the peer in place of that dependency.
    test.skipIf(linker === "isolated")(
      "is the folder that the package above it ships, with --omit=optional",
      async () => {
        const { packageDir, packageJson, env } = await setupTest();
        await Promise.all([
          write(
            packageJson,
            JSON.stringify({
              name: "foo",
              dependencies: { "ships-folder": "file:./ships-folder.tgz", "peer-deps": "file:./other" },
            }),
          ),
          write(join(packageDir, "other", "package.json"), vendor("peer-deps")),
          write(
            join(packageDir, "ships-folder.tgz"),
            await tarball(
              "ships-folder",
              { dependencies: { "peer-deps": "1.0.0" }, optionalDependencies: { "no-deps": "file:no-deps" } },
              { "package/no-deps/package.json": JSON.stringify({ name: "no-deps", version: "6.6.6" }) },
            ),
          ),
        ]);

        await install(packageDir, env, "--omit=optional");
        expect(await versionSeenThrough(packageDir, "ships-folder", "peer-deps")).toBe("1.0.0");
        expect(await versionSeenThrough(packageDir, "ships-folder", "peer-deps", "no-deps")).toBe("6.6.6");
        expect(await install(packageDir, env, "--omit=optional")).toContain("(no changes)");
      },
    );

    // The path of a rule for one dependent has to stay in the project. The resolver refuses another one, so the rule
    // and the rows of bun.lock are edited. The copy for the peer is refused like the copy for the rule.
    describe("that a rule gives to one dependent, with a path that leaves the project", () => {
      const refusal = 'error: refusing to install dependency no-deps with unsafe folder path "../outside"';
      async function project(dependencies: object, ...args: string[]) {
        const dir = tempDir("peer-rule-path-leaves-project", {
          "project/vendor/package.json": vendor(),
          "outside/package.json": vendor(),
        });
        const packageDir = join(String(dir), "project");
        const manifest = (path: string) =>
          JSON.stringify({ name: "foo", ...dependencies, overrides: { [`${host}>no-deps`]: `file:${path}` } });
        const tmpDir = join(packageDir, ".bun-tmp");
        const env: NodeJS.Dict<string> = {
          ...bunEnv,
          BUN_INSTALL_CACHE_DIR: join(packageDir, ".bun-cache"),
          BUN_TMPDIR: tmpDir,
          TMPDIR: tmpDir,
          TEMP: tmpDir,
        };
        await Promise.all([
          registry.writeBunfig(packageDir, { saveTextLockfile: false, linker: "hoisted" }),
          write(join(packageDir, "package.json"), manifest("./vendor")),
        ]);

        await install(packageDir, env);
        const lockfile = await file(join(packageDir, "bun.lock")).text();
        expect(lockfile).toContain(`"peer-deps/no-deps": ["no-deps@file:vendor", {}]`);
        await Promise.all([
          write(join(packageDir, "package.json"), manifest("../outside")),
          write(
            join(packageDir, "bun.lock"),
            lockfile
              .replaceAll('"file:./vendor"', '"file:../outside"')
              .replaceAll('"no-deps@file:vendor"', '"no-deps@file:../outside"'),
          ),
          rm(join(packageDir, "node_modules"), { recursive: true, force: true }),
        ]);
        await using proc = spawn({
          cmd: [bunExe(), "install", "--linker", linker, ...args],
          cwd: packageDir,
          stdout: "pipe",
          stderr: "pipe",
          env,
        });
        const [err, exitCode] = await Promise.all([proc.stderr.text(), proc.exited, proc.stdout.text()]);
        return { dir, packageDir, errors: err.split(/\r?\n/).filter(line => line.startsWith("error:")), exitCode };
      }

      test("is refused for the dependent and for the peer", async () => {
        const { dir, packageDir, errors, exitCode } = await project({ dependencies: { [host]: "1.0.0" } });
        using _ = dir;

        // The hoisted tree has a row for the rule and a row for the peer. The isolated one has one store entry.
        expect(errors).toEqual(Array(linker === "hoisted" ? 2 : 1).fill(refusal));
        // The install failed, so a package that needs the folder can be missing too.
        expect(() => seenThrough(packageDir, host, "no-deps")).toThrow("is not installed for");
        expect(() => seenThrough(packageDir, host, "peer-deps", "no-deps")).toThrow("is not installed for");
        expect(exitCode).toBe(1);
      });

      // `--production` leaves the package with the rule out, so only the row of the peer is linked.
      test("is refused for the peer alone", async () => {
        const { dir, packageDir, errors, exitCode } = await project(
          { dependencies: { "peer-deps": "1.0.0" }, devDependencies: { [host]: "1.0.0" } },
          "--production",
        );
        using _ = dir;

        expect(errors).toEqual([refusal]);
        expect(() => seenThrough(packageDir, "peer-deps", "no-deps")).toThrow("is not installed for");
        expect(exitCode).toBe(1);
      });
    });

    // The package with the peer ships a directory at the path that the project's folder has.
    test("is not the directory of that path in the package with the peer", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await Promise.all([
        write(packageJson, JSON.stringify({ name: "foo", workspaces: ["a"] })),
        write(
          join(packageDir, "a", "package.json"),
          JSON.stringify({ name: "a", dependencies: { "no-deps": "file:../vendor", plugin: "file:../plugin.tgz" } }),
        ),
        write(join(packageDir, "vendor", "package.json"), vendor()),
        write(
          join(packageDir, "plugin.tgz"),
          await tarball(
            "plugin",
            { peerDependencies: { "no-deps": "*" } },
            { "package/vendor/package.json": JSON.stringify({ name: "no-deps", version: "6.6.6" }) },
          ),
        ),
      ]);

      await install(packageDir, env);
      expect(await versionSeenThrough(join(packageDir, "a"), "plugin", "no-deps")).toBe("9.9.9");

      // Bun 1.4.5 linked the peer to that directory. The next install makes a copy of the folder in its place.
      if (linker === "hoisted" && !isWindows) {
        const slot = join(packageDir, "node_modules", "plugin", "node_modules", "no-deps");
        await rm(slot, { recursive: true, force: true });
        await symlink("../vendor", slot);
        expect(await versionSeenThrough(join(packageDir, "a"), "plugin", "no-deps")).toBe("6.6.6");
        await install(packageDir, env);
        expect(await versionSeenThrough(join(packageDir, "a"), "plugin", "no-deps")).toBe("9.9.9");
        expect(await install(packageDir, env)).toContain("(no changes)");
      }
    });

    // No package.json and no rule names the folder `vendor`. bun.lock alone gives the folder that a tarball ships a
    // dependency on it, so the copy gets no links.
    test.skipIf(isWindows)("that only bun.lock gives to a dependent gets no links", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await Promise.all([
        write(packageJson, JSON.stringify({ name: "foo", dependencies: { ships: "file:./ships.tgz" } })),
        write(
          join(packageDir, "ships.tgz"),
          await tarball(
            "ships",
            { dependencies: { inner: "file:inner" } },
            { "package/inner/package.json": JSON.stringify({ name: "inner", version: "6.6.6" }) },
          ),
        ),
        write(join(packageDir, "vendor", "package.json"), vendor("loot")),
        write(join(packageDir, "vendor", "plain.js"), "module.exports = 'plain';"),
      ]);
      await symlink("plain.js", join(packageDir, "vendor", "alias.js"));

      await install(packageDir, env);
      const lockfile = await file(join(packageDir, "bun.lock")).text();
      const edited = lockfile.replace(
        `"ships/inner": ["inner@file:inner", {}],`,
        `"ships/inner": ["inner@file:inner", { "dependencies": { "loot": "file:vendor" } }],\n\n    "ships/inner/loot": ["loot@file:vendor", {}],`,
      );
      expect(edited).not.toBe(lockfile);
      await write(join(packageDir, "bun.lock"), edited);
      await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
      await install(packageDir, env);
      const copy =
        linker === "isolated"
          ? join(packageDir, "node_modules", ".bun", "loot@file+vendor", "node_modules", "loot")
          : seenThrough(packageDir, "ships", "inner", "loot");
      expect(["plain.js", "alias.js"].map(name => existsSync(join(copy, name)))).toEqual([true, false]);
    });

    // `one-dep` depends on a range of `no-deps`. bun.lock alone gives it the folder, as a lockfile of another package
    // manager can. Both linkers read the path from the project, and both fail if the folder is not there.
    describe("that only bun.lock gives to a range of an installed package", () => {
      async function project() {
        const { packageDir, packageJson, env } = await setupTest();
        await Promise.all([
          write(packageJson, JSON.stringify({ name: "foo", dependencies: { "one-dep": "1.0.0" } })),
          write(join(packageDir, "vendor", "package.json"), vendor()),
        ]);
        await install(packageDir, env);
        const lockfile = await file(join(packageDir, "bun.lock")).text();
        const edited = lockfile.replace(
          /\n(\s*)"one-dep": \[/,
          `\n$1"one-dep/no-deps": ["no-deps@file:vendor", {}],\n$&`,
        );
        expect(edited).not.toBe(lockfile);
        await write(join(packageDir, "bun.lock"), edited);
        await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
        return { packageDir, env };
      }

      test("is linked", async () => {
        const { packageDir, env } = await project();

        await install(packageDir, env, "--frozen-lockfile");
        expect(await versionSeenThrough(packageDir, "one-dep", "no-deps")).toBe("9.9.9");
        expect(await install(packageDir, env, "--frozen-lockfile")).toContain("(no changes)");
      });

      test("is an error if the folder is not there", async () => {
        const { packageDir, env } = await project();
        await rm(join(packageDir, "vendor"), { recursive: true, force: true });

        await using proc = spawn({
          cmd: [bunExe(), "install", "--linker", linker, "--frozen-lockfile"],
          cwd: packageDir,
          stdout: "pipe",
          stderr: "pipe",
          env,
        });
        const [err, exitCode] = await Promise.all([proc.stderr.text(), proc.exited, proc.stdout.text()]);
        expect(err).toContain(
          linker === "hoisted"
            ? 'error: Could not find folder "file:vendor" for dependency "no-deps"'
            : "failed to link package: no-deps@vendor",
        );
        expect(exitCode).toBe(1);
      });
    });

    // The resolver keeps a peer on the package that it has in bun.lock. After the workspace's dependency moves to
    // another folder, the row of the peer still has the first one. The hoisted linker links what the row has. The
    // isolated linker finds the new folder through the workspace.
    test.todo("that a workspace depends on follows that dependency to another folder", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      const workspace = (folder: string) =>
        write(
          join(packageDir, "a", "package.json"),
          JSON.stringify({ name: "a", dependencies: { "no-deps": `file:../${folder}`, "peer-deps": "1.0.0" } }),
        );
      await Promise.all([
        write(packageJson, JSON.stringify({ name: "foo", workspaces: ["a"] })),
        workspace("vendor"),
        write(join(packageDir, "vendor", "package.json"), vendor()),
        write(join(packageDir, "moved", "package.json"), JSON.stringify({ name: "no-deps", version: "7.7.7" })),
      ]);

      await install(packageDir, env);
      await workspace("moved");
      await install(packageDir, env);
      expect(await versionSeenThrough(join(packageDir, "a"), "peer-deps", "no-deps")).toBe("7.7.7");
      expect(await file(join(packageDir, "bun.lock")).text()).toContain(
        `"peer-deps/no-deps": ["no-deps@file:moved", {}]`,
      );
    });

    // `bun remove` leaves the peer as the only dependency on the folder. bun.lock still has the folder, and both
    // linkers read its path from the project.
    test("that only the peer is left on", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await Promise.all([
        write(
          packageJson,
          JSON.stringify({ name: "foo", dependencies: { "peer-deps": "1.0.0", "no-deps": "file:./vendor" } }),
        ),
        write(join(packageDir, "vendor", "package.json"), vendor()),
      ]);

      await install(packageDir, env);
      expect(await versionSeenThrough(packageDir, "peer-deps", "no-deps")).toBe("9.9.9");
      await using proc = spawn({
        cmd: [bunExe(), "remove", "no-deps", "--linker", linker, "--save-text-lockfile"],
        cwd: packageDir,
        stdout: "pipe",
        stderr: "pipe",
        env,
      });
      const [err, exitCode] = await Promise.all([proc.stderr.text(), proc.exited, proc.stdout.text()]);
      expect(err).not.toContain("error:");
      expect(exitCode).toBe(0);
      expect(await file(join(packageDir, "bun.lock")).text()).toContain(
        `"peer-deps/no-deps": ["no-deps@file:vendor", {}]`,
      );
      await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
      await install(packageDir, env, "--frozen-lockfile");
      expect(await versionSeenThrough(packageDir, "peer-deps", "no-deps")).toBe("9.9.9");
    });

    // `optional-peer-deps` has the optional peer `no-deps`. The root's 1.0.1 keeps 1.0.0 below each workspace. The
    // copy below `a` is next to the folder, which binds the peer. The copy below `b` has a row of its own in bun.lock.
    test("that a workspace depends on, for an optional peer that is placed twice", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      const dependencies = { "optional-peer-deps": "1.0.0" };
      await Promise.all([
        write(
          packageJson,
          JSON.stringify({ name: "foo", workspaces: ["a", "b"], dependencies: { "optional-peer-deps": "1.0.1" } }),
        ),
        write(
          join(packageDir, "a", "package.json"),
          JSON.stringify({ name: "a", dependencies: { "no-deps": "file:../vendor", ...dependencies } }),
        ),
        write(join(packageDir, "b", "package.json"), JSON.stringify({ name: "b", dependencies })),
        write(join(packageDir, "vendor", "package.json"), vendor()),
      ]);

      await install(packageDir, env);
      expect(await file(join(packageDir, "bun.lock")).text()).toContain(
        `"b/optional-peer-deps/no-deps": ["no-deps@file:vendor", {}]`,
      );
      for (const workspace of ["a", "b"]) {
        expect(await versionSeenThrough(join(packageDir, workspace), "optional-peer-deps", "no-deps")).toBe("9.9.9");
      }
      expect(await install(packageDir, env)).toContain("(no changes)");
    });

    // `ships-folder` declares `no-deps` as `file:./no-deps` and ships that folder, which is no folder of the project.
    describe("and a folder that another package ships", () => {
      const shipsFolder = (dependencies: object = { "peer-deps": "1.0.0" }) =>
        tarball(
          "ships-folder",
          { dependencies: { "no-deps": "file:no-deps", ...dependencies } },
          { "package/no-deps/package.json": JSON.stringify({ name: "no-deps", version: "6.6.6" }) },
        );
      // The row of bun.lock for the peer of `peer-deps`, which is hoisted out of `ships-folder`.
      const peerRow = "node_modules/peer-deps/node_modules/no-deps";

      test("the peer gets no copy of a folder that is inside another package", async () => {
        const { packageDir, packageJson, env } = await setupTest();
        await Promise.all([
          write(
            packageJson,
            JSON.stringify({ name: "foo", dependencies: { "ships-folder": "file:./ships-folder.tgz" } }),
          ),
          write(join(packageDir, "ships-folder.tgz"), await shipsFolder()),
        ]);
        const install = installWith.bind(null, ["--linker", linker, "--save-text-lockfile"], [peerRow]);

        await install(packageDir, env);
        expect(await versionSeenThrough(packageDir, "ships-folder", "no-deps")).toBe("6.6.6");
        expect(() => seenThrough(packageDir, "ships-folder", "peer-deps", "no-deps")).toThrow(
          "no-deps is not installed for",
        );
        expect(await install(packageDir, env)).toContain("(no changes)");
      });

      // bun.lock has the text `no-deps@file:no-deps` for the folder that `ships-folder` ships and for the project's
      // folder. Once it is read again, they are one package, and the peer gets the project's folder.
      test.todo(
        "the peer still gets no copy once bun.lock has a folder of the project with the same text",
        async () => {
          const { packageDir, packageJson, env } = await setupTest();
          await Promise.all([
            write(
              packageJson,
              JSON.stringify({
                name: "foo",
                dependencies: { "ships-folder": "file:./ships-folder.tgz", local: "file:./local" },
              }),
            ),
            write(join(packageDir, "ships-folder.tgz"), await shipsFolder()),
            write(
              join(packageDir, "local", "package.json"),
              JSON.stringify({ name: "local", version: "1.0.0", peerDependencies: { "no-deps": "file:../no-deps" } }),
            ),
            write(join(packageDir, "no-deps", "package.json"), vendor()),
          ]);
          const install = installWith.bind(null, ["--linker", linker, "--save-text-lockfile"], [peerRow]);

          await install(packageDir, env);
          await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
          await install(packageDir, env, "--frozen-lockfile");
          expect(() => seenThrough(packageDir, "ships-folder", "peer-deps", "no-deps")).toThrow(
            "no-deps is not installed for",
          );
        },
      );

      // bun.lock has the text `no-deps@file:no-deps` for both folders.
      test("a rule for the peer gives it the project's folder of the same path", async () => {
        const { packageDir, packageJson, env } = await setupTest();
        await Promise.all([
          write(
            packageJson,
            JSON.stringify({
              name: "foo",
              dependencies: { "ships-folder": "file:./ships-folder.tgz" },
              overrides: { "peer-deps>no-deps": "file:./no-deps" },
            }),
          ),
          write(join(packageDir, "ships-folder.tgz"), await shipsFolder()),
          write(join(packageDir, "no-deps", "package.json"), vendor()),
        ]);
        const seen = async () => [
          await versionSeenThrough(packageDir, "ships-folder", "no-deps"),
          await versionSeenThrough(packageDir, "ships-folder", "peer-deps", "no-deps"),
        ];

        await install(packageDir, env);
        expect(await seen()).toEqual(["6.6.6", "9.9.9"]);
        await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
        await install(packageDir, env, "--frozen-lockfile");
        expect(await seen()).toEqual(["6.6.6", "9.9.9"]);
      });

      // The peer of a `file:` package has a path of its own, which is also `file:no-deps` in bun.lock.
      test("a file: package that names the folder for its peer gets the project's folder of the same path", async () => {
        const { packageDir, packageJson, env } = await setupTest();
        await Promise.all([
          write(
            packageJson,
            JSON.stringify({
              name: "foo",
              dependencies: { "ships-folder": "file:./ships-folder.tgz", local: "file:./local" },
            }),
          ),
          write(join(packageDir, "ships-folder.tgz"), await shipsFolder({})),
          write(
            join(packageDir, "local", "package.json"),
            JSON.stringify({ name: "local", version: "1.0.0", peerDependencies: { "no-deps": "file:../no-deps" } }),
          ),
          write(join(packageDir, "no-deps", "package.json"), vendor()),
        ]);
        const seen = async () => [
          await versionSeenThrough(packageDir, "ships-folder", "no-deps"),
          await versionSeenThrough(packageDir, "local", "no-deps"),
        ];

        await install(packageDir, env);
        expect(await seen()).toEqual(["6.6.6", "9.9.9"]);
        await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
        await install(packageDir, env, "--frozen-lockfile");
        expect(await seen()).toEqual(["6.6.6", "9.9.9"]);
      });
    });
  });

  // A folder's own node_modules is whatever an install in that folder left there, so it isn't part of the dependency.
  // Bun installs what's in bun.lock. The exception is what the folder bundles, which Bun doesn't install and which is
  // loaded from there.
  test.each(["hoisted", "isolated"])(
    "a folder's own node_modules only provides what it bundles, %s linker",
    async linker => {
      const { packageDir, packageJson, env } = await setupTest();
      const inFolder = (name: string, json: object) =>
        write(join(packageDir, "local", "node_modules", name, "package.json"), JSON.stringify({ name, ...json }));
      await Promise.all([
        write(
          packageJson,
          JSON.stringify({ name: "foo", dependencies: { local: "file:./local", "no-deps": "2.0.0" } }),
        ),
        write(
          join(packageDir, "local", "package.json"),
          JSON.stringify({
            name: "local",
            version: "1.0.0",
            dependencies: { "no-deps": "1.0.0", "a-dep": "1.0.1" },
            bundleDependencies: ["no-deps"],
          }),
        ),
        inFolder("no-deps", { version: "1.0.0", bundled: true }),
        write(
          join(packageDir, "local", "node_modules", "no-deps", "index.js"),
          `module.exports = require("next-to-it/package.json").version;`,
        ),
        inFolder("next-to-it", { version: "3.2.1" }),
        inFolder("a-dep", { version: "9.9.9" }),
      ]);
      const install = async (...args: string[]) => {
        await using proc = spawn({
          cmd: [bunExe(), "install", "--linker", linker, "--save-text-lockfile", ...args],
          cwd: packageDir,
          stdout: "pipe",
          stderr: "pipe",
          env,
        });
        const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect(err).not.toContain("error:");
        expect(exitCode).toBe(0);
        return out;
      };
      const check = async () => {
        await using proc = spawn({
          cmd: [
            bunExe(),
            "--no-install",
            "-p",
            `const local = require("module").createRequire(require.resolve("local/package.json"));
          JSON.stringify([
            local("no-deps/package.json").bundled,
            local("no-deps"),
            local("a-dep/package.json").version,
            require("no-deps/package.json").version,
          ])`,
          ],
          cwd: packageDir,
          stdout: "pipe",
          stderr: "pipe",
          env,
        });
        const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect({ out, err, exitCode }).toEqual({ out: `[true,"3.2.1","1.0.1","2.0.0"]\n`, err: "", exitCode: 0 });
      };

      await install();
      await check();
      expect(await file(join(packageDir, "bun.lock")).text()).toContain(`"local/no-deps": ["no-deps@1.0.0", `);
      expect(await install()).toContain("(no changes)");
      await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
      await install("--frozen-lockfile");
      await check();
    },
  );

  // One module instance, whether it is loaded by its name or by its path, and with all that the tarball has below it.
  test("the hoisted linker links a folder that a registry package ships to where it is", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(packageJson, JSON.stringify({ name: "foo", dependencies: { "file-dep": "1.0.0" } }));

    await runBunInstall(env, packageDir);

    const fileDep = join(packageDir, "node_modules", "file-dep");
    const files = join(fileDep, "node_modules", "files");
    expect(lstatSync(files).isSymbolicLink()).toBe(true);
    expect(realpathSync(files)).toBe(realpathSync(join(fileDep, "the-files")));

    const { out } = await runBunInstall(env, packageDir, { savesLockfile: false });
    expect(out).toContain("(no changes)");
  });
});

test.concurrent("name from manifest is scoped and url encoded", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  await write(
    packageJson,
    JSON.stringify({
      name: "foo",
      dependencies: {
        // `name` in the manifest for these packages is manually changed
        // to use `%40` and `%2f`
        "@url/encoding.2": "1.0.1",
        "@url/encoding.3": "1.0.1",
      },
    }),
  );

  await runBunInstall(env, packageDir);
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

  const files = await Promise.all([
    file(join(packageDir, "node_modules", "@url", "encoding.2", "package.json")).json(),
    file(join(packageDir, "node_modules", "@url", "encoding.3", "package.json")).json(),
  ]);

  expect(files).toEqual([
    { name: "@url/encoding.2", version: "1.0.1" },
    { name: "@url/encoding.3", version: "1.0.1" },
  ]);
});

describe.concurrent("update", () => {
  test("duplicate peer dependency (one package is invalid_package_id)", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: {
          "no-deps": "^1.0.0",
        },
        peerDependencies: {
          "no-deps": "^1.0.0",
        },
      }),
    );

    await runBunUpdate(env, packageDir);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(await file(packageJson).json()).toEqual({
      name: "foo",
      dependencies: {
        "no-deps": "^1.1.0",
      },
      peerDependencies: {
        "no-deps": "^1.0.0",
      },
    });

    expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toMatchObject({
      version: "1.1.0",
    });
  });
  test("dist-tags", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: {
          "a-dep": "latest",
        },
      }),
    );

    await runBunInstall(env, packageDir);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(await file(join(packageDir, "node_modules", "a-dep", "package.json")).json()).toMatchObject({
      name: "a-dep",
      version: "1.0.10",
    });

    // Update without args, `latest` should stay
    await runBunUpdate(env, packageDir);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(await file(packageJson).json()).toStrictEqual({
      name: "foo",
      dependencies: {
        "a-dep": "latest",
      },
    });

    // Update with `a-dep` and without `--latest`, `latest` should stay; only bun.lock follows the tag
    await runBunUpdate(env, packageDir, ["a-dep"]);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(await file(packageJson).json()).toStrictEqual({
      name: "foo",
      dependencies: {
        "a-dep": "latest",
      },
    });

    // Update with `--latest`, `latest` should be replaced with the installed version
    await runBunUpdate(env, packageDir, ["--latest"]);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(await file(packageJson).json()).toStrictEqual({
      name: "foo",
      dependencies: {
        "a-dep": "^1.0.10",
      },
    });
    expect((await file(join(packageDir, "node_modules", "a-dep", "package.json")).json()).version).toBe("1.0.10");
  });
  describe("exact versions stay exact", () => {
    const runs = [
      { version: "1.0.1", dependency: "a-dep", latest: "1.0.10" },
      { version: "npm:a-dep@1.0.1", dependency: "aliased", latest: "npm:a-dep@1.0.10" },
    ];
    test.each(runs)("$dependency", async ({ version, dependency, latest }) => {
      const { packageDir, packageJson, env } = await setupTest();
      await write(
        packageJson,
        JSON.stringify({
          name: "foo",
          dependencies: {
            [dependency]: version,
          },
        }),
      );
      async function check(version: string) {
        assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

        expect(await file(join(packageDir, "node_modules", dependency, "package.json")).json()).toMatchObject({
          name: "a-dep",
          version: version.replace(/.*@/, ""),
        });

        expect(await file(packageJson).json()).toMatchObject({
          dependencies: {
            [dependency]: version,
          },
        });
      }
      await runBunInstall(env, packageDir);
      await check(version);

      let { out } = await runBunUpdate(env, packageDir);
      expect(out).toEqual([
        expect.stringContaining("bun update v1."),
        "",
        // The exact pin doesn't move, so the minified package.json written above isn't rewritten.
        "Checked 1 install across 2 packages (no changes)",
      ]);
      await check(version);

      // Naming the exact pin does not move it either.
      ({ out } = await runBunUpdate(env, packageDir, [dependency]));
      expect(out).toEqual([
        expect.stringContaining("bun update v1."),
        "",
        "Checked 1 install across 2 packages (no changes)",
      ]);
      await check(version);

      // this will actually update the package, but the version should remain exact
      ({ out } = await runBunUpdate(env, packageDir, ["--latest"]));
      expect(out).toEqual([
        expect.stringContaining("bun update v1."),
        "",
        `^ ${dependency} 1.0.1 -> 1.0.10`,
        "",
        "1 package installed",
      ]);
      await check(latest);
    });
  });
  describe("tilde", () => {
    test("without args", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await write(
        packageJson,
        JSON.stringify({
          name: "foo",
          dependencies: {
            "no-deps": "~1.0.0",
          },
        }),
      );

      await runBunInstall(env, packageDir);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

      expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toMatchObject({
        name: "no-deps",
        version: "1.0.1",
      });

      let { out } = await runBunUpdate(env, packageDir);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

      expect(out).toEqual([
        expect.stringContaining("bun update v1."),
        "",
        "Checked 1 install across 2 packages (up to date, package.json synced)",
      ]);
      expect(await file(packageJson).json()).toEqual({
        name: "foo",
        dependencies: {
          "no-deps": "~1.0.1",
        },
      });

      // another update does not change anything (previously the version would update because it was changed to `^1.0.1`)
      ({ out } = await runBunUpdate(env, packageDir));
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

      expect(out).toEqual([
        expect.stringContaining("bun update v1."),
        "",
        "Checked 1 install across 2 packages (no changes)",
      ]);
      expect(await file(packageJson).json()).toEqual({
        name: "foo",
        dependencies: {
          "no-deps": "~1.0.1",
        },
      });
    });

    for (const latest of [true, false]) {
      test(`update no args${latest ? " --latest" : ""}`, async () => {
        const { packageDir, packageJson, env } = await setupTest();
        await write(
          packageJson,
          JSON.stringify({
            name: "foo",
            dependencies: {
              "a1": "npm:no-deps@1",
              "a10": "npm:no-deps@~1.0",
              "a11": "npm:no-deps@^1.0",
              "a12": "npm:no-deps@~1.0.1",
              "a13": "npm:no-deps@^1.0.1",
              "a14": "npm:no-deps@~1.1.0",
              "a15": "npm:no-deps@^1.1.0",
              "a2": "npm:no-deps@1.0",
              "a3": "npm:no-deps@1.1",
              "a4": "npm:no-deps@1.0.1",
              "a5": "npm:no-deps@1.1.0",
              "a6": "npm:no-deps@~1",
              "a7": "npm:no-deps@^1",
              "a8": "npm:no-deps@~1.1",
              "a9": "npm:no-deps@^1.1",
            },
          }),
        );

        if (latest) {
          await runBunUpdate(env, packageDir, ["--latest"]);
          assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

          expect(await file(packageJson).json()).toStrictEqual({
            name: "foo",
            dependencies: {
              "a1": "npm:no-deps@^2.0.0",
              "a10": "npm:no-deps@~2.0.0",
              "a11": "npm:no-deps@^2.0.0",
              "a12": "npm:no-deps@~2.0.0",
              "a13": "npm:no-deps@^2.0.0",
              "a14": "npm:no-deps@~2.0.0",
              "a15": "npm:no-deps@^2.0.0",
              "a2": "npm:no-deps@~2.0.0",
              "a3": "npm:no-deps@~2.0.0",
              "a4": "npm:no-deps@2.0.0",
              "a5": "npm:no-deps@2.0.0",
              "a6": "npm:no-deps@~2.0.0",
              "a7": "npm:no-deps@^2.0.0",
              "a8": "npm:no-deps@~2.0.0",
              "a9": "npm:no-deps@^2.0.0",
            },
          });
        } else {
          await runBunUpdate(env, packageDir);
          assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

          // bare `1` / `1.0` / `1.1` and `~1` keep their ceiling from the omitted components, so they stay as written
          expect(await file(packageJson).json()).toStrictEqual({
            name: "foo",
            dependencies: {
              "a1": "npm:no-deps@1",
              "a10": "npm:no-deps@~1.0.1",
              "a11": "npm:no-deps@^1.1.0",
              "a12": "npm:no-deps@~1.0.1",
              "a13": "npm:no-deps@^1.1.0",
              "a14": "npm:no-deps@~1.1.0",
              "a15": "npm:no-deps@^1.1.0",
              "a2": "npm:no-deps@1.0",
              "a3": "npm:no-deps@1.1",
              "a4": "npm:no-deps@1.0.1",
              "a5": "npm:no-deps@1.1.0",
              "a6": "npm:no-deps@~1",
              "a7": "npm:no-deps@^1.1.0",
              "a8": "npm:no-deps@~1.1.0",
              "a9": "npm:no-deps@^1.1.0",
            },
          });
        }
        const files = await Promise.all(
          ["a1", "a10", "a11", "a12", "a13", "a14", "a15", "a2", "a3", "a4", "a5", "a6", "a7", "a8", "a9"].map(alias =>
            file(join(packageDir, "node_modules", alias, "package.json")).json(),
          ),
        );

        if (latest) {
          // each version should be "2.0.0"
          expect(files).toMatchObject(Array(15).fill({ version: "2.0.0" }));
        } else {
          expect(files).toMatchObject([
            { version: "1.1.0" },
            { version: "1.0.1" },
            { version: "1.1.0" },
            { version: "1.0.1" },
            { version: "1.1.0" },
            { version: "1.1.0" },
            { version: "1.1.0" },
            { version: "1.0.1" },
            { version: "1.1.0" },
            { version: "1.0.1" },
            { version: "1.1.0" },
            { version: "1.1.0" },
            { version: "1.1.0" },
            { version: "1.1.0" },
            { version: "1.1.0" },
          ]);
        }
      });
    }

    test("with package name in args", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await write(
        packageJson,
        JSON.stringify({
          name: "foo",
          dependencies: {
            "a-dep": "1.0.3",
            "no-deps": "~1.0.0",
          },
        }),
      );

      await runBunInstall(env, packageDir);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

      expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toMatchObject({
        name: "no-deps",
        version: "1.0.1",
      });

      let { out } = await runBunUpdate(env, packageDir, ["no-deps"]);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

      expect(out).toStrictEqual([
        expect.stringContaining("bun update v1."),
        "",
        "Checked 2 installs across 3 packages (up to date, package.json synced)",
      ]);
      expect(await file(packageJson).json()).toStrictEqual({
        name: "foo",
        dependencies: {
          "a-dep": "1.0.3",
          "no-deps": "~1.0.1",
        },
      });

      // update with --latest should only change the update request and keep `~`
      ({ out } = await runBunUpdate(env, packageDir, ["no-deps", "--latest"]));
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

      expect(out).toStrictEqual([
        expect.stringContaining("bun update v1."),
        "",
        "^ no-deps 1.0.1 -> 2.0.0",
        "",
        "1 package installed",
      ]);
      expect(await file(packageJson).json()).toStrictEqual({
        name: "foo",
        dependencies: {
          "a-dep": "1.0.3",
          "no-deps": "~2.0.0",
        },
      });
    });
  });
  describe("alises", () => {
    test("update all", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await write(
        packageJson,
        JSON.stringify({
          name: "foo",
          dependencies: {
            "aliased-dep": "npm:no-deps@^1.0.0",
          },
        }),
      );

      await runBunUpdate(env, packageDir);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

      expect(await file(packageJson).json()).toEqual({
        name: "foo",
        dependencies: {
          "aliased-dep": "npm:no-deps@^1.1.0",
        },
      });
      expect(await file(join(packageDir, "node_modules", "aliased-dep", "package.json")).json()).toMatchObject({
        name: "no-deps",
        version: "1.1.0",
      });
    });
    test("update specific aliased package", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await write(
        packageJson,
        JSON.stringify({
          name: "foo",
          dependencies: {
            "aliased-dep": "npm:no-deps@^1.0.0",
          },
        }),
      );

      await runBunUpdate(env, packageDir, ["aliased-dep"]);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

      expect(await file(packageJson).json()).toEqual({
        name: "foo",
        dependencies: {
          "aliased-dep": "npm:no-deps@^1.1.0",
        },
      });
      expect(await file(join(packageDir, "node_modules", "aliased-dep", "package.json")).json()).toMatchObject({
        name: "no-deps",
        version: "1.1.0",
      });
    });
    test("with pre and build tags", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await write(
        packageJson,
        JSON.stringify({
          name: "foo",
          dependencies: {
            "aliased-dep": "npm:prereleases-3@5.0.0-alpha.150",
          },
        }),
      );

      await runBunUpdate(env, packageDir);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

      expect(await file(packageJson).json()).toMatchObject({
        name: "foo",
        dependencies: {
          "aliased-dep": "npm:prereleases-3@5.0.0-alpha.150",
        },
      });

      expect(await file(join(packageDir, "node_modules", "aliased-dep", "package.json")).json()).toMatchObject({
        name: "prereleases-3",
        version: "5.0.0-alpha.150",
      });

      const { out } = await runBunUpdate(env, packageDir, ["--latest"]);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

      expect(out).toEqual([
        expect.stringContaining("bun update v1."),
        "",
        "^ aliased-dep 5.0.0-alpha.150 -> 5.0.0-alpha.153",
        "",
        "1 package installed",
      ]);
      expect(await file(packageJson).json()).toMatchObject({
        name: "foo",
        dependencies: {
          "aliased-dep": "npm:prereleases-3@5.0.0-alpha.153",
        },
      });
    });
  });
  describe("leading whitespace in the version literal", () => {
    // The installer ignores leading whitespace in a package.json version, so each of these must
    // end up exactly where the same command takes the value without the whitespace.
    const cases: [dependency: string, version: string, args: string[], updated: string, installed: string][] = [
      ["aliased-dep", " npm:no-deps@^1.0.0", ["aliased-dep"], "npm:no-deps@^1.1.0", "1.1.0"],
      ["aliased-dep", " npm:no-deps@^1.0.0", [], "npm:no-deps@^1.1.0", "1.1.0"],
      ["aliased-dep", " npm:no-deps@^1.0.0", ["--latest"], "npm:no-deps@^2.0.0", "2.0.0"],
      ["aliased-dep", "\tnpm:no-deps@~1.0.0", [], "npm:no-deps@~1.0.1", "1.0.1"],
      ["aliased-dep", "\tnpm:no-deps@~1.0.0", ["--latest"], "npm:no-deps@~2.0.0", "2.0.0"],
      ["no-deps", " ^1.0.0", [], "^1.1.0", "1.1.0"],
      ["no-deps", " ^1.0.0", ["no-deps"], "^1.1.0", "1.1.0"],
      ["no-deps", " ^1.0.0", ["--latest"], "^2.0.0", "2.0.0"],
      ["no-deps", "\n~1.0.0", [], "~1.0.1", "1.0.1"],
    ];

    for (const [dependency, version, args, updated, installed] of cases) {
      test(`${JSON.stringify(version)} with \`bun update${args.map(arg => ` ${arg}`).join("")}\``, async () => {
        const { packageDir, packageJson, env } = await setupTest();
        await write(
          packageJson,
          JSON.stringify({
            name: "foo",
            dependencies: {
              [dependency]: version,
            },
          }),
        );

        await runBunUpdate(env, packageDir, args);
        assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

        expect(await file(packageJson).json()).toEqual({
          name: "foo",
          dependencies: {
            [dependency]: updated,
          },
        });
        expect(await file(join(packageDir, "node_modules", dependency, "package.json")).json()).toMatchObject({
          name: "no-deps",
          version: installed,
        });
      });
    }

    test("bun update --interactive keeps the alias and the range prefix", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await write(
        packageJson,
        JSON.stringify({
          name: "foo",
          dependencies: {
            "aliased-dep": " npm:no-deps@^1.0.0",
            "no-deps": "\t~1.0.0",
          },
        }),
      );
      await runBunInstall(env, packageDir);

      // `a` selects every package, enter confirms. bunEnv lets the prompt read keys from a pipe.
      await using proc = spawn({
        cmd: [bunExe(), "update", "--interactive", "--latest"],
        cwd: packageDir,
        env,
        stdin: new Blob(["a\r"]),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ out, err, exitCode }).toMatchObject({ exitCode: 0 });

      expect(await file(packageJson).json()).toEqual({
        name: "foo",
        dependencies: {
          "aliased-dep": "npm:no-deps@^2.0.0",
          "no-deps": "~2.0.0",
        },
      });
      expect(await file(join(packageDir, "node_modules", "aliased-dep", "package.json")).json()).toMatchObject({
        name: "no-deps",
        version: "2.0.0",
      });
    });

    test("a catalog reference in an earlier dependency group isn't changed", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      // devDependencies are visited before dependencies. The entry recorded for `dependencies`
      // must not be spent rewriting the `catalog:` reference.
      await write(
        packageJson,
        JSON.stringify({
          name: "foo",
          workspaces: {
            catalog: {
              "no-deps": "^1.0.0",
            },
          },
          devDependencies: {
            "no-deps": " catalog:",
          },
          dependencies: {
            "no-deps": " ^1.0.0",
          },
        }),
      );

      await runBunUpdate(env, packageDir);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

      expect(await file(packageJson).json()).toEqual({
        name: "foo",
        workspaces: {
          catalog: {
            "no-deps": "^1.1.0",
          },
        },
        devDependencies: {
          "no-deps": " catalog:",
        },
        dependencies: {
          "no-deps": "^1.1.0",
        },
      });
    });
  });
  test("--no-save will update packages in node_modules and not save to package.json", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: {
          "a-dep": "1.0.1",
        },
      }),
    );

    let { out } = await runBunUpdate(env, packageDir, ["--no-save"]);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(out).toEqual([
      expect.stringContaining("bun update v1."),
      "",
      expect.stringContaining("+ a-dep@1.0.1"),
      "",
      "1 package installed",
    ]);
    expect(await file(packageJson).json()).toEqual({
      name: "foo",
      dependencies: {
        "a-dep": "1.0.1",
      },
    });

    await write(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: {
          "a-dep": "^1.0.1",
        },
      }),
    );

    ({ out } = await runBunUpdate(env, packageDir, ["--no-save"]));
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(out).toEqual([
      expect.stringContaining("bun update v1."),
      "",
      expect.stringContaining("+ a-dep@1.0.10"),
      "",
      "1 package installed",
    ]);
    expect(await file(packageJson).json()).toEqual({
      name: "foo",
      dependencies: {
        "a-dep": "^1.0.1",
      },
    });

    // now save
    ({ out } = await runBunUpdate(env, packageDir));
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(out).toEqual([
      expect.stringContaining("bun update v1."),
      "",
      "Checked 1 install across 2 packages (up to date, package.json synced)",
    ]);
    expect(await file(packageJson).json()).toEqual({
      name: "foo",
      dependencies: {
        "a-dep": "^1.0.10",
      },
    });
  });
  test("update won't update beyond version range unless the specified version allows it", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: {
          "dep-with-tags": "^1.0.0",
        },
      }),
    );

    await runBunUpdate(env, packageDir);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(await file(packageJson).json()).toEqual({
      name: "foo",
      dependencies: {
        "dep-with-tags": "^1.0.1",
      },
    });
    expect(await file(join(packageDir, "node_modules", "dep-with-tags", "package.json")).json()).toMatchObject({
      version: "1.0.1",
    });
    // update with package name does not update beyond version range
    await runBunUpdate(env, packageDir, ["dep-with-tags"]);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(await file(packageJson).json()).toEqual({
      name: "foo",
      dependencies: {
        "dep-with-tags": "^1.0.1",
      },
    });
    expect(await file(join(packageDir, "node_modules", "dep-with-tags", "package.json")).json()).toMatchObject({
      version: "1.0.1",
    });

    // now update with a higher version range
    await runBunUpdate(env, packageDir, ["dep-with-tags@^2.0.0"]);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(await file(packageJson).json()).toEqual({
      name: "foo",
      dependencies: {
        "dep-with-tags": "^2.0.1",
      },
    });
    expect(await file(join(packageDir, "node_modules", "dep-with-tags", "package.json")).json()).toMatchObject({
      version: "2.0.1",
    });
  });
  test("update should update all packages in the current workspace", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(
      packageJson,
      JSON.stringify({
        name: "foo",
        workspaces: ["packages/*"],
        dependencies: {
          "what-bin": "^1.0.0",
          "uses-what-bin": "^1.0.0",
          "optional-native": "^1.0.0",
          "peer-deps-too": "^1.0.0",
          "two-range-deps": "^1.0.0",
          // Pins no-deps@2.0.0, which two-range-deps' no-deps@^1.0.0 cannot dedupe onto,
          // so every install has the same two copies of no-deps. one-fixed-dep@1.0.0 pins
          // no-deps@1.0.0, and whether the range then added 1.1.0 or settled on that pin
          // depended on manifest arrival order (the count below used to be 19 or 20).
          "one-fixed-dep": "^2.0.0",
          "no-deps-bins": "^2.0.0",
          "left-pad": "^1.0.0",
          "native": "1.0.0",
          "dep-loop-entry": "1.0.0",
          "dep-with-tags": "^2.0.0",
          "dev-deps": "1.0.0",
          "a-dep": "^1.0.0",
        },
      }),
    );

    const originalWorkspaceJSON = {
      name: "pkg1",
      version: "1.0.0",
      dependencies: {
        "what-bin": "^1.0.0",
        "uses-what-bin": "^1.0.0",
        "optional-native": "^1.0.0",
        "peer-deps-too": "^1.0.0",
        "two-range-deps": "^1.0.0",
        "one-fixed-dep": "^2.0.0",
        "no-deps-bins": "^2.0.0",
        "left-pad": "^1.0.0",
        "native": "1.0.0",
        "dep-loop-entry": "1.0.0",
        "dep-with-tags": "^2.0.0",
        "dev-deps": "1.0.0",
        "a-dep": "^1.0.0",
      },
    };

    await write(join(packageDir, "packages", "pkg1", "package.json"), JSON.stringify(originalWorkspaceJSON));

    // initial install, update root
    let { out } = await runBunUpdate(env, packageDir);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(out).toEqual([
      expect.stringContaining("bun update v1."),
      "",
      "+ a-dep@1.0.10",
      "+ dep-loop-entry@1.0.0",
      "+ dep-with-tags@2.0.1 (v3.0.0 available)",
      "+ dev-deps@1.0.0",
      "+ left-pad@1.0.0",
      "+ native@1.0.0",
      "+ no-deps-bins@2.0.0",
      "+ one-fixed-dep@2.0.0",
      "+ optional-native@1.0.0",
      "+ peer-deps-too@1.0.0",
      "+ two-range-deps@1.0.0",
      "+ uses-what-bin@1.5.0",
      "+ what-bin@1.5.0",
      "",
      expect.stringContaining(`${installsWithOptionalNative + 1} packages installed`),
      "",
      "Blocked 1 postinstall. Run `bun pm untrusted` for details.",
      "",
    ]);

    let lockfile = parseLockfile(packageDir);
    // make sure this is valid
    expect(lockfile).toMatchNodeModulesAt(packageDir);
    expect(await file(packageJson).json()).toEqual({
      name: "foo",
      workspaces: ["packages/*"],
      dependencies: {
        "what-bin": "^1.5.0",
        "uses-what-bin": "^1.5.0",
        "optional-native": "^1.0.0",
        "peer-deps-too": "^1.0.0",
        "two-range-deps": "^1.0.0",
        "one-fixed-dep": "^2.0.0",
        "no-deps-bins": "^2.0.0",
        "left-pad": "^1.0.0",
        "native": "1.0.0",
        "dep-loop-entry": "1.0.0",
        "dep-with-tags": "^2.0.1",
        "dev-deps": "1.0.0",
        "a-dep": "^1.0.10",
      },
    });
    // workspace hasn't changed
    expect(await file(join(packageDir, "packages", "pkg1", "package.json")).json()).toEqual(originalWorkspaceJSON);

    // now update the workspace, first a couple packages, then all
    ({ out } = await runBunUpdate(env, join(packageDir, "packages", "pkg1"), [
      "what-bin",
      "uses-what-bin",
      "a-dep@1.0.5",
    ]));
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    // what-bin and uses-what-bin already resolve to the hoisted 1.5.0, so only the a-dep pin moves
    expect(out).toStrictEqual([
      expect.stringContaining("bun update v1."),
      "",
      "^ a-dep 1.0.10 -> 1.0.5 (v1.0.10 available)",
      "",
      "1 package installed",
    ]);
    // lockfile = parseLockfile(packageDir);
    // expect(lockfile).toMatchNodeModulesAt(packageDir);
    expect(await file(join(packageDir, "packages", "pkg1", "package.json")).json()).toMatchObject({
      dependencies: {
        "what-bin": "^1.5.0",
        "uses-what-bin": "^1.5.0",
        "optional-native": "^1.0.0",
        "peer-deps-too": "^1.0.0",
        "two-range-deps": "^1.0.0",
        "one-fixed-dep": "^2.0.0",
        "no-deps-bins": "^2.0.0",
        "left-pad": "^1.0.0",
        "native": "1.0.0",
        "dep-loop-entry": "1.0.0",
        "dep-with-tags": "^2.0.0",
        "dev-deps": "1.0.0",

        // a-dep should keep caret
        "a-dep": "^1.0.5",
      },
    });

    expect(await file(join(packageDir, "node_modules", "a-dep", "package.json")).json()).toMatchObject({
      name: "a-dep",
      version: "1.0.10",
    });

    expect(
      await file(join(packageDir, "packages", "pkg1", "node_modules", "a-dep", "package.json")).json(),
    ).toMatchObject({
      name: "a-dep",
      version: "1.0.5",
    });

    ({ out } = await runBunUpdate(env, join(packageDir, "packages", "pkg1"), ["a-dep@^1.0.5"]));
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    // pkg1's a-dep moves 1.0.5 -> 1.0.10 onto the hoisted copy, so the nested copy goes away and nothing new is installed
    expect(out).toContain("^ a-dep 1.0.5 -> 1.0.10");
    expect(await exists(join(packageDir, "packages", "pkg1", "node_modules", "a-dep"))).toBe(false);
    expect(parseLockfile(packageDir).package_index["a-dep"]).toBeNumber();
    expect(await file(join(packageDir, "node_modules", "a-dep", "package.json")).json()).toMatchObject({
      name: "a-dep",
      version: "1.0.10",
    });
    expect(await file(join(packageDir, "packages", "pkg1", "package.json")).json()).toMatchObject({
      dependencies: {
        "what-bin": "^1.5.0",
        "uses-what-bin": "^1.5.0",
        "optional-native": "^1.0.0",
        "peer-deps-too": "^1.0.0",
        "two-range-deps": "^1.0.0",
        "one-fixed-dep": "^2.0.0",
        "no-deps-bins": "^2.0.0",
        "left-pad": "^1.0.0",
        "native": "1.0.0",
        "dep-loop-entry": "1.0.0",
        "dep-with-tags": "^2.0.0",
        "dev-deps": "1.0.0",
        "a-dep": "^1.0.10",
      },
    });
  });
  describe("update different dependency groups", () => {
    const groups = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
    const cases = [true, false].flatMap(args => groups.map(group => ({ args, group })));
    test.each(cases)("a-dep in $group (args: $args)", async ({ args, group }) => {
      const { packageDir, packageJson, env } = await setupTest();
      await write(
        packageJson,
        JSON.stringify({
          name: "foo",
          [group]: {
            "a-dep": "^1.0.0",
          },
        }),
      );

      const { out } = args ? await runBunUpdate(env, packageDir, ["a-dep"]) : await runBunUpdate(env, packageDir);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

      expect(out).toStrictEqual([
        expect.stringContaining("bun update v1."),
        "",
        "+ a-dep@1.0.10",
        "",
        "1 package installed",
      ]);
      expect(await file(packageJson).json()).toStrictEqual({
        name: "foo",
        [group]: {
          "a-dep": "^1.0.10",
        },
      });
      expect(await file(join(packageDir, "node_modules", "a-dep", "package.json")).json()).toEqual({
        name: "a-dep",
        version: "1.0.10",
      });
    });
  });
  test("it should update packages from update requests", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: {
          "no-deps": "1.0.0",
        },
        workspaces: ["packages/*"],
      }),
    );

    await write(
      join(packageDir, "packages", "pkg1", "package.json"),
      JSON.stringify({
        name: "pkg1",
        version: "1.0.0",
        dependencies: {
          "a-dep": "^1.0.0",
        },
      }),
    );

    await write(
      join(packageDir, "packages", "pkg2", "package.json"),
      JSON.stringify({
        name: "pkg2",
        dependencies: {
          "pkg1": "*",
          "is-number": "*",
        },
      }),
    );

    await runBunInstall(env, packageDir);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toMatchObject({
      version: "1.0.0",
    });
    expect(await file(join(packageDir, "node_modules", "a-dep", "package.json")).json()).toMatchObject({
      version: "1.0.10",
    });
    expect(await file(join(packageDir, "node_modules", "pkg1", "package.json")).json()).toMatchObject({
      version: "1.0.0",
    });

    // update no-deps, no range, no change to the resolved version
    let { out } = await runBunUpdate(env, packageDir, ["no-deps"]);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(out).toStrictEqual([
      expect.stringContaining("bun update v1."),
      "",
      "Checked 5 installs across 6 packages (no changes)",
    ]);
    expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toMatchObject({
      version: "1.0.0",
    });

    // a name only the root declares is out of scope inside pkg1: error, nothing written
    {
      await using proc = spawn({
        cmd: [bunExe(), "update", "no-deps"],
        cwd: join(packageDir, "packages", "pkg1"),
        stdout: "pipe",
        stderr: "pipe",
        env,
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe(
        'error: "no-deps" is not a dependency of this workspace\n    bun update -r no-deps\n    bun update --filter foo no-deps\n',
      );
      expect(stdout).not.toContain("no-deps");
      expect(exitCode).toBe(1);
    }
    expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toMatchObject({
      version: "1.0.0",
    });
    expect(await file(join(packageDir, "packages", "pkg1", "package.json")).json()).toStrictEqual({
      name: "pkg1",
      version: "1.0.0",
      dependencies: {
        "a-dep": "^1.0.0",
      },
    });

    // update root package.json no-deps to ^1.0.0 and update it
    await write(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: {
          "no-deps": "^1.0.0",
        },
        workspaces: ["packages/*"],
      }),
    );

    ({ out } = await runBunUpdate(env, packageDir, ["no-deps"]));
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(out).toStrictEqual([
      expect.stringContaining("bun update v1."),
      "",
      "^ no-deps 1.0.0 -> 1.1.0 (v2.0.0 available)",
      "",
      "1 package installed",
    ]);
    expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toMatchObject({
      version: "1.1.0",
    });
  });

  test("--latest works with packages from arguments", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: {
          "no-deps": "1.0.0",
        },
      }),
    );

    await runBunUpdate(env, packageDir, ["no-deps", "--latest"]);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    const files = await Promise.all([
      file(join(packageDir, "node_modules", "no-deps", "package.json")).json(),
      file(packageJson).json(),
    ]);

    expect(files).toMatchObject([{ version: "2.0.0" }, { dependencies: { "no-deps": "2.0.0" } }]);
  });
});

test.concurrent("packages dependening on each other with aliases does not infinitely loop", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  await write(
    packageJson,
    JSON.stringify({
      name: "foo",
      dependencies: {
        "alias-loop-1": "1.0.0",
        "alias-loop-2": "1.0.0",
      },
    }),
  );

  await runBunInstall(env, packageDir);
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

  const files = await Promise.all([
    file(join(packageDir, "node_modules", "alias-loop-1", "package.json")).json(),
    file(join(packageDir, "node_modules", "alias-loop-2", "package.json")).json(),
    file(join(packageDir, "node_modules", "alias1", "package.json")).json(),
    file(join(packageDir, "node_modules", "alias2", "package.json")).json(),
  ]);
  expect(files).toMatchObject([
    { name: "alias-loop-1", version: "1.0.0" },
    { name: "alias-loop-2", version: "1.0.0" },
    { name: "alias-loop-2", version: "1.0.0" },
    { name: "alias-loop-1", version: "1.0.0" },
  ]);
});

test.concurrent("it should re-populate .bin folder if package is reinstalled", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  await writeFile(
    packageJson,
    JSON.stringify({
      name: "foo",
      dependencies: {
        "what-bin": "1.5.0",
      },
    }),
  );

  var { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stderr: "pipe",
    stdout: "pipe",
    stdin: "pipe",
    env,
  });

  var err = await stderr.text();
  var out = await stdout.text();
  expect(err).toContain("Saved lockfile");
  expect(err).not.toContain("not found");
  expect(err).not.toContain("error:");
  expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    "+ what-bin@1.5.0",
    "",
    "1 package installed",
  ]);
  expect(await exited).toBe(0);
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

  const bin = process.platform === "win32" ? "what-bin.exe" : "what-bin";
  expect(Bun.which("what-bin", { PATH: join(packageDir, "node_modules", ".bin") })).toBe(
    join(packageDir, "node_modules", ".bin", bin),
  );
  if (process.platform === "win32") {
    expect(join(packageDir, "node_modules", ".bin", "what-bin")).toBeValidBin(join("..", "what-bin", "what-bin.js"));
  } else {
    expect(await file(join(packageDir, "node_modules", ".bin", bin)).text()).toContain("what-bin@1.5.0");
  }

  await rm(join(packageDir, "node_modules", ".bin"), { recursive: true, force: true });
  await rm(join(packageDir, "node_modules", "what-bin", "package.json"), { recursive: true, force: true });

  ({ stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stderr: "pipe",
    stdout: "pipe",
    stdin: "pipe",
    env,
  }));

  err = await stderr.text();
  out = await stdout.text();
  expect(err).not.toContain("Saved lockfile");
  expect(err).not.toContain("not found");
  expect(err).not.toContain("error:");
  expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    "+ what-bin@1.5.0",
    "",
    "1 package installed",
  ]);
  expect(await exited).toBe(0);
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

  expect(Bun.which("what-bin", { PATH: join(packageDir, "node_modules", ".bin") })).toBe(
    join(packageDir, "node_modules", ".bin", bin),
  );
  if (process.platform === "win32") {
    expect(join(packageDir, "node_modules", ".bin", "what-bin")).toBeValidBin(join("..", "what-bin", "what-bin.js"));
  } else {
    expect(await file(join(packageDir, "node_modules", ".bin", "what-bin")).text()).toContain("what-bin@1.5.0");
  }
});

test.concurrent("one version with binary map", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  await writeFile(
    packageJson,
    JSON.stringify({
      name: "foo",
      dependencies: {
        "map-bin": "1.0.2",
      },
    }),
  );

  const { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stderr: "pipe",
    stdout: "pipe",
    env,
  });

  const err = await stderr.text();
  const out = await stdout.text();
  expect(err).toContain("Saved lockfile");
  expect(err).not.toContain("not found");
  expect(err).not.toContain("error:");
  expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    "+ map-bin@1.0.2",
    "",
    "1 package installed",
  ]);
  expect(await exited).toBe(0);
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

  expect(await readdirSorted(join(packageDir, "node_modules", ".bin"))).toHaveBins(["map-bin", "map_bin"]);
  expect(join(packageDir, "node_modules", ".bin", "map-bin")).toBeValidBin(join("..", "map-bin", "bin", "map-bin"));
  expect(join(packageDir, "node_modules", ".bin", "map_bin")).toBeValidBin(join("..", "map-bin", "bin", "map-bin"));
});

test.concurrent("multiple versions with binary map", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  await writeFile(
    packageJson,
    JSON.stringify({
      name: "foo",
      version: "1.2.3",
      dependencies: {
        "map-bin-multiple": "1.0.2",
      },
    }),
  );

  const { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stderr: "pipe",
    stdout: "pipe",
    env,
  });

  const err = await stderr.text();
  const out = await stdout.text();
  expect(err).toContain("Saved lockfile");
  expect(err).not.toContain("not found");
  expect(err).not.toContain("error:");
  expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    "+ map-bin-multiple@1.0.2",
    "",
    "1 package installed",
  ]);
  expect(await exited).toBe(0);
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

  expect(await readdirSorted(join(packageDir, "node_modules", ".bin"))).toHaveBins(["map-bin", "map_bin"]);
  expect(join(packageDir, "node_modules", ".bin", "map-bin")).toBeValidBin(
    join("..", "map-bin-multiple", "bin", "map-bin"),
  );
  expect(join(packageDir, "node_modules", ".bin", "map_bin")).toBeValidBin(
    join("..", "map-bin-multiple", "bin", "map-bin"),
  );
});

test.serial("duplicate dependency in optionalDependencies maintains sort order", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  await write(
    packageJson,
    JSON.stringify({
      name: "foo",
      dependencies: {
        // `duplicate-optional` has `no-deps` as a normal dependency (1.0.0) and as an
        // optional dependency (1.0.1). The optional dependency version should be installed and
        // the sort order should remain the same (tested by `bun-debug bun.lockb`).
        "duplicate-optional": "1.0.1",
      },
    }),
  );

  await runBunInstall(env, packageDir);
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

  const lockfile = parseLockfile(packageDir);
  expect(lockfile).toMatchNodeModulesAt(packageDir);

  expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toMatchObject({
    version: "1.0.1",
  });

  const { stdout, exited } = spawn({
    cmd: [bunExe(), "bun.lockb"],
    cwd: packageDir,
    stderr: "inherit",
    stdout: "pipe",
    env,
  });

  const out = await stdout.text();
  expect(out.replaceAll(/localhost:\d+/g, "localhost:1234")).toMatchSnapshot();
  expect(await exited).toBe(0);
});

test.concurrent("missing package on reinstall, some with binaries", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  await writeFile(
    packageJson,
    JSON.stringify({
      name: "fooooo",
      dependencies: {
        "what-bin": "1.0.0",
        "uses-what-bin": "1.5.0",
        "optional-native": "1.0.0",
        "peer-deps-too": "1.0.0",
        "two-range-deps": "1.0.0",
        "one-fixed-dep": "2.0.0",
        "no-deps-bins": "2.0.0",
        "left-pad": "1.0.0",
        "native": "1.0.0",
        "dep-loop-entry": "1.0.0",
        "dep-with-tags": "3.0.0",
        "dev-deps": "1.0.0",
      },
    }),
  );

  var { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stderr: "pipe",
    stdout: "pipe",
    stdin: "pipe",
    env,
  });

  var err = await stderr.text();
  var out = await stdout.text();
  expect(err).toContain("Saved lockfile");
  expect(err).not.toContain("not found");
  expect(err).not.toContain("error:");
  expect(out.replace(/\s*\[[0-9\.]+m?s\]$/m, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    "+ dep-loop-entry@1.0.0",
    expect.stringContaining("+ dep-with-tags@3.0.0"),
    "+ dev-deps@1.0.0",
    "+ left-pad@1.0.0",
    "+ native@1.0.0",
    "+ no-deps-bins@2.0.0",
    "+ one-fixed-dep@2.0.0",
    "+ optional-native@1.0.0",
    "+ peer-deps-too@1.0.0",
    "+ two-range-deps@1.0.0",
    expect.stringContaining("+ uses-what-bin@1.5.0"),
    expect.stringContaining("+ what-bin@1.0.0"),
    "",
    installedCountWithOptionalNative,
    "",
    "Blocked 1 postinstall. Run `bun pm untrusted` for details.",
    "",
  ]);
  expect(await exited).toBe(0);
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

  await rm(join(packageDir, "node_modules", "native"), { recursive: true, force: true });
  await rm(join(packageDir, "node_modules", "left-pad"), { recursive: true, force: true });
  await rm(join(packageDir, "node_modules", "dep-loop-entry"), { recursive: true, force: true });
  await rm(join(packageDir, "node_modules", "one-fixed-dep"), { recursive: true, force: true });
  await rm(join(packageDir, "node_modules", "peer-deps-too"), { recursive: true, force: true });
  await rm(join(packageDir, "node_modules", "two-range-deps", "node_modules", "no-deps"), {
    recursive: true,
    force: true,
  });
  await rm(join(packageDir, "node_modules", "one-fixed-dep"), { recursive: true, force: true });
  await rm(join(packageDir, "node_modules", "uses-what-bin", "node_modules", ".bin"), { recursive: true, force: true });
  await rm(join(packageDir, "node_modules", "uses-what-bin", "node_modules", "what-bin"), {
    recursive: true,
    force: true,
  });

  ({ stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stderr: "pipe",
    stdout: "pipe",
    stdin: "pipe",
    env,
  }));

  err = await stderr.text();
  out = await stdout.text();
  expect(err).not.toContain("Saved lockfile");
  expect(err).not.toContain("not found");
  expect(err).not.toContain("error:");
  expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    "+ dep-loop-entry@1.0.0",
    "+ left-pad@1.0.0",
    "+ native@1.0.0",
    "+ one-fixed-dep@2.0.0",
    "+ peer-deps-too@1.0.0",
    "",
    "7 packages installed",
  ]);
  expect(await exited).toBe(0);
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

  expect(await exists(join(packageDir, "node_modules", "native", "package.json"))).toBe(true);
  expect(await exists(join(packageDir, "node_modules", "left-pad", "package.json"))).toBe(true);
  expect(await exists(join(packageDir, "node_modules", "dep-loop-entry", "package.json"))).toBe(true);
  expect(await exists(join(packageDir, "node_modules", "one-fixed-dep", "package.json"))).toBe(true);
  expect(await exists(join(packageDir, "node_modules", "peer-deps-too", "package.json"))).toBe(true);
  expect(await exists(join(packageDir, "node_modules", "two-range-deps", "node_modules", "no-deps"))).toBe(true);
  expect(await exists(join(packageDir, "node_modules", "one-fixed-dep", "package.json"))).toBe(true);
  expect(await exists(join(packageDir, "node_modules", "uses-what-bin", "node_modules", ".bin"))).toBe(true);
  expect(await exists(join(packageDir, "node_modules", "uses-what-bin", "node_modules", "what-bin"))).toBe(true);
  const bin = process.platform === "win32" ? "what-bin.exe" : "what-bin";
  expect(Bun.which("what-bin", { PATH: join(packageDir, "node_modules", ".bin") })).toBe(
    join(packageDir, "node_modules", ".bin", bin),
  );
  expect(
    Bun.which("what-bin", { PATH: join(packageDir, "node_modules", "uses-what-bin", "node_modules", ".bin") }),
  ).toBe(join(packageDir, "node_modules", "uses-what-bin", "node_modules", ".bin", bin));
});

describe.concurrent("pm trust", async () => {
  test("--default", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
      }),
    );

    let { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "pm", "default-trusted"],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env,
    });

    let err = await stderr.text();
    expect(err).not.toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    expect(err).not.toContain("warn:");
    let out = await stdout.text();
    expect(out).toContain("Default trusted dependencies");
    expect(await exited).toBe(0);
  });

  describe("--all", async () => {
    test("no dependencies", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
        }),
      );

      let { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "pm", "trust", "--all"],
        cwd: packageDir,
        stdout: "pipe",
        stderr: "pipe",
        env,
      });

      let err = await stderr.text();
      expect(err).toContain("error: missing lockfile, nothing to trust\nnote: run 'bun install' first\n");
      let out = await stdout.text();
      expect(out).toBeEmpty();
      expect(await exited).toBe(1);
    });

    test("some dependencies, non with scripts", async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          dependencies: {
            "uses-what-bin": "1.0.0",
          },
        }),
      );

      let { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "i"],
        cwd: packageDir,
        stdout: "pipe",
        stderr: "pipe",
        env,
      });

      let err = await stderr.text();
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(err).not.toContain("warn:");
      let out = await stdout.text();
      expect(out.replace(/\s*\[[0-9\.]+m?s\]$/m, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        expect.stringContaining("+ uses-what-bin@1.0.0"),
        "",
        "2 packages installed",
        "",
        "Blocked 1 postinstall. Run `bun pm untrusted` for details.",
        "",
      ]);
      expect(await exited).toBe(0);

      expect(await exists(join(packageDir, "node_modules", "uses-what-bin", "what-bin.txt"))).toBeFalse();

      ({ stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "pm", "trust", "uses-what-bin"],
        cwd: packageDir,
        stdout: "pipe",
        stderr: "pipe",
        env,
      }));

      err = await stderr.text();
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(err).not.toContain("warn:");

      out = await stdout.text();
      expect(out).toContain("1 script ran across 1 package");
      expect(await exited).toBe(0);

      expect(await exists(join(packageDir, "node_modules", "uses-what-bin", "what-bin.txt"))).toBeTrue();
    });
  });
});

test.concurrent(
  "it should be able to find binary in node_modules/.bin from parent directory of root package",
  async () => {
    const { packageDir, env } = await setupTest();
    await mkdir(join(packageDir, "node_modules", ".bin"), { recursive: true });
    await mkdir(join(packageDir, "morePackageDir"));
    await writeFile(
      join(packageDir, "morePackageDir", "package.json"),
      JSON.stringify({
        name: "foo",
        version: "1.0.0",
        scripts: {
          install: "missing-bin",
        },
        dependencies: {
          "what-bin": "1.0.0",
        },
      }),
    );

    await cp(join(packageDir, "bunfig.toml"), join(packageDir, "morePackageDir", "bunfig.toml"));

    await writeShebangScript(
      join(packageDir, "node_modules", ".bin", "missing-bin"),
      "node",
      `require("fs").writeFileSync("missing-bin.txt", "missing-bin@WHAT");`,
    );

    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: join(packageDir, "morePackageDir"),
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    const err = await stderr.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    const out = await stdout.text();
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      expect.stringContaining("+ what-bin@1.0.0"),
      "",
      "1 package installed",
    ]);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(await file(join(packageDir, "morePackageDir", "missing-bin.txt")).text()).toBe("missing-bin@WHAT");
  },
);

describe.concurrent("semver", () => {
  const taggedVersionTests = [
    {
      title: "tagged version last in range",
      depVersion: "1 || 2 || pre-3",
      expected: "2.0.1",
    },
    {
      title: "tagged version in middle of range",
      depVersion: "1 || pre-3 || 2",
      expected: "2.0.1",
    },
    {
      title: "tagged version first in range",
      depVersion: "pre-3 || 2 || 1",
      expected: "2.0.1",
    },
    {
      title: "multiple tagged versions in range",
      depVersion: "pre-3 || 2 || pre-1 || 1 || 3 || pre-3",
      expected: "3.0.0",
    },
    {
      title: "start with ||",
      depVersion: "|| 1",
      expected: "1.0.1",
    },
    {
      title: "start with || no space",
      depVersion: "||2",
      expected: "2.0.1",
    },
    {
      title: "|| with no space on both sides",
      depVersion: "1||2",
      expected: "2.0.1",
    },
    {
      title: "no version is latest",
      depVersion: "",
      expected: "3.0.0",
    },
    {
      title: "tagged version works",
      depVersion: "pre-2",
      expected: "2.0.1",
    },
    {
      // https://github.com/oven-sh/bun/issues/19065
      // npm-package-arg: `2x` is a dist-tag, not `2.x`.
      title: "digit-prefixed dist-tag '2x'",
      depVersion: "2x",
      expected: "1.0.1",
    },
    {
      title: "digit-prefixed dist-tag '1x'",
      depVersion: "1x",
      expected: "3.0.1",
    },
    {
      title: "digit-prefixed dist-tag '1beta'",
      depVersion: "1beta",
      expected: "2.0.1",
    },
    {
      title: "digit-prefixed dist-tag '1.2x'",
      depVersion: "1.2x",
      expected: "2.0.0",
    },
    {
      title: "'1.x' is still a range",
      depVersion: "1.x",
      expected: "1.0.1",
    },
    {
      // a `||` union is always range syntax, never a dist-tag
      title: "'2x || 1' is still a range",
      depVersion: "2x || 1",
      expected: "2.0.1",
    },
    {
      title: "tagged above latest",
      depVersion: "pre-3",
      expected: "3.0.1",
    },
    {
      title: "'||'",
      depVersion: "||",
      expected: "3.0.0",
    },
    {
      title: "'|'",
      depVersion: "|",
      expected: "3.0.0",
    },
    {
      title: "'|||'",
      depVersion: "|||",
      expected: "3.0.0",
    },
    {
      title: "'|| ||'",
      depVersion: "|| ||",
      expected: "3.0.0",
    },
    {
      title: "'|| 1 ||'",
      depVersion: "|| 1 ||",
      expected: "1.0.1",
    },
    {
      title: "'| | |'",
      depVersion: "| | |",
      expected: "3.0.0",
    },
    {
      title: "'|||||||||||||||||||||||||'",
      depVersion: "|||||||||||||||||||||||||",
      expected: "3.0.0",
    },
    {
      title: "'2 ||| 1'",
      depVersion: "2 ||| 1",
      expected: "2.0.1",
    },
    {
      title: "'2 |||| 1'",
      depVersion: "2 |||| 1",
      expected: "2.0.1",
    },
  ];

  for (const { title, depVersion, expected } of taggedVersionTests) {
    test(title, async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "dep-with-tags": depVersion,
          },
        }),
      );

      var { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "pipe",
        stderr: "pipe",
        env,
      });

      var err = await stderr.text();
      var out = await stdout.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        expect.stringContaining(`+ dep-with-tags@${expected}`),
        "",
        "1 package installed",
      ]);
      expect(await file(join(packageDir, "node_modules", "dep-with-tags", "package.json")).json()).toEqual({
        name: "dep-with-tags",
        version: expected,
        dependencies: {},
      });
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
    });
  }

  test.todo("only tagged versions in range errors", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        version: "1.0.0",
        dependencies: {
          "dep-with-tags": "pre-1 || pre-2",
        },
      }),
    );

    var { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    var err = await stderr.text();
    var out = await stdout.text();
    expect(err).toContain('InvalidDependencyVersion parsing version "pre-1 || pre-2"');
    expect(await exited).toBe(1);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    expect(out).toEqual(expect.stringContaining("bun install v1."));
  });
});

test.concurrent("doesn't error when the migration is out of sync", async () => {
  const { env } = await setupTest();
  await using cwd = tempDir("out-of-sync-1", {
    "package.json": JSON.stringify({
      "devDependencies": {
        "no-deps": "1.0.0",
      },
    }),
    "package-lock.json": JSON.stringify({
      "name": "reproo",
      "lockfileVersion": 3,
      "configVersion": 1,
      "requires": true,
      "packages": {
        "": {
          "name": "reproo",
          "dependencies": {
            "no-deps": "2.0.0",
          },
          "devDependencies": {
            "no-deps": "1.0.0",
          },
        },
        "node_modules/no-deps": {
          "version": "1.0.0",
          "resolved": `http://localhost:${port}/no-deps/-/no-deps-1.0.0.tgz`,
          "integrity":
            "sha512-v4w12JRjUGvfHDUP8vFDwu0gUWu04j0cv9hLb1Abf9VdaXu4XcrddYFTMVBVvmldKViGWH7jrb6xPJRF0wq6gw==",
          "dev": true,
        },
      },
    }),
  });

  const subprocess = Bun.spawn([bunExe(), "install"], {
    env,
    cwd,
    stdio: ["ignore", "ignore", "inherit"],
  });

  await subprocess.exited;

  expect(subprocess.exitCode).toBe(0);

  let { stdout, exitCode } = Bun.spawnSync({
    cmd: [bunExe(), "pm", "ls"],
    env,
    cwd,
    stdio: ["ignore", "pipe", "inherit"],
  });
  let out = stdout.toString().trim();
  expect(out).toContain("no-deps@1.0.0");
  // only one no-deps is installed
  expect(out.lastIndexOf("no-deps")).toEqual(out.indexOf("no-deps"));
  expect(exitCode).toBe(0);

  expect(await file(join(cwd, "node_modules/no-deps/package.json")).json()).toMatchObject({
    version: "1.0.0",
    name: "no-deps",
  });
});

const prereleaseTests = [
  [
    { title: "specific", depVersion: "1.0.0-future.1", expected: "1.0.0-future.1" },
    { title: "latest", depVersion: "latest", expected: "1.0.0-future.4" },
    { title: "range starting with latest", depVersion: "^1.0.0-future.4", expected: "1.0.0-future.4" },
    { title: "range above latest", depVersion: "^1.0.0-future.5", expected: "1.0.0-future.7" },
  ],
  [
    { title: "#6683", depVersion: "^1.0.0-next.23", expected: "1.0.0-next.23" },
    {
      title: "greater than or equal to",
      depVersion: ">=1.0.0-next.23",
      expected: "1.0.0-next.23",
    },
    { title: "latest", depVersion: "latest", expected: "0.5.0" },
    { title: "greater than or equal to latest", depVersion: ">=0.5.0", expected: "0.5.0" },
  ],

  // package "prereleases-3" has four versions, all with prerelease tags:
  // - 5.0.0-alpha.150
  // - 5.0.0-alpha.151
  // - 5.0.0-alpha.152
  // - 5.0.0-alpha.153
  [
    { title: "#6956", depVersion: "^5.0.0-alpha.153", expected: "5.0.0-alpha.153" },
    { title: "range matches highest possible", depVersion: "^5.0.0-alpha.152", expected: "5.0.0-alpha.153" },
    { title: "exact", depVersion: "5.0.0-alpha.152", expected: "5.0.0-alpha.152" },
    { title: "exact latest", depVersion: "5.0.0-alpha.153", expected: "5.0.0-alpha.153" },
    { title: "latest", depVersion: "latest", expected: "5.0.0-alpha.153" },
    { title: "~ lower than latest", depVersion: "~5.0.0-alpha.151", expected: "5.0.0-alpha.153" },
    {
      title: "~ equal semver and lower non-existant prerelease",
      depVersion: "~5.0.0-alpha.100",
      expected: "5.0.0-alpha.153",
    },
    {
      title: "^ equal semver and lower non-existant prerelease",
      depVersion: "^5.0.0-alpha.100",
      expected: "5.0.0-alpha.153",
    },
    {
      title: "~ and ^ latest prerelease",
      depVersion: "~5.0.0-alpha.153 || ^5.0.0-alpha.153",
      expected: "5.0.0-alpha.153",
    },
    {
      title: "< latest prerelease",
      depVersion: "<5.0.0-alpha.153",
      expected: "5.0.0-alpha.152",
    },
    {
      title: "< lower than latest prerelease",
      depVersion: "<5.0.0-alpha.152",
      expected: "5.0.0-alpha.151",
    },
    {
      title: "< higher than latest prerelease",
      depVersion: "<5.0.0-alpha.22343423",
      expected: "5.0.0-alpha.153",
    },
    {
      title: "< at lowest possible version",
      depVersion: "<5.0.0-alpha.151",
      expected: "5.0.0-alpha.150",
    },
    {
      title: "<= latest prerelease",
      depVersion: "<=5.0.0-alpha.153",
      expected: "5.0.0-alpha.153",
    },
    {
      title: "<= lower than latest prerelease",
      depVersion: "<=5.0.0-alpha.152",
      expected: "5.0.0-alpha.152",
    },
    {
      title: "<= lowest possible version",
      depVersion: "<=5.0.0-alpha.150",
      expected: "5.0.0-alpha.150",
    },
    {
      title: "<= higher than latest prerelease",
      depVersion: "<=5.0.0-alpha.153261345",
      expected: "5.0.0-alpha.153",
    },
    {
      title: "> latest prerelease",
      depVersion: ">=5.0.0-alpha.153",
      expected: "5.0.0-alpha.153",
    },
  ],
];
for (let i = 0; i < prereleaseTests.length; i++) {
  const tests = prereleaseTests[i];
  const depName = `prereleases-${i + 1}`;
  describe.concurrent(`${depName} should pass`, () => {
    for (const { title, depVersion, expected } of tests) {
      test(title, async () => {
        const { packageDir, packageJson, env } = await setupTest();
        await writeFile(
          packageJson,
          JSON.stringify({
            name: "foo",
            version: "1.0.0",
            dependencies: {
              [`${depName}`]: depVersion,
            },
          }),
        );

        const { stdout, stderr, exited } = spawn({
          cmd: [bunExe(), "install"],
          cwd: packageDir,
          stdout: "pipe",
          stdin: "pipe",
          stderr: "pipe",
          env,
        });

        const err = await stderr.text();
        const out = await stdout.text();
        expect(err).toContain("Saved lockfile");
        expect(err).not.toContain("not found");
        expect(err).not.toContain("error:");
        expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
          expect.stringContaining("bun install v1."),
          "",
          `+ ${depName}@${expected}`,
          "",
          "1 package installed",
        ]);
        expect(await file(join(packageDir, "node_modules", depName, "package.json")).json()).toEqual({
          name: depName,
          version: expected,
        } as any);
        expect(await exited).toBe(0);
        assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
      });
    }
  });
}
const prereleaseFailTests = [
  [
    // { title: "specific", depVersion: "1.0.0-future.1", expected: "1.0.0-future.1" },
    // { title: "latest", depVersion: "latest", expected: "1.0.0-future.4" },
    // { title: "range starting with latest", depVersion: "^1.0.0-future.4", expected: "1.0.0-future.4" },
    // { title: "range above latest", depVersion: "^1.0.0-future.5", expected: "1.0.0-future.7" },
  ],
  [
    // { title: "#6683", depVersion: "^1.0.0-next.23", expected: "1.0.0-next.23" },
    // {
    //   title: "greater than or equal to",
    //   depVersion: ">=1.0.0-next.23",
    //   expected: "1.0.0-next.23",
    // },
    // { title: "latest", depVersion: "latest", expected: "0.5.0" },
    // { title: "greater than or equal to latest", depVersion: ">=0.5.0", expected: "0.5.0" },
  ],

  // package "prereleases-3" has four versions, all with prerelease tags:
  // - 5.0.0-alpha.150
  // - 5.0.0-alpha.151
  // - 5.0.0-alpha.152
  // - 5.0.0-alpha.153
  [
    {
      title: "^ with higher non-existant prerelease",
      depVersion: "^5.0.0-alpha.1000",
    },
    {
      title: "~ with higher non-existant prerelease",
      depVersion: "~5.0.0-alpha.1000",
    },
    {
      title: "> with higher non-existant prerelease",
      depVersion: ">5.0.0-alpha.1000",
    },
    {
      title: ">= with higher non-existant prerelease",
      depVersion: ">=5.0.0-alpha.1000",
    },
    {
      title: "^4.3.0",
      depVersion: "^4.3.0",
    },
    {
      title: "~4.3.0",
      depVersion: "~4.3.0",
    },
    {
      title: ">4.3.0",
      depVersion: ">4.3.0",
    },
    {
      title: ">=4.3.0",
      depVersion: ">=4.3.0",
    },
    {
      title: "<5.0.0-alpha.150",
      depVersion: "<5.0.0-alpha.150",
    },
    {
      title: "<=5.0.0-alpha.149",
      depVersion: "<=5.0.0-alpha.149",
    },
    {
      title: "greater than highest prerelease",
      depVersion: ">5.0.0-alpha.153",
    },
    {
      title: "greater than or equal to highest prerelease + 1",
      depVersion: ">=5.0.0-alpha.154",
    },
    {
      title: "`.` instead of `-` should fail",
      depVersion: "5.0.0.alpha.150",
    },
  ],
  // prereleases-4 has one version
  // - 2.0.0-pre.0
  [
    {
      title: "wildcard should not match prerelease",
      depVersion: "x",
    },
    {
      title: "major wildcard should not match prerelease",
      depVersion: "x.0.0",
    },
    {
      title: "minor wildcard should not match prerelease",
      depVersion: "2.x",
    },
    {
      title: "patch wildcard should not match prerelease",
      depVersion: "2.0.x",
    },
  ],
];
for (let i = 0; i < prereleaseFailTests.length; i++) {
  const tests = prereleaseFailTests[i];
  const depName = `prereleases-${i + 1}`;
  describe.concurrent(`${depName} should fail`, () => {
    for (const { title, depVersion } of tests) {
      test(title, async () => {
        const { packageDir, packageJson, env } = await setupTest();
        await writeFile(
          packageJson,
          JSON.stringify({
            name: "foo",
            version: "1.0.0",
            dependencies: {
              [`${depName}`]: depVersion,
            },
          }),
        );

        const { stdout, stderr, exited } = spawn({
          cmd: [bunExe(), "install"],
          cwd: packageDir,
          stdout: "pipe",
          stdin: "pipe",
          stderr: "pipe",
          env,
        });

        const err = await stderr.text();
        const out = await stdout.text();
        expect(out).toEqual(expect.stringContaining("bun install v1."));
        expect(err).toContain(`No version matching "${depVersion}" found for specifier "${depName}"`);
        expect(await exited).toBe(1);
        assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
      });
    }
  });
}

describe.concurrent("yarn tests", () => {
  test("dragon test 1", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "dragon-test-1",
        version: "1.0.0",
        dependencies: {
          "dragon-test-1-d": "1.0.0",
          "dragon-test-1-e": "1.0.0",
        },
      }),
    );

    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    const err = await stderr.text();
    const out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "+ dragon-test-1-d@1.0.0",
      "+ dragon-test-1-e@1.0.0",
      "",
      "6 packages installed",
    ]);
    expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual([
      "dragon-test-1-a",
      "dragon-test-1-b",
      "dragon-test-1-c",
      "dragon-test-1-d",
      "dragon-test-1-e",
    ]);
    expect(await file(join(packageDir, "node_modules", "dragon-test-1-b", "package.json")).json()).toEqual({
      name: "dragon-test-1-b",
      version: "2.0.0",
    } as any);
    expect(await readdirSorted(join(packageDir, "node_modules", "dragon-test-1-c", "node_modules"))).toEqual([
      "dragon-test-1-b",
    ]);
    expect(
      await file(
        join(packageDir, "node_modules", "dragon-test-1-c", "node_modules", "dragon-test-1-b", "package.json"),
      ).json(),
    ).toEqual({
      name: "dragon-test-1-b",
      version: "1.0.0",
      dependencies: {
        "dragon-test-1-a": "1.0.0",
      },
    } as any);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
  });

  test("dragon test 2", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "dragon-test-2",
        version: "1.0.0",
        workspaces: ["dragon-test-2-a", "dragon-test-2-b"],
        dependencies: {
          "dragon-test-2-a": "1.0.0",
        },
      }),
    );

    await mkdir(join(packageDir, "dragon-test-2-a"));
    await mkdir(join(packageDir, "dragon-test-2-b"));

    await writeFile(
      join(packageDir, "dragon-test-2-a", "package.json"),
      JSON.stringify({
        name: "dragon-test-2-a",
        version: "1.0.0",
        dependencies: {
          "dragon-test-2-b": "1.0.0",
          "no-deps": "1.0.0",
        },
      }),
    );

    await writeFile(
      join(packageDir, "dragon-test-2-b", "package.json"),
      JSON.stringify({
        name: "dragon-test-2-b",
        version: "1.0.0",
        dependencies: {
          "no-deps": "*",
        },
      }),
    );

    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    const err = await stderr.text();
    const out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "+ dragon-test-2-a@workspace:dragon-test-2-a",
      "",
      "3 packages installed",
    ]);
    expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual([
      "dragon-test-2-a",
      "dragon-test-2-b",
      "no-deps",
    ]);
    expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toEqual({
      name: "no-deps",
      version: "1.0.0",
    });
    expect(await exists(join(packageDir, "dragon-test-2-a", "node_modules"))).toBeFalse();
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
  });

  test("dragon test 3", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "dragon-test-3",
        version: "1.0.0",
        dependencies: {
          "dragon-test-3-a": "1.0.0",
        },
      }),
    );

    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    const err = await stderr.text();
    const out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "+ dragon-test-3-a@1.0.0",
      "",
      "3 packages installed",
    ]);
    expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual([
      "dragon-test-3-a",
      "dragon-test-3-b",
      "no-deps",
    ]);
    expect(await file(join(packageDir, "node_modules", "dragon-test-3-a", "package.json")).json()).toEqual({
      name: "dragon-test-3-a",
      version: "1.0.0",
      dependencies: {
        "dragon-test-3-b": "1.0.0",
      },
      peerDependencies: {
        "no-deps": "*",
      },
    } as any);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
  });

  test("dragon test 4", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        "name": "dragon-test-4",
        "version": "1.0.0",
        "workspaces": ["my-workspace"],
      }),
    );

    await mkdir(join(packageDir, "my-workspace"));
    await writeFile(
      join(packageDir, "my-workspace", "package.json"),
      JSON.stringify({
        "name": "my-workspace",
        "version": "1.0.0",
        "peerDependencies": {
          "no-deps": "*",
          "peer-deps": "*",
        },
        "devDependencies": {
          "no-deps": "1.0.0",
          "peer-deps": "1.0.0",
        },
      }),
    );

    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    const err = await stderr.text();
    const out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "3 packages installed",
    ]);
    expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual(["my-workspace", "no-deps", "peer-deps"]);
    expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toEqual({
      name: "no-deps",
      version: "1.0.0",
    } as any);
    expect(await file(join(packageDir, "node_modules", "peer-deps", "package.json")).json()).toEqual({
      name: "peer-deps",
      version: "1.0.0",
      peerDependencies: {
        "no-deps": "*",
      },
    } as any);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
  });

  test("dragon test 5", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        "name": "dragon-test-5",
        "version": "1.0.0",
        "workspaces": ["packages/*"],
      }),
    );

    await mkdir(join(packageDir, "packages", "a"), { recursive: true });
    await mkdir(join(packageDir, "packages", "b"), { recursive: true });

    await writeFile(
      join(packageDir, "packages", "a", "package.json"),
      JSON.stringify({
        "name": "a",
        "peerDependencies": {
          "various-requires": "*",
        },
        "devDependencies": {
          "no-deps": "1.0.0",
          "peer-deps": "1.0.0",
        },
      }),
    );

    await writeFile(
      join(packageDir, "packages", "b", "package.json"),
      JSON.stringify({
        "name": "b",
        "devDependencies": {
          "a": "workspace:*",
          "various-requires": "1.0.0",
        },
      }),
    );

    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    const err = await stderr.text();
    const out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "5 packages installed",
    ]);
    expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual([
      "a",
      "b",
      "no-deps",
      "peer-deps",
      "various-requires",
    ]);
    expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toEqual({
      name: "no-deps",
      version: "1.0.0",
    } as any);
    expect(await file(join(packageDir, "node_modules", "peer-deps", "package.json")).json()).toEqual({
      name: "peer-deps",
      version: "1.0.0",
      peerDependencies: {
        "no-deps": "*",
      },
    } as any);
    expect(await file(join(packageDir, "node_modules", "various-requires", "package.json")).json()).toEqual({
      name: "various-requires",
      version: "1.0.0",
    } as any);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
  });

  test.todo("dragon test 6", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        "name": "dragon-test-6",
        "version": "1.0.0",
        "workspaces": ["packages/*"],
      }),
    );

    await mkdir(join(packageDir, "packages", "a"), { recursive: true });
    await mkdir(join(packageDir, "packages", "b"), { recursive: true });
    await mkdir(join(packageDir, "packages", "c"), { recursive: true });
    await mkdir(join(packageDir, "packages", "u"), { recursive: true });
    await mkdir(join(packageDir, "packages", "v"), { recursive: true });
    await mkdir(join(packageDir, "packages", "y"), { recursive: true });
    await mkdir(join(packageDir, "packages", "z"), { recursive: true });

    await writeFile(
      join(packageDir, "packages", "a", "package.json"),
      JSON.stringify({
        name: `a`,
        dependencies: {
          [`z`]: `workspace:*`,
        },
      }),
    );
    await writeFile(
      join(packageDir, "packages", "b", "package.json"),
      JSON.stringify({
        name: `b`,
        dependencies: {
          [`u`]: `workspace:*`,
          [`v`]: `workspace:*`,
        },
      }),
    );
    await writeFile(
      join(packageDir, "packages", "c", "package.json"),
      JSON.stringify({
        name: `c`,
        dependencies: {
          [`u`]: `workspace:*`,
          [`v`]: `workspace:*`,
          [`y`]: `workspace:*`,
          [`z`]: `workspace:*`,
        },
      }),
    );
    await writeFile(
      join(packageDir, "packages", "u", "package.json"),
      JSON.stringify({
        name: `u`,
      }),
    );
    await writeFile(
      join(packageDir, "packages", "v", "package.json"),
      JSON.stringify({
        name: `v`,
        peerDependencies: {
          [`u`]: `*`,
        },
      }),
    );
    await writeFile(
      join(packageDir, "packages", "y", "package.json"),
      JSON.stringify({
        name: `y`,
        peerDependencies: {
          [`v`]: `*`,
        },
      }),
    );
    await writeFile(
      join(packageDir, "packages", "z", "package.json"),
      JSON.stringify({
        name: `z`,
        dependencies: {
          [`y`]: `workspace:*`,
        },
        peerDependencies: {
          [`v`]: `*`,
        },
      }),
    );

    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    const err = await stderr.text();
    const out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "+ a@workspace:packages/a",
      "+ b@workspace:packages/b",
      "+ c@workspace:packages/c",
      "+ u@workspace:packages/u",
      "+ v@workspace:packages/v",
      "+ y@workspace:packages/y",
      "+ z@workspace:packages/z",
      "",
      "7 packages installed",
    ]);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
  });

  test.todo("dragon test 7", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        "name": "dragon-test-7",
        "version": "1.0.0",
        "dependencies": {
          "dragon-test-7-a": "1.0.0",
          "dragon-test-7-d": "1.0.0",
          "dragon-test-7-b": "2.0.0",
          "dragon-test-7-c": "3.0.0",
        },
      }),
    );

    var { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    var err = await stderr.text();
    var out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "+ dragon-test-7-a@1.0.0",
      "+ dragon-test-7-b@2.0.0",
      "+ dragon-test-7-c@3.0.0",
      "+ dragon-test-7-d@1.0.0",
      "",
      "7 packages installed",
    ]);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    await writeFile(
      join(packageDir, "test.js"),
      `console.log(require("dragon-test-7-a"), require("dragon-test-7-d"));`,
    );

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "test.js"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    }));

    err = await stderr.text();
    out = await stdout.text();
    expect(err).toBeEmpty();
    expect(out).toBe("1.0.0 1.0.0\n");

    expect(
      await exists(
        join(
          packageDir,
          "node_modules",
          "dragon-test-7-a",
          "node_modules",
          "dragon-test-7-b",
          "node_modules",
          "dragon-test-7-c",
        ),
      ),
    ).toBeTrue();
    expect(
      await exists(
        join(packageDir, "node_modules", "dragon-test-7-d", "node_modules", "dragon-test-7-b", "node_modules"),
      ),
    ).toBeFalse();
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
  });

  test("dragon test 8", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        "name": "dragon-test-8",
        version: "1.0.0",
        dependencies: {
          "dragon-test-8-a": "1.0.0",
          "dragon-test-8-b": "1.0.0",
          "dragon-test-8-c": "1.0.0",
          "dragon-test-8-d": "1.0.0",
        },
      }),
    );

    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    const err = await stderr.text();
    const out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "+ dragon-test-8-a@1.0.0",
      "+ dragon-test-8-b@1.0.0",
      "+ dragon-test-8-c@1.0.0",
      "+ dragon-test-8-d@1.0.0",
      "",
      "4 packages installed",
    ]);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
  });

  test("dragon test 9", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "dragon-test-9",
        version: "1.0.0",
        dependencies: {
          [`first`]: `npm:peer-deps@1.0.0`,
          [`second`]: `npm:peer-deps@1.0.0`,
          [`no-deps`]: `1.0.0`,
        },
      }),
    );
    var { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    var err = await stderr.text();
    var out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("error:");
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "+ first@1.0.0",
      expect.stringContaining("+ no-deps@1.0.0"),
      "+ second@1.0.0",
      "",
      "2 packages installed",
    ]);
    expect(await file(join(packageDir, "node_modules", "first", "package.json")).json()).toEqual(
      await file(join(packageDir, "node_modules", "second", "package.json")).json(),
    );
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
  });

  test.todo("dragon test 10", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "dragon-test-10",
        version: "1.0.0",
        workspaces: ["packages/*"],
      }),
    );

    await mkdir(join(packageDir, "packages", "a"), { recursive: true });
    await mkdir(join(packageDir, "packages", "b"), { recursive: true });
    await mkdir(join(packageDir, "packages", "c"), { recursive: true });

    await writeFile(
      join(packageDir, "packages", "a", "package.json"),
      JSON.stringify({
        name: "a",
        devDependencies: {
          b: "workspace:*",
        },
      }),
    );
    await writeFile(
      join(packageDir, "packages", "b", "package.json"),
      JSON.stringify({
        name: "b",
        peerDependencies: {
          c: "*",
        },
        devDependencies: {
          c: "workspace:*",
        },
      }),
    );
    await writeFile(
      join(packageDir, "packages", "c", "package.json"),
      JSON.stringify({
        name: "c",
        peerDependencies: {
          "no-deps": "*",
        },
        depedencies: {
          b: "workspace:*",
        },
      }),
    );

    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install", "--dev"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    const out = await stdout.text();
    const err = await stderr.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("error:");
    expect(err).not.toContain("not found");
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "+ a@workspace:packages/a",
      "+ b@workspace:packages/b",
      "+ c@workspace:packages/c",
      "",
      "  packages installed",
    ]);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
  });

  test("dragon test 12", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "dragon-test-12",
        version: "1.0.0",
        workspaces: ["pkg-a", "pkg-b"],
      }),
    );

    await mkdir(join(packageDir, "pkg-a"), { recursive: true });
    await mkdir(join(packageDir, "pkg-b"), { recursive: true });

    await writeFile(
      join(packageDir, "pkg-a", "package.json"),
      JSON.stringify({
        name: "pkg-a",
        dependencies: {
          "pkg-b": "workspace:*",
        },
      }),
    );
    await writeFile(
      join(packageDir, "pkg-b", "package.json"),
      JSON.stringify({
        name: "pkg-b",
        dependencies: {
          "peer-deps": "1.0.0",
          "fake-peer-deps": "npm:peer-deps@1.0.0",
        },
        peerDependencies: {
          "no-deps": "1.0.0",
        },
      }),
    );

    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    const out = await stdout.text();
    const err = await stderr.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("error:");
    expect(err).not.toContain("not found");
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "4 packages installed",
    ]);
    expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual([
      "fake-peer-deps",
      "no-deps",
      "peer-deps",
      "pkg-a",
      "pkg-b",
    ]);
    expect(await file(join(packageDir, "node_modules", "fake-peer-deps", "package.json")).json()).toEqual({
      name: "peer-deps",
      version: "1.0.0",
      peerDependencies: {
        "no-deps": "*",
      },
    } as any);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
  });

  test("it should not warn when the peer dependency resolution is compatible", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "compatible-peer-deps",
        version: "1.0.0",
        dependencies: {
          "peer-deps-fixed": "1.0.0",
          "no-deps": "1.0.0",
        },
      }),
    );

    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install", "--dev", "--verbose"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    const out = await stdout.text();
    const err = await stderr.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("error:");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("incorrect peer dependency");
    expect(
      out
        .replace(/\s*\[[0-9\.]+m?s\]\s*$/, "")
        .split(/\r?\n/)
        .slice(-4),
    ).toEqual([expect.stringContaining("+ no-deps@1.0.0"), "+ peer-deps-fixed@1.0.0", "", "2 packages installed"]);
    expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual(["no-deps", "peer-deps-fixed"]);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
  });

  test("it should warn when the peer dependency resolution is incompatible", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "incompatible-peer-deps",
        version: "1.0.0",
        dependencies: {
          "peer-deps-fixed": "1.0.0",
          "no-deps": "2.0.0",
        },
      }),
    );

    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install", "--dev", "--verbose"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    const out = await stdout.text();
    const err = await stderr.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("error:");
    expect(err).not.toContain("not found");
    expect(err).toContain("incorrect peer dependency");
    expect(
      out
        .replace(/\s*\[[0-9\.]+m?s\]\s*$/, "")
        .split(/\r?\n/)
        .slice(-4),
    ).toEqual(["+ no-deps@2.0.0", "+ peer-deps-fixed@1.0.0", "", "2 packages installed"]);
    expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual(["no-deps", "peer-deps-fixed"]);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
  });

  // mismatched-peer-deps-lvl0 -> lvl1 -> lvl2 have the peer no-deps@<=1.1.0, <=1.0.1 and 1.0.0 (#8292).
  describe.each(["hoisted", "isolated"])("a peer that nothing provides, %s linker", linker => {
    test.each([
      {
        title: "takes the newest version that everything asking for it accepts",
        overrides: undefined,
        version: "1.0.0",
      },
      { title: "takes what an override says", overrides: { "no-deps": ">=1.0.0" }, version: "2.0.0" },
    ])("$title", async ({ overrides, version }) => {
      const { packageDir, packageJson, env } = await setupTest();
      await writeFile(
        packageJson,
        JSON.stringify({ name: "foo", dependencies: { "mismatched-peer-deps-lvl0": "1.0.0" }, overrides }),
      );
      const install = async (...args: string[]) => {
        await using proc = spawn({
          cmd: [bunExe(), "install", "--verbose", "--linker", linker, "--save-text-lockfile", ...args],
          cwd: packageDir,
          stdout: "pipe",
          stderr: "pipe",
          env,
        });
        const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect(err).not.toContain("error:");
        expect(err).not.toContain("incorrect peer dependency");
        expect(exitCode).toBe(0);
        return out;
      };

      expect(await install()).toContain("4 packages installed");
      const lockfile = await file(join(packageDir, "bun.lock")).text();
      expect(lockfile.match(/"no-deps@[^"]+"/g)).toEqual([`"no-deps@${version}"`]);
      expect(await install()).toContain("(no changes)");
      expect(await install("--frozen-lockfile")).toContain("(no changes)");
      expect(await file(join(packageDir, "bun.lock")).text()).toBe(lockfile);
    });
  });

  test("it should install in such a way that two identical packages with different peer dependencies are different instances", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        version: "1.0.0",
        dependencies: {
          "provides-peer-deps-1-0-0": "1.0.0",
          "provides-peer-deps-2-0-0": "1.0.0",
        },
      }),
    );

    var { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install", "--verbose"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    var err = await stderr.text();
    var out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("error:");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("incorrect peer dependency");
    expect(
      out
        .replace(/\s*\[[0-9\.]+m?s\]\s*$/, "")
        .split(/\r?\n/)
        .slice(-4),
    ).toEqual(["+ provides-peer-deps-1-0-0@1.0.0", "+ provides-peer-deps-2-0-0@1.0.0", "", "5 packages installed"]);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    await writeFile(
      join(packageDir, "test.js"),
      `console.log(
        require("provides-peer-deps-1-0-0").dependencies["peer-deps"] ===
          require("provides-peer-deps-2-0-0").dependencies["peer-deps"]
      );
      console.log(
        Bun.deepEquals(require("provides-peer-deps-1-0-0"), {
          name: "provides-peer-deps-1-0-0",
          version: "1.0.0",
          dependencies: {
            "peer-deps": {
              name: "peer-deps",
              version: "1.0.0",
              peerDependencies: {
                "no-deps": {
                  name: "no-deps",
                  version: "1.0.0",
                },
              },
            },
            "no-deps": {
              name: "no-deps",
              version: "1.0.0",
            },
          },
        })
      );
      console.log(
        Bun.deepEquals(require("provides-peer-deps-2-0-0"), {
          name: "provides-peer-deps-2-0-0",
          version: "1.0.0",
          dependencies: {
            "peer-deps": {
              name: "peer-deps",
              version: "1.0.0",
              peerDependencies: {
                "no-deps": {
                  name: "no-deps",
                  version: "2.0.0",
                },
              },
            },
            "no-deps": {
              name: "no-deps",
              version: "2.0.0",
            },
          },
        })
      );`,
    );

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "test.js"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    }));

    err = await stderr.text();
    out = await stdout.text();
    expect(out).toBe("true\ntrue\nfalse\n");
    expect(err).toBeEmpty();
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
  });

  test("it should install in such a way that two identical packages with the same peer dependencies are the same instances (simple)", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        version: "1.0.0",
        dependencies: {
          "provides-peer-deps-1-0-0": "1.0.0",
          "provides-peer-deps-1-0-0-too": "1.0.0",
        },
      }),
    );

    var { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install", "--verbose"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    var err = await stderr.text();
    var out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("error:");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("incorrect peer dependency");
    expect(
      out
        .replace(/\s*\[[0-9\.]+m?s\]\s*$/, "")
        .split(/\r?\n/)
        .slice(-4),
    ).toEqual(["+ provides-peer-deps-1-0-0@1.0.0", "+ provides-peer-deps-1-0-0-too@1.0.0", "", "4 packages installed"]);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    await writeFile(
      join(packageDir, "test.js"),
      `console.log(
        require("provides-peer-deps-1-0-0").dependencies["peer-deps"] ===
          require("provides-peer-deps-1-0-0-too").dependencies["peer-deps"]
      );`,
    );

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "test.js"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    }));

    err = await stderr.text();
    out = await stdout.text();
    expect(out).toBe("true\n");
    expect(err).toBeEmpty();
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
  });

  test("it should install in such a way that two identical packages with the same peer dependencies are the same instances (complex)", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        version: "1.0.0",
        dependencies: {
          "forward-peer-deps": "1.0.0",
          "forward-peer-deps-too": "1.0.0",
          "no-deps": "1.0.0",
        },
      }),
    );

    var { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install", "--verbose"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    var err = await stderr.text();
    var out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("error:");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("incorrect peer dependency");
    expect(
      out
        .replace(/\s*\[[0-9\.]+m?s\]\s*$/, "")
        .split(/\r?\n/)
        .slice(-5),
    ).toEqual([
      "+ forward-peer-deps@1.0.0",
      "+ forward-peer-deps-too@1.0.0",
      expect.stringContaining("+ no-deps@1.0.0"),
      "",
      "4 packages installed",
    ]);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    await writeFile(
      join(packageDir, "test.js"),
      `console.log(
        require("forward-peer-deps").dependencies["peer-deps"] ===
          require("forward-peer-deps-too").dependencies["peer-deps"]
      );`,
    );

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "test.js"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    }));

    err = await stderr.text();
    out = await stdout.text();
    expect(out).toBe("true\n");
    expect(err).toBeEmpty();
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
  });

  test("it shouldn't deduplicate two packages with similar peer dependencies but different names", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        version: "1.0.0",
        dependencies: {
          "peer-deps": "1.0.0",
          "peer-deps-too": "1.0.0",
          "no-deps": "1.0.0",
        },
      }),
    );

    var { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install", "--verbose"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    var err = await stderr.text();
    var out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("error:");
    expect(err).not.toContain("not found");
    expect(err).not.toContain("incorrect peer dependency");
    expect(
      out
        .replace(/\s*\[[0-9\.]+m?s\]\s*$/, "")
        .split(/\r?\n/)
        .slice(-5),
    ).toEqual([
      expect.stringContaining("+ no-deps@1.0.0"),
      "+ peer-deps@1.0.0",
      "+ peer-deps-too@1.0.0",
      "",
      "3 packages installed",
    ]);
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    await writeFile(join(packageDir, "test.js"), `console.log(require('peer-deps') === require('peer-deps-too'));`);

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "test.js"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    }));

    err = await stderr.text();
    out = await stdout.text();
    expect(out).toBe("false\n");
    expect(err).toBeEmpty();
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
  });

  test("it should reinstall and rebuild dependencies deleted by the user on the next install", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        version: "1.0.0",
        dependencies: {
          "no-deps-scripted": "1.0.0",
          "one-dep-scripted": "1.5.0",
        },
        trustedDependencies: ["no-deps-scripted", "one-dep-scripted"],
      }),
    );

    var { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install", "--dev"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    });

    var err = await stderr.text();
    var out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("error:");
    expect(err).not.toContain("not found");
    expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
      expect.stringContaining("bun install v1."),
      "",
      "+ no-deps-scripted@1.0.0",
      "+ one-dep-scripted@1.5.0",
      "",
      "4 packages installed",
    ]);
    expect(await exists(join(packageDir, "node_modules/one-dep-scripted/success.txt"))).toBeTrue();
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

    await rm(join(packageDir, "node_modules/one-dep-scripted"), { recursive: true, force: true });

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install", "--dev"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "pipe",
      stderr: "pipe",
      env,
    }));

    err = await stderr.text();
    out = await stdout.text();
    expect(err).not.toContain("Saved lockfile");
    expect(err).not.toContain("error:");
    expect(err).not.toContain("not found");
    expect(await exists(join(packageDir, "node_modules/one-dep-scripted/success.txt"))).toBeTrue();
    expect(await exited).toBe(0);
    assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());
  });
});

test.concurrent("tarball `./` prefix, duplicate directory with file, and empty directory", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  await write(
    packageJson,
    JSON.stringify({
      name: "foo",
      dependencies: {
        "tarball-without-package-prefix": "1.0.0",
      },
    }),
  );

  // Entries in this tarball:
  //
  //  ./
  //  ./package1000.js
  //  ./package2/
  //  ./package3/
  //  ./package4/
  //  ./package.json
  //  ./package/
  //  ./package1000/
  //  ./package/index.js
  //  ./package4/package5/
  //  ./package4/package.json
  //  ./package3/package6/
  //  ./package3/package6/index.js
  //  ./package2/index.js
  //  package3/
  //  package3/package6/
  //  package3/package6/index.js
  //
  // The directory `package3` is added twice, but because one doesn't start
  // with `./`, it is stripped from the path and a copy of `package6` is placed
  // at the root of the output directory. Also `package1000` is not included in
  // the output because it is an empty directory.

  await runBunInstall(env, packageDir);
  assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

  const prefix = join(packageDir, "node_modules", "tarball-without-package-prefix");
  const results = await Promise.all([
    file(join(prefix, "package.json")).json(),
    file(join(prefix, "package1000.js")).text(),
    file(join(prefix, "package", "index.js")).text(),
    file(join(prefix, "package2", "index.js")).text(),
    file(join(prefix, "package3", "package6", "index.js")).text(),
    file(join(prefix, "package4", "package.json")).json(),
    exists(join(prefix, "package4", "package5")),
    exists(join(prefix, "package1000")),
    file(join(prefix, "package6", "index.js")).text(),
  ]);
  expect(results).toEqual([
    {
      name: "tarball-without-package-prefix",
      version: "1.0.0",
    },
    "hi",
    "ooops",
    "ooooops",
    "oooooops",
    {
      "name": "tarball-without-package-prefix",
      "version": "2.0.0",
    },
    false,
    false,
    "oooooops",
  ]);
  expect(await file(join(packageDir, "node_modules", "tarball-without-package-prefix", "package.json")).json()).toEqual(
    {
      name: "tarball-without-package-prefix",
      version: "1.0.0",
    },
  );
});

describe.concurrent("outdated", () => {
  const edgeCaseTests = [
    {
      description: "normal dep, smaller than column title",
      packageJson: {
        dependencies: {
          "no-deps": "1.0.0",
        },
      },
    },
    {
      description: "normal dep, larger than column title",
      packageJson: {
        dependencies: {
          "prereleases-1": "1.0.0-future.1",
        },
      },
    },
    {
      description: "dev dep, smaller than column title",
      packageJson: {
        devDependencies: {
          "no-deps": "1.0.0",
        },
      },
    },
    {
      description: "dev dep, larger than column title",
      packageJson: {
        devDependencies: {
          "prereleases-1": "1.0.0-future.1",
        },
      },
    },
    {
      description: "peer dep, smaller than column title",
      packageJson: {
        peerDependencies: {
          "no-deps": "1.0.0",
        },
      },
    },
    {
      description: "peer dep, larger than column title",
      packageJson: {
        peerDependencies: {
          "prereleases-1": "1.0.0-future.1",
        },
      },
    },
    {
      description: "optional dep, smaller than column title",
      packageJson: {
        optionalDependencies: {
          "no-deps": "1.0.0",
        },
      },
    },
    {
      description: "optional dep, larger than column title",
      packageJson: {
        optionalDependencies: {
          "prereleases-1": "1.0.0-future.1",
        },
      },
    },
  ];

  for (const { description, packageJson } of edgeCaseTests) {
    // serial: `toMatchSnapshot()` is not available inside concurrent tests
    test.serial(description, async () => {
      const { packageDir, env } = await setupTest();
      await write(join(packageDir, "package.json"), JSON.stringify(packageJson));
      await runBunInstall(env, packageDir);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), registryUrl());

      const testEnv = { ...env, FORCE_COLOR: "1" };
      const { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "outdated"],
        cwd: packageDir,
        stdout: "pipe",
        stderr: "pipe",
        env: testEnv,
      });

      const [out, err, exitCode] = await Promise.all([stdout.text(), stderr.text(), exited]);
      expect(err).not.toContain("error:");
      expect(err).not.toContain("panic:");
      const first = out.slice(0, out.indexOf("\n"));
      expect(first).toEqual(expect.stringContaining("bun outdated "));
      expect(first).toEqual(expect.stringContaining("v1."));
      const rest = out.slice(out.indexOf("\n") + 1);
      expect(rest).toMatchSnapshot();
      expect(exitCode).toBe(0);
    });
  }
  test("errors without a lockfile", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(packageJson, JSON.stringify({ name: "no-lockfile", version: "1.0.0" }));

    await using proc = spawn({
      cmd: [bunExe(), "outdated"],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env,
    });

    const [err, , exitCode] = await Promise.all([proc.stderr.text(), proc.stdout.text(), proc.exited]);
    expect(err).toContain("error: missing lockfile, nothing outdated");
    expect(exitCode).toBe(1);
  });
  test("in workspace", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "foo",
          workspaces: ["pkg1"],
          dependencies: {
            "no-deps": "1.0.0",
          },
        }),
      ),
      write(
        join(packageDir, "pkg1", "package.json"),
        JSON.stringify({
          name: "pkg1",
          dependencies: {
            "a-dep": "1.0.1",
          },
        }),
      ),
    ]);

    await runBunInstall(env, packageDir);

    let { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "outdated"],
      cwd: join(packageDir, "pkg1"),
      stdout: "pipe",
      stderr: "pipe",
      env,
    });

    const err = await stderr.text();
    expect(err).not.toContain("error:");
    expect(err).not.toContain("panic:");
    let out = await stdout.text();
    expect(out).toContain("a-dep");
    expect(out).not.toContain("no-deps");
    expect(await exited).toBe(0);

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "outdated"],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env,
    }));

    const err2 = await stderr.text();
    expect(err2).not.toContain("error:");
    expect(err2).not.toContain("panic:");
    let out2 = await stdout.text();
    expect(out2).toContain("no-deps");
    expect(out2).not.toContain("a-dep");
    expect(await exited).toBe(0);
  });

  test.serial("NO_COLOR works", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: {
          "a-dep": "1.0.1",
        },
      }),
    );

    await runBunInstall(env, packageDir);

    const testEnv = { ...env, NO_COLOR: "1" };
    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "outdated"],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env: testEnv,
    });

    const err = await stderr.text();
    expect(err).not.toContain("error:");
    expect(err).not.toContain("panic:");

    const out = await stdout.text();
    expect(out).toContain("a-dep");
    const first = out.slice(0, out.indexOf("\n"));
    expect(first).toEqual(expect.stringContaining("bun outdated "));
    expect(first).toEqual(expect.stringContaining("v1."));
    const rest = out.slice(out.indexOf("\n") + 1);
    expect(rest).toMatchSnapshot();

    expect(await exited).toBe(0);
  });

  async function setupWorkspace(packageDir: string) {
    await Promise.all([
      write(
        join(packageDir, "package.json"),
        JSON.stringify({
          name: "foo",
          workspaces: ["packages/*"],
          dependencies: {
            "no-deps": "1.0.0",
          },
        }),
      ),
      write(
        join(packageDir, "packages", "pkg1", "package.json"),
        JSON.stringify({
          name: "pkg1",
          dependencies: {
            "a-dep": "1.0.1",
          },
        }),
      ),
      write(
        join(packageDir, "packages", "pkg2", "package.json"),
        JSON.stringify({
          name: "pkg2222222222222",
          dependencies: {
            "prereleases-1": "1.0.0-future.1",
          },
        }),
      ),
    ]);
  }

  async function runBunOutdated(env: any, cwd: string, ...args: string[]): Promise<string> {
    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "outdated", ...args],
      cwd,
      stdout: "pipe",
      stderr: "pipe",
      env,
    });

    const err = await stderr.text();
    expect(err).not.toContain("error:");
    expect(err).not.toContain("panic:");
    const out = await stdout.text();
    const exitCode = await exited;
    expect(exitCode).toBe(0);
    return out;
  }

  // Returns the output after the `bun outdated v1.x` line, one entry per line.
  const tableLines = (out: string) =>
    out
      .slice(out.indexOf("\n") + 1)
      .trimEnd()
      .split("\n");

  const outdatedTable = async (env: any, cwd: string, ...args: string[]) =>
    tableLines(await runBunOutdated({ ...env, NO_COLOR: "1" }, cwd, ...args));

  // The "Package" cell of every row of the table.
  const outdatedPackages = async (env: any, cwd: string, ...args: string[]) =>
    (await outdatedTable(env, cwd, ...args))
      .filter(line => line.startsWith("| ") && !line.startsWith("| Package "))
      .map(line => line.split("|")[1].trim());

  test("--filter with workspace names and paths", async () => {
    const { packageDir, env } = await setupTest();
    await setupWorkspace(packageDir);
    await runBunInstall(env, packageDir);

    let out = await runBunOutdated(env, packageDir, "--filter", "*");
    expect(out).toContain("foo");
    expect(out).toContain("pkg1");
    expect(out).toContain("pkg2222222222222");

    out = await runBunOutdated(env, join(packageDir, "packages", "pkg1"), "--filter", "./");
    expect(out).toContain("pkg1");
    expect(out).not.toContain("foo");
    expect(out).not.toContain("pkg2222222222222");

    // in directory that isn't a workspace
    out = await runBunOutdated(env, join(packageDir, "packages"), "--filter", "./*", "--filter", "!pkg1");
    expect(out).toContain("pkg2222222222222");
    expect(out).not.toContain("pkg1");
    expect(out).not.toContain("foo");

    out = await runBunOutdated(env, join(packageDir, "packages", "pkg1"), "--filter", "../*");
    expect(out).not.toContain("foo");
    expect(out).toContain("pkg2222222222222");
    expect(out).toContain("pkg1");
  });

  test("-F is an alias of --filter", async () => {
    const { packageDir, env } = await setupTest();
    await setupWorkspace(packageDir);
    await runBunInstall(env, packageDir);

    const long = await runBunOutdated(env, packageDir, "--filter", "pkg1");
    expect(long).toContain("a-dep");
    expect(long).not.toContain("no-deps");
    expect(long).not.toContain("prereleases-1");

    expect(await runBunOutdated(env, packageDir, "-F", "pkg1")).toBe(long);

    const both = await runBunOutdated(env, packageDir, "-F", "pkg1", "-F", "pkg2222222222222");
    expect(both).toBe(await runBunOutdated(env, packageDir, "--filter", "pkg1", "--filter", "pkg2222222222222"));
    expect(both).toContain("a-dep");
    expect(both).toContain("prereleases-1");
    expect(both).not.toContain("no-deps");
  });

  test("--filter with relation selectors lists only the selected workspaces' dependencies", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "root",
          workspaces: ["packages/*"],
          dependencies: { app: "workspace:*", "left-pad": "1.0.0" },
        }),
      ),
      write(
        join(packageDir, "packages", "app", "package.json"),
        JSON.stringify({ name: "app", version: "1.0.0", dependencies: { lib: "workspace:*", "is-number": "1.0.0" } }),
      ),
      write(
        join(packageDir, "packages", "lib", "package.json"),
        JSON.stringify({ name: "lib", version: "1.0.0", dependencies: { util: "workspace:*", "no-deps": "1.0.0" } }),
      ),
      write(
        join(packageDir, "packages", "util", "package.json"),
        JSON.stringify({ name: "util", version: "1.0.0", dependencies: { "a-dep": "1.0.1" } }),
      ),
      write(
        join(packageDir, "packages", "tool", "package.json"),
        JSON.stringify({
          name: "tool",
          version: "1.0.0",
          devDependencies: { lib: "1.0.0" },
          dependencies: { "no-deps-bins": "1.0.0" },
        }),
      ),
      write(
        join(packageDir, "packages", "lone", "package.json"),
        JSON.stringify({ name: "lone", version: "1.0.0", dependencies: { "peer-no-deps": "1.0.0" } }),
      ),
    ]);
    await runBunInstall(env, packageDir);

    // app... = app + lib + util
    let out = await runBunOutdated(env, packageDir, "--filter", "app...");
    expect(out).toContain("Workspace");
    expect(out).toContain("is-number");
    expect(out).toMatch(/\bno-deps\s/);
    expect(out).toContain("a-dep");
    expect(out).not.toContain("no-deps-bins");
    expect(out).not.toContain("peer-no-deps");

    // ...^util = root + lib + app + tool, minus app
    out = await runBunOutdated(env, packageDir, "--filter", "...^util", "--filter", "!app");
    expect(out).toContain("no-deps-bins");
    expect(out).toMatch(/\bno-deps\s/);
    expect(out).not.toContain("is-number");
    expect(out).not.toContain("a-dep");
    expect(out).not.toContain("peer-no-deps");
  });

  test("dependency pattern args", async () => {
    const { packageDir, env } = await setupTest();
    await setupWorkspace(packageDir);
    await runBunInstall(env, packageDir);

    let out = await runBunOutdated(env, packageDir, "no-deps", "--filter", "*");
    expect(out).toContain("no-deps");
    expect(out).not.toContain("a-dep");
    expect(out).not.toContain("prereleases-1");

    out = await runBunOutdated(env, packageDir, "a-dep");
    expect(out).not.toContain("a-dep");
    expect(out).not.toContain("no-deps");
    expect(out).not.toContain("prereleases-1");

    out = await runBunOutdated(env, packageDir, "*", "--filter", "*");
    expect(out).toContain("no-deps");
    expect(out).toContain("a-dep");
    expect(out).toContain("prereleases-1");
  });

  test("several dependency pattern args", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: {
          "@types/no-deps": "1.0.0",
          "a-dep": "1.0.1",
          "no-deps": "1.0.0",
          "prereleases-1": "1.0.0-future.1",
        },
      }),
    );
    await runBunInstall(env, packageDir);

    // `listed` is what `bun outdated <patterns>` prints.
    const cases: { patterns: string[]; listed: string[] }[] = [
      { patterns: [], listed: ["@types/no-deps", "a-dep", "no-deps", "prereleases-1"] },
      // A dependency is listed when at least one pattern matches it.
      { patterns: ["no-deps", "a-dep"], listed: ["a-dep", "no-deps"] },
      { patterns: ["not-a-dependency", "a-dep"], listed: ["a-dep"] },
      { patterns: ["no-deps", "pre*"], listed: ["no-deps", "prereleases-1"] },
      { patterns: ["*", "a-dep"], listed: ["@types/no-deps", "a-dep", "no-deps", "prereleases-1"] },
      // A negated pattern removes its matches, wherever it is in the list.
      { patterns: ["prereleases-1", "*-dep*", "!no-deps"], listed: ["a-dep", "prereleases-1"] },
      { patterns: ["!no-deps", "*", "a-dep"], listed: ["@types/no-deps", "a-dep", "prereleases-1"] },
      { patterns: ["no-deps", "a-dep", "!a-*"], listed: ["no-deps"] },
      // With only negated patterns, every other dependency is listed.
      { patterns: ["!a-dep"], listed: ["@types/no-deps", "no-deps", "prereleases-1"] },
      { patterns: ["!a-dep", "!no-deps", "!@types/*"], listed: ["prereleases-1"] },
      // `!!` is a double negation, so the pattern is not negated.
      { patterns: ["!!a-dep", "no-deps"], listed: ["a-dep", "no-deps"] },
      // `*` selects scoped names too, so `!*` leaves none.
      { patterns: ["!*"], listed: [] },
      { patterns: ["@types/no-deps", "!**"], listed: [] },
    ];
    // `bun outdated` reads the lockfile and the manifest cache and writes nothing.
    const listed = await Promise.all(cases.map(({ patterns }) => outdatedPackages(env, packageDir, ...patterns)));
    expect(cases.map(({ patterns }, i) => ({ patterns, listed: listed[i] }))).toEqual(cases);
  });

  test("an aliased dependency prints both of its names and a pattern matches either", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(
      packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: {
          "a-dep": "1.0.1",
          "my-alias": "npm:no-deps@1.0.0",
          // Two columns wide per character.
          "別名": "npm:no-deps@1.0.0",
        },
        devDependencies: {
          "dev-alias": "npm:no-deps@1.0.0",
        },
      }),
    );
    await runBunInstall(env, packageDir);

    const rows = (...args: string[]) => outdatedPackages(env, packageDir, ...args);
    const myAlias = "my-alias@npm:no-deps";
    const wideAlias = "別名@npm:no-deps";
    const devAlias = "dev-alias@npm:no-deps (dev)";
    const all = await outdatedTable(env, packageDir);
    expect({
      all,
      byPackageName: await rows("no-deps"),
      byAlias: await rows("my-alias"),
      byAliasGlob: await rows("*-alias"),
      notPackageName: await rows("!no-deps"),
      notAlias: await rows("!my-alias"),
      // Several patterns: one of the two names is enough to select a dependency, and enough to remove it.
      packageNameOrOther: await rows("no-deps", "a-dep"),
      aliasOrOther: await rows("dev-alias", "a-dep"),
      aliasButNotPackageName: await rows("!no-deps", "my-alias"),
      packageNameButNotAliasGlob: await rows("!my-*", "no-deps"),
    }).toEqual({
      all: [
        "|---------------------------------------------------------|",
        "| Package                     | Current | Update | Latest |",
        "|-----------------------------|---------|--------|--------|",
        "| a-dep                       | 1.0.1   | 1.0.1  | 1.0.10 |",
        "|-----------------------------|---------|--------|--------|",
        "| my-alias@npm:no-deps        | 1.0.0   | 1.0.0  | 2.0.0  |",
        "|-----------------------------|---------|--------|--------|",
        "| 別名@npm:no-deps            | 1.0.0   | 1.0.0  | 2.0.0  |",
        "|-----------------------------|---------|--------|--------|",
        "| dev-alias@npm:no-deps (dev) | 1.0.0   | 1.0.0  | 2.0.0  |",
        "|---------------------------------------------------------|",
      ],
      byPackageName: [myAlias, wideAlias, devAlias],
      byAlias: [myAlias],
      byAliasGlob: [myAlias, devAlias],
      notPackageName: ["a-dep"],
      notAlias: ["a-dep", wideAlias, devAlias],
      packageNameOrOther: ["a-dep", myAlias, wideAlias, devAlias],
      aliasOrOther: ["a-dep", devAlias],
      aliasButNotPackageName: [],
      packageNameButNotAliasGlob: [wideAlias, devAlias],
    });
    // The borders line up: every line takes the same number of terminal columns.
    expect(all.map(line => Bun.stringWidth(line))).toEqual(all.map(() => 59));
  });

  test("escapes control characters in names and sizes the cells by the escaped text", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    // On a terminal ESC [ 2 K erases the line. Unescaped it takes no columns, escaped it takes 7.
    const erase = "\x1b[2K";
    const alias = `e${erase}vil-別名-\u009b1m`;
    const root = {
      name: `r${erase}oot`,
      dependencies: { [alias]: "npm:no-deps@1.0.0" },
    };
    const member = {
      name: "ws",
      dependencies: { "a-dep": `catalog:c${erase}t`, "no-deps": "1.0.0" },
    };
    const catalogs = { [`c${erase}t`]: { "a-dep": "1.0.1" } };
    // `bun install` refuses the alias, so it can only come from a bun.lock that another tool or person wrote.
    await Promise.all([
      write(packageJson, JSON.stringify({ ...root, workspaces: { packages: ["packages/*"], catalogs } })),
      write(join(packageDir, "packages", "a", "package.json"), JSON.stringify(member)),
      write(
        join(packageDir, "bun.lock"),
        JSON.stringify({
          lockfileVersion: 1,
          workspaces: { "": root, "packages/a": member },
          catalogs,
          packages: {
            [alias]: ["no-deps@1.0.0", "", {}, ""],
            "a-dep": ["a-dep@1.0.1", "", {}, ""],
            "no-deps": ["no-deps@1.0.0", "", {}, ""],
          },
        }),
      ),
    ]);

    await using proc = spawn({
      cmd: [bunExe(), "outdated", "--recursive"],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env: { ...env, NO_COLOR: "1" },
    });
    const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const table = tableLines(out);
    expect(table).toEqual([
      "|--------------------------------------------------------------------------------------------|",
      "| Package                               | Current | Update | Latest | Workspace              |",
      "|---------------------------------------|---------|--------|--------|------------------------|",
      "| e\\x1b[2Kvil-別名-\\u009b1m@npm:no-deps | 1.0.0   | 1.0.0  | 2.0.0  | r\\x1b[2Koot            |",
      "|---------------------------------------|---------|--------|--------|------------------------|",
      "| no-deps                               | 1.0.0   | 1.0.0  | 2.0.0  | ws                     |",
      "|---------------------------------------|---------|--------|--------|------------------------|",
      "| a-dep                                 | 1.0.1   | 1.0.1  | 1.0.10 | catalog:c\\x1b[2Kt (ws) |",
      "|--------------------------------------------------------------------------------------------|",
    ]);
    expect(table.map(line => Bun.stringWidth(line))).toEqual(table.map(() => 94));
    // Nothing is placed in node_modules, so the name is only printed.
    expect(err).toBe("");
    expect(exitCode).toBe(0);
  });

  test("sizes and pads a cell by its display width, not by its byte length", async () => {
    // The test registry has no package with a name that is not ASCII. A private registry can have one.
    using server = Bun.serve({
      port: 0,
      fetch(req) {
        const { origin, pathname } = new URL(req.url);
        const name = decodeURIComponent(pathname.slice(1));
        const versions = Object.fromEntries(
          ["1.0.0", "2.0.0"].map(version => [
            version,
            { name, version, dist: { tarball: `${origin}/${version}.tgz` } },
          ]),
        );
        return Response.json({ name, "dist-tags": { latest: "2.0.0" }, versions });
      },
    });
    // 14 columns in 20 bytes: a CJK character or an emoji takes 2 columns.
    const workspaceName = "工作区-文档-😀";
    using dir = tempDir("outdated-display-width", {
      "bunfig.toml": `[install]\nregistry = "http://localhost:${server.port}/"\n`,
      "package.json": JSON.stringify({
        name: "root",
        workspaces: { packages: ["packages/*"], catalog: { dep: "1.0.0" } },
      }),
      "packages/a/package.json": JSON.stringify({ name: "plain", dependencies: { dep: "catalog:" } }),
      "packages/b/package.json": JSON.stringify({
        name: workspaceName,
        dependencies: { dep: "catalog:", "日本語パッケージ": "1.0.0" },
      }),
    });
    const env = { ...bunEnv, BUN_INSTALL_CACHE_DIR: join(String(dir), ".bun-cache") };
    // The registry has no tarballs. `bun outdated` reads the lockfile, the package.json files and the manifests.
    await runBunInstall(env, String(dir), { packages: ["--lockfile-only"] });

    // The widest Workspace cell is the list of the workspaces that use the catalog.
    const withCatalog = await outdatedTable(env, String(dir), "--recursive");
    expect(withCatalog).toEqual([
      "|--------------------------------------------------------------------------------|",
      "| Package          | Current | Update | Latest | Workspace                       |",
      "|------------------|---------|--------|--------|---------------------------------|",
      "| 日本語パッケージ | 1.0.0   | 1.0.0  | 2.0.0  | 工作区-文档-😀                  |",
      "|------------------|---------|--------|--------|---------------------------------|",
      "| dep              | 1.0.0   | 1.0.0  | 2.0.0  | catalog (plain, 工作区-文档-😀) |",
      "|--------------------------------------------------------------------------------|",
    ]);
    expect(withCatalog.map(line => Bun.stringWidth(line))).toEqual(withCatalog.map(() => 82));
    // Without the catalog row, the widest Workspace cell is a workspace name.
    const withoutCatalog = await outdatedTable(env, String(dir), "--recursive", "!dep");
    expect(withoutCatalog).toEqual([
      "|---------------------------------------------------------------|",
      "| Package          | Current | Update | Latest | Workspace      |",
      "|------------------|---------|--------|--------|----------------|",
      "| 日本語パッケージ | 1.0.0   | 1.0.0  | 2.0.0  | 工作区-文档-😀 |",
      "|---------------------------------------------------------------|",
    ]);
    expect(withoutCatalog.map(line => Bun.stringWidth(line))).toEqual(withoutCatalog.map(() => 65));
  });

  test("reads dependency ranges from package.json, not the lockfile", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    const writeManifests = (root: object, pkg1: object, pkg2: object) =>
      Promise.all([
        write(packageJson, JSON.stringify(root)),
        write(join(packageDir, "packages", "pkg1", "package.json"), JSON.stringify(pkg1)),
        write(join(packageDir, "packages", "pkg2", "package.json"), JSON.stringify(pkg2)),
      ]);

    await writeManifests(
      {
        name: "root",
        workspaces: { packages: ["packages/*"], catalog: { "no-deps": "1.0.0" } },
        dependencies: { "no-deps": "1.0.0", "a-dep": "1.0.1" },
      },
      { name: "pkg1", dependencies: { "a-dep": "1.0.1" } },
      { name: "pkg2", dependencies: { "no-deps": "catalog:" } },
    );
    await runBunInstall(env, packageDir);
    const lockfile = await file(join(packageDir, "bun.lockb")).bytes();

    // Every range is edited without another `bun install`: bun.lockb still has the exact pins, and still
    // lists the `a-dep` that the root package.json no longer has.
    await writeManifests(
      {
        name: "root",
        workspaces: { packages: ["packages/*"], catalog: { "no-deps": "^1.0.0" } },
        dependencies: { "no-deps": "~1.0.0" },
      },
      { name: "pkg1", devDependencies: { "a-dep": "^1.0.1" } },
      { name: "pkg2", dependencies: { "no-deps": "catalog:" } },
    );

    expect(await outdatedTable(env, packageDir, "--filter", "*")).toEqual([
      "|----------------------------------------------------------|",
      "| Package     | Current | Update | Latest | Workspace      |",
      "|-------------|---------|--------|--------|----------------|",
      "| no-deps     | 1.0.0   | 1.0.1  | 2.0.0  | root           |",
      "|-------------|---------|--------|--------|----------------|",
      "| no-deps     | 1.0.0   | 1.1.0  | 2.0.0  | catalog (pkg2) |",
      "|-------------|---------|--------|--------|----------------|",
      "| a-dep (dev) | 1.0.1   | 1.0.10 | 1.0.10 | pkg1           |",
      "|----------------------------------------------------------|",
    ]);
    expect(await file(join(packageDir, "bun.lockb")).bytes()).toEqual(lockfile);
  });

  // The cells of every row of the table.
  const outdatedRows = async (env: any, cwd: string, ...args: string[]) =>
    (await outdatedTable(env, cwd, ...args))
      .filter(line => line.startsWith("| ") && !line.startsWith("| Package "))
      .map(line =>
        line
          .split("|")
          .slice(1, -1)
          .map(cell => cell.trim()),
      );

  test("lists a dependency that is ahead of `latest` when `bun update` would move it", async () => {
    const packages: Record<string, { versions: string[]; tags: Record<string, string> }> = {
      // There's nothing newer in its range.
      "ahead": { versions: ["1.9.0", "2.0.0", "2.1.0"], tags: { latest: "1.9.0" } },
      "beta": { versions: ["1.0.0", "2.0.0-beta.1", "2.0.0-beta.5"], tags: { latest: "1.0.0" } },
      // `latest` stays on the LTS major.
      "lts": { versions: ["1.9.0", "2.0.0", "2.1.0"], tags: { latest: "1.9.0" } },
      "plain": { versions: ["1.0.0", "1.1.0"], tags: { latest: "1.1.0" } },
      // 1.2.0 was `latest` when it was installed. A range follows `latest` while it allows it.
      "rolled-back": { versions: ["1.0.0", "1.1.0", "1.2.0"], tags: { latest: "1.1.0" } },
      "tag": {
        versions: ["1.0.0", "2.0.0-canary.1", "2.0.0-canary.5"],
        tags: { latest: "1.0.0", canary: "2.0.0-canary.5" },
      },
      // Named after a commit, so semver puts the newer build below the older one.
      "tag-hash": {
        versions: ["1.0.0", "2.0.0-canary-fff-1", "2.0.0-canary-aaa-2"],
        tags: { latest: "1.0.0", canary: "2.0.0-canary-aaa-2" },
      },
    };
    using server = Bun.serve({
      port: 0,
      fetch(req) {
        const { origin, pathname } = new URL(req.url);
        const name = decodeURIComponent(pathname.slice(1));
        const { versions, tags } = packages[name];
        return Response.json({
          name,
          "dist-tags": tags,
          versions: Object.fromEntries(
            versions.map(version => [version, { name, version, dist: { tarball: `${origin}/${version}.tgz` } }]),
          ),
        });
      },
    });
    const manifests = (dependencies: Record<string, string>) => ({
      "package.json": JSON.stringify({
        name: "root",
        workspaces: { packages: ["packages/*"], catalog: { lts: dependencies.lts } },
        dependencies,
      }),
      "packages/a/package.json": JSON.stringify({
        name: "a",
        dependencies: { ahead: dependencies.ahead, lts: "catalog:" },
      }),
    });
    using dir = tempDir("outdated-ahead-of-latest", {
      "bunfig.toml": `[install]\nregistry = "http://localhost:${server.port}/"\n`,
      ...manifests({
        "ahead": "2.1.0",
        "beta": "2.0.0-beta.1",
        "lts": "2.0.0",
        "plain": "1.0.0",
        "rolled-back": "1.2.0",
        "tag": "2.0.0-canary.1",
        "tag-hash": "2.0.0-canary-fff-1",
      }),
    });
    const env = { ...bunEnv, BUN_INSTALL_CACHE_DIR: join(String(dir), ".bun-cache") };
    // The registry has no tarballs. `bun outdated` reads the lockfile, the package.json files and the manifests.
    await runBunInstall(env, String(dir), { packages: ["--lockfile-only"] });
    const declared = manifests({
      "ahead": "^2.0.0",
      "beta": "^2.0.0-beta.1",
      "lts": "^2.0.0",
      "plain": "^1.0.0",
      "rolled-back": "^1.0.0",
      "tag": "canary",
      "tag-hash": "canary",
    });
    await Promise.all(Object.entries(declared).map(([path, text]) => write(join(String(dir), path), text)));

    const root = [
      ["beta", "2.0.0-beta.1", "2.0.0-beta.5", "1.0.0"],
      ["lts", "2.0.0", "2.1.0", "1.9.0"],
      ["plain", "1.0.0", "1.1.0", "1.1.0"],
      ["rolled-back", "1.2.0", "1.1.0", "1.1.0"],
      ["tag", "2.0.0-canary.1", "2.0.0-canary.5", "1.0.0"],
      ["tag-hash", "2.0.0-canary-fff-1", "2.0.0-canary-aaa-2", "1.0.0"],
    ];
    const catalog = ["lts", "2.0.0", "2.1.0", "1.9.0", "catalog (a)"];

    await using update = spawn({
      cmd: [bunExe(), "update", "--dry-run", "--lockfile-only"],
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
      env: { ...env, NO_COLOR: "1" },
    });
    const [moves, , exitCode] = await Promise.all([update.stdout.text(), update.stderr.text(), update.exited]);
    expect(moves.split("\n").filter(line => line.startsWith("^ "))).toEqual(
      root.map(([name, current, update]) => `^ ${name} ${current} -> ${update}`),
    );
    expect(exitCode).toBe(0);

    expect({
      root: await outdatedRows(env, String(dir)),
      recursive: await outdatedRows(env, String(dir), "--recursive"),
      filtered: await outdatedRows(env, String(dir), "--filter", "a"),
    }).toEqual({
      root,
      recursive: [...root.map(row => [...row, "root"]), catalog],
      filtered: [catalog],
    });

    // An older `latest` is not highlighted as an upgrade.
    expect(await runBunOutdated({ ...env, FORCE_COLOR: "1" }, String(dir), "lts")).toContain("\x1b[2m1.9.0\x1b[0m");
  });

  test("lists an optional peer dependency once", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    // A library installs its optional peer for its own tests.
    const library = (name: string) => ({
      peerDependencies: { [name]: "1.0.0" },
      peerDependenciesMeta: { [name]: { optional: true } },
      devDependencies: { [name]: "1.0.0" },
    });
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "root",
          workspaces: ["packages/*"],
          ...library("no-deps"),
          optionalDependencies: { "a-dep": "1.0.1" },
        }),
      ),
      write(
        join(packageDir, "packages", "pkg1", "package.json"),
        JSON.stringify({ name: "pkg1", ...library("dep-with-tags") }),
      ),
    ]);
    await runBunInstall(env, packageDir);

    expect({
      root: await outdatedPackages(env, packageDir),
      recursive: await outdatedPackages(env, packageDir, "--recursive"),
      filtered: await outdatedPackages(env, packageDir, "--filter", "pkg1"),
    }).toEqual({
      root: ["no-deps (dev)", "no-deps (peer)", "a-dep (optional)"],
      recursive: ["no-deps (dev)", "dep-with-tags (dev)", "no-deps (peer)", "dep-with-tags (peer)", "a-dep (optional)"],
      filtered: ["dep-with-tags (dev)", "dep-with-tags (peer)"],
    });
  });

  async function outdatedResult(env: any, cwd: string, ...args: string[]) {
    await using proc = spawn({
      cmd: [bunExe(), "outdated", ...args],
      cwd,
      stdout: "pipe",
      stderr: "pipe",
      env: { ...env, NO_COLOR: "1" },
    });
    const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { table: tableLines(out), err, exitCode };
  }

  // A release bumps a member and the `workspace:` ranges on it before anybody runs `bun install`, so the version
  // the lockfile recorded no longer satisfies them. `bun outdated` lists no `workspace:` dependency.
  test.each(["workspace:^2.0.0", "workspace:2.0.0"])(
    "a member bumped since the last install and depended on with %s",
    async bumpedRange => {
      const { packageDir, packageJson, env } = await setupTest();
      const writeManifests = (version: string, range: string) =>
        Promise.all([
          write(
            packageJson,
            JSON.stringify({
              name: "foo",
              workspaces: ["packages/*"],
              dependencies: { "no-deps": "1.0.0", lib: range },
            }),
          ),
          write(join(packageDir, "packages", "lib", "package.json"), JSON.stringify({ name: "lib", version })),
          write(
            join(packageDir, "packages", "app", "package.json"),
            JSON.stringify({
              name: "app",
              version: "1.0.0",
              dependencies: { "a-dep": "1.0.1" },
              // in two groups, the way a plugin lists its host
              devDependencies: { lib: range },
              peerDependencies: { lib: range },
            }),
          ),
        ]);
      await writeManifests("1.0.0", "workspace:^1.0.0");
      await runBunInstall(env, packageDir);
      await writeManifests("2.0.0", bumpedRange);

      expect({
        root: await outdatedResult(env, packageDir),
        member: await outdatedResult(env, packageDir, "--filter", "app"),
        all: await outdatedResult(env, packageDir, "--recursive"),
      }).toEqual({
        root: {
          table: [
            "|--------------------------------------|",
            "| Package  | Current | Update | Latest |",
            "|----------|---------|--------|--------|",
            "| no-deps  | 1.0.0   | 1.0.0  | 2.0.0  |",
            "|--------------------------------------|",
          ],
          err: "",
          exitCode: 0,
        },
        member: {
          table: [
            "|--------------------------------------------------|",
            "| Package  | Current | Update | Latest | Workspace |",
            "|----------|---------|--------|--------|-----------|",
            "| a-dep    | 1.0.1   | 1.0.1  | 1.0.10 | app       |",
            "|--------------------------------------------------|",
          ],
          err: "",
          exitCode: 0,
        },
        all: {
          table: [
            "|--------------------------------------------------|",
            "| Package  | Current | Update | Latest | Workspace |",
            "|----------|---------|--------|--------|-----------|",
            "| no-deps  | 1.0.0   | 1.0.0  | 2.0.0  | foo       |",
            "|----------|---------|--------|--------|-----------|",
            "| a-dep    | 1.0.1   | 1.0.1  | 1.0.10 | app       |",
            "|--------------------------------------------------|",
          ],
          err: "",
          exitCode: 0,
        },
      });
    },
  );

  // `bun outdated` only reports, so one bad package.json does not take the report of the other workspaces away.
  describe.each([
    { title: "does not parse", damage: (path: string) => write(path, "{ broken\n"), error: "ParserError" },
    { title: "is gone", damage: (path: string) => rm(path), error: "ENOENT" },
  ])("a workspace whose package.json $title", ({ damage, error }) => {
    // Every other package.json refers to pkg1 and pkg2 by a `workspace:` or a plain range, which resolve
    // through what the lockfile recorded: no package.json is read for them.
    async function damagedWorkspace() {
      const { packageDir, packageJson, env } = await setupTest();
      const member = (name: string, dependencies: object) =>
        write(
          join(packageDir, "packages", name, "package.json"),
          JSON.stringify({ name, version: "1.0.0", dependencies }),
        );
      await Promise.all([
        write(
          packageJson,
          JSON.stringify({
            name: "foo",
            workspaces: ["packages/*"],
            dependencies: { "no-deps": "1.0.0", pkg1: "workspace:^1.0.0", pkg2: "workspace:^1.0.0" },
          }),
        ),
        member("pkg1", { "a-dep": "1.0.1", pkg2: "1.0.0" }),
        member("pkg2", { "prereleases-1": "1.0.0-future.1", pkg1: "workspace:^1.0.0" }),
        member("pkg3", { "no-deps": "1.0.0", pkg1: "workspace:^1.0.0", pkg2: "workspace:^1.0.0" }),
      ]);
      await runBunInstall(env, packageDir);
      await damage(join(packageDir, "packages", "pkg2", "package.json"));

      return (...args: string[]) => outdatedResult(env, packageDir, ...args);
    }

    test("has no effect when it is not selected", async () => {
      const outdated = await damagedWorkspace();
      expect({
        root: await outdated(),
        filtered: await outdated("--filter", "pkg1", "--filter", "pkg3"),
      }).toEqual({
        root: {
          table: [
            "|--------------------------------------|",
            "| Package  | Current | Update | Latest |",
            "|----------|---------|--------|--------|",
            "| no-deps  | 1.0.0   | 1.0.0  | 2.0.0  |",
            "|--------------------------------------|",
          ],
          err: "",
          exitCode: 0,
        },
        filtered: {
          table: [
            "|--------------------------------------------------|",
            "| Package  | Current | Update | Latest | Workspace |",
            "|----------|---------|--------|--------|-----------|",
            "| a-dep    | 1.0.1   | 1.0.1  | 1.0.10 | pkg1      |",
            "|----------|---------|--------|--------|-----------|",
            "| no-deps  | 1.0.0   | 1.0.0  | 2.0.0  | pkg3      |",
            "|--------------------------------------------------|",
          ],
          err: "",
          exitCode: 0,
        },
      });
    });

    test("is named on stderr and left out of the table when it is selected", async () => {
      const outdated = await damagedWorkspace();
      expect(await outdated("--recursive")).toEqual({
        table: [
          "|--------------------------------------------------|",
          "| Package  | Current | Update | Latest | Workspace |",
          "|----------|---------|--------|--------|-----------|",
          "| no-deps  | 1.0.0   | 1.0.0  | 2.0.0  | foo       |",
          "|----------|---------|--------|--------|-----------|",
          "| a-dep    | 1.0.1   | 1.0.1  | 1.0.10 | pkg1      |",
          "|----------|---------|--------|--------|-----------|",
          "| no-deps  | 1.0.0   | 1.0.0  | 2.0.0  | pkg3      |",
          "|--------------------------------------------------|",
        ],
        // one line
        err: expect.stringMatching(
          new RegExp(`^error: failed to load .*packages[\\\\/]pkg2[\\\\/]package\\.json: ${error}\\n$`),
        ),
        exitCode: 0,
      });
    });
  });

  test("scoped workspace names", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "@foo/bar",
          workspaces: ["packages/*"],
          dependencies: {
            "no-deps": "1.0.0",
          },
        }),
      ),
      write(
        join(packageDir, "packages", "pkg1", "package.json"),
        JSON.stringify({
          name: "@scope/pkg1",
          dependencies: {
            "a-dep": "1.0.1",
          },
        }),
      ),
    ]);

    await runBunInstall(env, packageDir);

    let out = await runBunOutdated(env, packageDir, "--filter", "*");
    expect(out).toContain("@foo/bar");
    expect(out).toContain("@scope/pkg1");

    out = await runBunOutdated(env, packageDir, "--filter", "*", "--filter", "!@foo/*");
    expect(out).not.toContain("@foo/bar");
    expect(out).toContain("@scope/pkg1");
  });

  test("catalog dependencies", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "catalog-outdated-test",
          workspaces: {
            packages: ["packages/*"],
            catalog: {
              "no-deps": "1.0.0",
            },
            catalogs: {
              dev: {
                "a-dep": "1.0.1",
              },
            },
          },
        }),
      ),
      write(
        join(packageDir, "packages", "pkg1", "package.json"),
        JSON.stringify({
          name: "pkg1",
          dependencies: {
            "no-deps": "catalog:",
          },
          devDependencies: {
            "a-dep": "catalog:dev",
          },
        }),
      ),
    ]);

    await runBunInstall(env, packageDir);

    const out = await runBunOutdated(env, packageDir, "--filter", "*");
    expect(out).toContain("no-deps");
    expect(out).toContain("a-dep");
  });

  test("--recursive flag for outdated", async () => {
    const { packageDir, env } = await setupTest();
    // First verify the flag appears in help
    const {
      stdout: helpOut,
      stderr: helpErr,
      exited: helpExited,
    } = spawn({
      cmd: [bunExe(), "outdated", "--help"],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env,
    });

    const help = (await new Response(helpOut).text()) + (await new Response(helpErr).text());
    expect(await helpExited).toBe(0);
    expect(help).toContain("--recursive");
    expect(help).toContain("-r");

    // Setup workspace
    await setupWorkspace(packageDir);
    await runBunInstall(env, packageDir);

    // Test --recursive shows all workspaces
    const out = await runBunOutdated(env, packageDir, "--recursive");
    expect(out).toContain("no-deps");
    expect(out).toContain("a-dep");
    expect(out).toContain("prereleases-1");
  });

  test("catalog grouping with multiple workspaces", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "root",
          workspaces: ["packages/*"],
          catalog: {
            "no-deps": "1.0.0",
          },
        }),
      ),
      write(
        join(packageDir, "packages", "workspace-a", "package.json"),
        JSON.stringify({
          name: "workspace-a",
          dependencies: {
            "no-deps": "catalog:",
          },
        }),
      ),
      write(
        join(packageDir, "packages", "workspace-b", "package.json"),
        JSON.stringify({
          name: "workspace-b",
          dependencies: {
            "no-deps": "catalog:",
          },
        }),
      ),
    ]);

    await runBunInstall(env, packageDir);

    // Test with filter to show workspace column and grouping
    const out = await runBunOutdated(env, packageDir, "--filter", "*");
    // Should show all workspaces with catalog entries
    expect(out).toContain("workspace-a");
    expect(out).toContain("workspace-b");
    expect(out).toContain("no-deps");

    // The catalog grouping should show which workspaces use it
    expect(out).toMatch(/catalog.*workspace-a.*workspace-b|workspace-b.*workspace-a/);
  });

  // The latest build-metadata-1 is 1.1.0-rc.1+build.20240101. Its build tag is
  // longer than the 8 bytes a semver string stores inline, so printing it reads
  // from the manifest's string buffer. The colored diff against the current
  // version has to read it from that buffer too, not from the lockfile's.
  const buildTagCases = [
    {
      current: "1.0.0",
      // "1." dim, "1.0" yellow (minor bump), then the whole tag red because the
      // current version has no prerelease.
      latest: "\x1b[2m1.\x1b[0m\x1b[1m\x1b[33m1.0\x1b[0m\x1b[1m\x1b[31m-rc.1+build.20240101\x1b[0m",
    },
    {
      current: "1.1.0-rc.0",
      // Same major.minor.patch and prerelease prefix, red from the first
      // differing prerelease character onwards.
      latest: "\x1b[2m1.1.0-rc.\x1b[0m\x1b[1m\x1b[31m1+build.20240101\x1b[0m",
    },
  ];

  for (const { current, latest } of buildTagCases) {
    test(`colored latest version keeps its build tag (current ${current})`, async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await write(packageJson, JSON.stringify({ name: "foo", dependencies: { "build-metadata-1": current } }));
      await runBunInstall(env, packageDir);

      const out = await runBunOutdated({ ...env, FORCE_COLOR: "1" }, packageDir);
      const row = out.split("\n").find(line => line.includes("build-metadata-1"))!;
      const cells = row.split("│").map(cell => cell.trim());
      expect(Bun.stripANSI(row)).toContain("1.1.0-rc.1+build.20240101");
      expect(cells).toEqual(["", "build-metadata-1\x1b[2m\x1b[0m", current, `\x1b[2m${current}\x1b[0m`, latest, ""]);
    });
  }

  // The latest version turns red at the first byte that differs from the current one. When the tag only extends the
  // current tag (rc.1 to rc.10, build.1 to build.10) that is the first appended byte.
  const appendedTagCases = [
    {
      pkg: "prereleases-5",
      current: "1.0.0-rc.1",
      latest: "\x1b[2m1.0.0-rc.1\x1b[0m\x1b[1m\x1b[31m0+build.20240101\x1b[0m",
    },
    {
      pkg: "build-metadata-2",
      current: "1.0.0+build.1",
      // "1.0." dim, "1+build.1" green (patch bump), red from the appended "0".
      latest: "\x1b[2m1.0.\x1b[0m\x1b[1m\x1b[32m1+build.1\x1b[0m\x1b[1m\x1b[31m0\x1b[0m",
    },
  ];

  for (const { pkg, current, latest } of appendedTagCases) {
    test(`colored latest version highlights a tag that only grows (${pkg})`, async () => {
      const { packageDir, packageJson, env } = await setupTest();
      await write(packageJson, JSON.stringify({ name: "foo", dependencies: { [pkg]: current } }));
      await runBunInstall(env, packageDir);

      const out = await runBunOutdated({ ...env, FORCE_COLOR: "1" }, packageDir);
      const row = out.split("\n").find(line => line.includes(pkg))!;
      const cells = row.split("│").map(cell => cell.trim());
      expect(cells).toEqual(["", `${pkg}\x1b[2m\x1b[0m`, current, `\x1b[2m${current}\x1b[0m`, latest, ""]);
    });
  }
});

// TODO: setup registry to run across multiple test files, then move this and a few other describe
// scopes (update, hoisting, ...) to other files
//
// test/cli/install/registry/bun-install-windowsshim.test.ts:
//
// This test is to verify that BinLinkingShim.zig creates correct shim files as
// well as bun-shim-impl.exe works in various edge cases. There are many fast
// paths for many many cases.
// The parts of a Windows `.bunx` file that the tests below look at (the layout
// is documented in src/install/windows-shim/BinLinkingShim.rs): the UTF-16
// target path, which ends at a `"`, and the flags word that ends the file. Bit 3
// of the flags is `is_absolute_target`; the bits above it are the format
// version. Launchers built before that bit existed check the version bits for
// exactly this value, so it must stay the same for both kinds of shim.
const BUNX_VERSION_BITS = 0xab30;
function readBunxShim(path: string) {
  const bytes = readFileSync(path);
  const text = bytes.toString("utf16le");
  const flags = bytes.readUInt16LE(bytes.length - 2);
  return {
    target: text.slice(0, text.indexOf('"')),
    isAbsoluteTarget: (flags & 0b1000) !== 0,
    versionBits: flags & 0xfff0,
  };
}

describe.concurrent("windows bin linking shim should work", async () => {
  if (!isWindows) return;

  const packageDir = tmpdirSync();

  await writeFile(
    join(packageDir, "bunfig.toml"),
    Bun.TOML.stringify({
      install: {
        cache: false,
        registry: `http://localhost:${port}/`,
      },
    }),
  );

  await writeFile(
    join(packageDir, "package.json"),
    JSON.stringify({
      name: "foo",
      version: "1.0.0",
      dependencies: {
        "bunx-bins": "*",
      },
    }),
  );
  console.log(packageDir);

  var { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install", "--dev"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });

  var err = await stderr.text();
  var out = await stdout.text();
  console.log(err);
  expect(err).toContain("Saved lockfile");
  expect(err).not.toContain("error:");
  expect(err).not.toContain("panic:");
  expect(err).not.toContain("not found");
  expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
    expect.stringContaining("bun install v1."),
    "",
    "+ bunx-bins@1.0.0",
    "",
    "1 package installed",
  ]);
  expect(await exited).toBe(0);

  const temp_bin_dir = join(packageDir, "temp");
  mkdirSync(temp_bin_dir);

  for (let i = 1; i <= 7; i++) {
    const target = join(temp_bin_dir, "a".repeat(i) + ".exe");
    copyFileSync(bunExe(), target);
  }

  copyFileSync(join(packageDir, "node_modules\\bunx-bins\\native.exe"), join(temp_bin_dir, "native.exe"));

  const PATH = process.env.PATH + ";" + temp_bin_dir;
  // Every test below only executes the bins installed above, so they can all share this directory.
  const shimEnv = mergeWindowEnvs([bunEnv, { PATH }]);
  // `--bun` creates its fake `node.exe` inside %TEMP% (and debug builds recreate it on every run),
  // so each `--bun` test gets its own temp directory instead of racing the others on the shared one.
  function shimEnvWithOwnTemp(subdir: string) {
    const temp = join(packageDir, subdir);
    mkdirSync(temp);
    return mergeWindowEnvs([shimEnv, { TMP: temp, TEMP: temp }]);
  }

  const bins = [
    { bin: "bin1", name: "bin1" },
    { bin: "bin2", name: "bin2" },
    { bin: "bin3", name: "bin3" },
    { bin: "bin4", name: "bin4" },
    { bin: "bin5", name: "bin5" },
    { bin: "bin6", name: "bin6" },
    { bin: "bin7", name: "bin7" },
    { bin: "bin-node", name: "bin-node" },
    { bin: "bin-bun", name: "bin-bun" },
    { bin: "native", name: "exe" },
    { bin: "uses-native", name: `exe ${packageDir}\\node_modules\\bunx-bins\\uses-native.ts` },
  ];

  test("the .bunx files store the target relative to node_modules", () => {
    const binDir = join(packageDir, "node_modules", ".bin");
    expect(readBunxShim(join(binDir, "native.bunx"))).toEqual({
      target: "bunx-bins\\native.exe",
      isAbsoluteTarget: false,
      versionBits: BUNX_VERSION_BITS,
    });
    expect(readBunxShim(join(binDir, "bin-bun.bunx"))).toEqual({
      target: "bunx-bins\\bin-bun.ts",
      isAbsoluteTarget: false,
      versionBits: BUNX_VERSION_BITS,
    });
  });

  test("a .bunx file with an odd number of bytes is corrupt", async () => {
    const binDir = join(packageDir, "node_modules", ".bin");
    using dir = tempDir("odd-bunx", {
      "odd.exe": readFileSync(join(binDir, "native.exe")),
      "odd.bunx": Buffer.concat([Buffer.from("a"), readFileSync(join(binDir, "native.bunx"))]),
    });

    await using proc = spawn({
      cmd: [join(String(dir), "odd.exe"), "中"],
      stdout: "pipe",
      stderr: "pipe",
      env: shimEnv,
    });
    const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(err).toStartWith("error: bin metadata is corrupt (validate)");
    expect(out).toBe("");
    expect(exitCode).toBe(255);
  });

  const onlyBunDir = join(packageDir, "only-bun");
  mkdirSync(onlyBunDir);
  linkSync(join(temp_bin_dir, "a.exe"), join(onlyBunDir, "bun.exe"));
  async function runWithOnlyBunInPath(bin: string) {
    await using proc = spawn({
      cmd: [join(packageDir, "node_modules", ".bin", bin + ".exe"), "arg1", "arg2"],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env: mergeWindowEnvs([bunEnv, { PATH: onlyBunDir }]),
    });
    const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { out: out.trim(), firstErrorLine: err.split("\n")[0], exitCode };
  }

  test("a missing interpreter is named", async () => {
    expect(await runWithOnlyBunInPath("bin3")).toEqual({
      out: "",
      firstErrorLine: 'error: interpreter executable "aaa" not found in %PATH%',
      exitCode: 255,
    });
  });

  test("bun runs the bin if node is missing", async () => {
    expect(await runWithOnlyBunInPath("bin-node")).toEqual({
      out: "i am bin-node arg1 arg2",
      firstErrorLine: "",
      exitCode: 0,
    });
  });

  for (const { bin, name } of bins) {
    test(`bun run ${bin} arg1 arg2`, async () => {
      var { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "run", bin, "arg1", "arg2"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "pipe",
        stderr: "pipe",
        env: shimEnv,
      });
      expect(stderr).toBeDefined();
      const err = await stderr.text();
      expect(err.trim()).toBe("");
      const out = await stdout.text();
      expect(out.trim()).toBe(`i am ${name} arg1 arg2`);
      expect(await exited).toBe(0);
    });
  }

  for (const { bin, name } of bins) {
    test(`bun --bun run ${bin} arg1 arg2`, async () => {
      var { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "--bun", "run", bin, "arg1", "arg2"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "pipe",
        stderr: "pipe",
        env: shimEnvWithOwnTemp(`temp-run-${bin}`),
      });
      expect(stderr).toBeDefined();
      const err = await stderr.text();
      expect(err.trim()).toBe("");
      const out = await stdout.text();
      expect(out.trim()).toBe(`i am ${name} arg1 arg2`);
      expect(await exited).toBe(0);
    });
  }

  for (const { bin, name } of bins) {
    test(`bun --bun x ${bin} arg1 arg2`, async () => {
      var { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "--bun", "x", bin, "arg1", "arg2"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "pipe",
        stderr: "pipe",
        env: shimEnvWithOwnTemp(`temp-x-${bin}`),
      });
      expect(stderr).toBeDefined();
      const err = await stderr.text();
      expect(err.trim()).toBe("");
      const out = await stdout.text();
      expect(out.trim()).toBe(`i am ${name} arg1 arg2`);
      expect(await exited).toBe(0);
    });
  }

  for (const { bin, name } of bins) {
    test(`${bin} arg1 arg2`, async () => {
      var { stdout, stderr, exited } = spawn({
        cmd: [join(packageDir, "node_modules", ".bin", bin + ".exe"), "arg1", "arg2"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "pipe",
        stderr: "pipe",
        env: shimEnv,
      });
      expect(stderr).toBeDefined();
      const err = await stderr.text();
      expect(err.trim()).toBe("");
      const out = await stdout.text();
      expect(out.trim()).toBe(`i am ${name} arg1 arg2`);
      expect(await exited).toBe(0);
    });
  }
});

// Bin links are created relative to the bin dir, and a global install can put
// the global bin dir and the global package dir anywhere relative to each
// other. Bin linking used to assume that path always starts with `..`. On
// Windows that matters: a `.bunx` file stores the target relative to the parent
// of the directory holding the shim, which is impossible when the two dirs are
// on different drives (https://github.com/oven-sh/bun/issues/23414), so the
// shim has to store the absolute target instead. CI machines have a single
// drive, so this uses the other layout whose relative path does not start with
// `..`: the package dir nested inside the bin dir. Both layouts take the same
// path through the linker and the shim.
describe("global bin links when the package dir is inside the bin dir", () => {
  let root: string;
  let binDir: string;
  let globalDir: string;
  let globalEnv: Record<string, string | undefined>;

  beforeAll(async () => {
    root = tmpdirSync();
    binDir = join(root, "bin");
    globalDir = join(binDir, "global");
    const tmp = join(root, "tmp");
    await mkdir(tmp);
    // Pin the cache and temp dirs so `bunx` below (which puts
    // `<temp>/bunx-*/node_modules/.bin` ahead of PATH) sees the same thing in
    // every run.
    globalEnv = mergeWindowEnvs([
      bunEnv,
      {
        BUN_INSTALL_BIN: binDir,
        BUN_INSTALL_GLOBAL_DIR: globalDir,
        BUN_INSTALL_CACHE_DIR: join(root, "cache"),
        BUN_TMPDIR: tmp,
        TMPDIR: tmp,
        TEMP: tmp,
        PATH: binDir + delimiter + process.env.PATH,
      },
    ]);

    await writeFile(
      join(root, "bunfig.toml"),
      Bun.TOML.stringify({
        install: {
          cache: false,
          registry: `http://localhost:${port}/`,
        },
      }),
    );

    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install", "-g", "--linker=hoisted", `--config=${join(root, "bunfig.toml")}`, "bunx-bins"],
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
      env: globalEnv,
    });
    const err = await stderr.text();
    expect(err).not.toContain("error:");
    expect(await stdout.text()).toContain("bunx-bins@1.0.0");
    expect(await exited).toBe(0);
  });

  test.skipIf(isWindows)("the bins are symlinks relative to the bin dir", async () => {
    expect(await readlink(join(binDir, "bin-bun"))).toBe(join("global", "node_modules", "bunx-bins", "bin-bun.ts"));
    expect(await exists(join(binDir, "bin-bun"))).toBe(true);
  });

  test.skipIf(!isWindows)("the .bunx files store the absolute path of the target", () => {
    const packageDir = join(globalDir, "node_modules", "bunx-bins");
    expect(readBunxShim(join(binDir, "native.bunx"))).toEqual({
      target: join(packageDir, "native.exe"),
      isAbsoluteTarget: true,
      versionBits: BUNX_VERSION_BITS,
    });
    expect(readBunxShim(join(binDir, "bin-bun.bunx"))).toEqual({
      target: join(packageDir, "bin-bun.ts"),
      isAbsoluteTarget: true,
      versionBits: BUNX_VERSION_BITS,
    });
  });

  // `native` has no shebang, so the shim launches the target itself. `bin-bun`
  // has a `#!/usr/bin/env bun` shebang, so the shim launches `bun <target>`.
  // Running the `.exe` exercises the standalone shim; `bunx` finds the `.exe`
  // in PATH and reads the `.bunx` file inside bun.exe instead; `bun --bun x`
  // additionally runs the target in-process instead of spawning `bun`.
  const runs: [name: string, cmd: () => string[], expected: string][] = [
    ["native.exe", () => [join(binDir, "native.exe")], "i am exe arg1 arg2"],
    ["bin-bun.exe", () => [join(binDir, "bin-bun.exe")], "i am bin-bun arg1 arg2"],
    ["bun x native", () => [bunExe(), "x", "native"], "i am exe arg1 arg2"],
    ["bun x bin-bun", () => [bunExe(), "x", "bin-bun"], "i am bin-bun arg1 arg2"],
    ["bun --bun x bin-bun", () => [bunExe(), "--bun", "x", "bin-bun"], "i am bin-bun arg1 arg2"],
  ];

  for (const [name, cmd, expected] of runs) {
    test.skipIf(!isWindows)(`${name} arg1 arg2`, async () => {
      const { stdout, stderr, exited } = spawn({
        cmd: [...cmd(), "arg1", "arg2"],
        cwd: root,
        stdout: "pipe",
        stderr: "pipe",
        env: globalEnv,
      });
      const err = await stderr.text();
      expect(err.trim()).toBe("");
      const out = await stdout.text();
      expect(out.trim()).toBe(expected);
      expect(await exited).toBe(0);
    });
  }
});

test.concurrent("rejects dependency aliases containing relative path segments", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  // A dependency alias is used verbatim as a folder name when building install
  // paths (`node_modules/<alias>/node_modules/...`). `one-fixed-dep@2.0.0`
  // depends on `no-deps@2.0.0`, which conflicts with the root `no-deps@1.0.0`
  // and therefore has to nest underneath the aliased folder. With the alias
  // below, that nested install destination would resolve to
  // `<packageDir>/escaped-target/node_modules/no-deps`, outside of
  // `node_modules`.
  await write(
    packageJson,
    JSON.stringify({
      name: "foo",
      version: "1.0.0",
      dependencies: {
        "no-deps": "1.0.0",
        "../escaped-target": "npm:one-fixed-dep@2.0.0",
      },
    }),
  );

  let { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "pipe",
    stderr: "pipe",
    env,
  });

  let err = await stderr.text();
  await stdout.text();
  expect(err).toContain('invalid dependency name "../escaped-target"');
  // Nothing may be created outside of `node_modules`. `node_modules/../escaped-target`
  // resolves to a sibling of `node_modules` inside the project directory.
  expect(await exists(join(packageDir, "escaped-target"))).toBe(false);
  expect(await exited).not.toBe(0);

  // The same dependency graph with a well-formed alias still installs, and the
  // conflicting transitive dependency nests under the aliased folder.
  await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
  await rm(join(packageDir, "bun.lockb"), { force: true });
  await rm(join(packageDir, "bun.lock"), { force: true });
  await write(
    packageJson,
    JSON.stringify({
      name: "foo",
      version: "1.0.0",
      dependencies: {
        "no-deps": "1.0.0",
        "escaped-target": "npm:one-fixed-dep@2.0.0",
      },
    }),
  );

  ({ stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "pipe",
    stderr: "pipe",
    env,
  }));

  err = await stderr.text();
  await stdout.text();
  expect(err).not.toContain("error:");
  expect(
    await file(join(packageDir, "node_modules", "escaped-target", "node_modules", "no-deps", "package.json")).json(),
  ).toMatchObject({ name: "no-deps", version: "2.0.0" });
  expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toMatchObject({
    name: "no-deps",
    version: "1.0.0",
  });
  expect(await exited).toBe(0);
});

test.concurrent("rejects package names containing relative path components in bun.lock", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  // The package name from a bun.lock `packages` entry is written verbatim into
  // the cache folder name (`<cache>/<name>@<version>@@<host>@@@1`) before the
  // extracted tarball is renamed into place. A name with a leading `..`
  // component would make that rename land outside the cache directory:
  // `<packageDir>/.bun-cache/../escaped-pkg@1.0.0@@localhost@@@1` resolves to
  // `<packageDir>/escaped-pkg@1.0.0@@localhost@@@1`, a sibling of the cache.
  const tarballUrl = `${registryUrl()}no-deps/-/no-deps-1.0.0.tgz`;
  await Promise.all([
    write(
      packageJson,
      JSON.stringify({
        name: "foo",
        version: "1.0.0",
        dependencies: {
          "no-deps": "1.0.0",
        },
      }),
    ),
    write(
      join(packageDir, "bun.lock"),
      JSON.stringify({
        lockfileVersion: 1,
        configVersion: 1,
        workspaces: {
          "": {
            name: "foo",
            dependencies: {
              "no-deps": "1.0.0",
            },
          },
        },
        packages: {
          "no-deps": [
            "../escaped-pkg@1.0.0",
            tarballUrl,
            {},
            "sha512-v4w12JRjUGvfHDUP8vFDwu0gUWu04j0cv9hLb1Abf9VdaXu4XcrddYFTMVBVvmldKViGWH7jrb6xPJRF0wq6gw==",
          ],
        },
      }),
    ),
  ]);

  const { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "pipe",
    stderr: "pipe",
    env,
  });

  const err = await stderr.text();
  await stdout.text();

  // The lockfile entry must be rejected instead of being used as a cache path.
  expect(err).toContain("invalid package name");

  // Nothing may be created outside the cache directory. The escape target for
  // a "../escaped-pkg" name is a direct child of packageDir (a sibling of
  // `.bun-cache`).
  const escaped = (await readdirSorted(packageDir)).filter(entry => entry.includes("escaped-pkg"));
  expect(escaped).toEqual([]);

  // The well-formed dependency declared in package.json still installs.
  expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toMatchObject({
    name: "no-deps",
    version: "1.0.0",
  });
  expect(await exited).toBe(0);
});

test.concurrent("rejects npm aliases whose manifest URL resolves to a different host than the registry", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  // The manifest URL is built by joining the registry URL with the package
  // name. WHATWG URL joining treats "\" like "/" for http(s) schemes, so a
  // name beginning with two backslashes becomes a protocol-relative authority:
  // "\\localhost:<otherPort>\pkg" joined onto "http://localhost:<port>/"
  // resolves to "http://localhost:<otherPort>/pkg" and would receive this
  // registry scope's Authorization header. Bun must refuse to send the request
  // when the joined URL is not on the configured registry origin.
  const received: { url: string; authorization: string | null }[] = [];
  using offRegistry = Bun.serve({
    port: 0,
    fetch(req) {
      received.push({ url: req.url, authorization: req.headers.get("authorization") });
      return new Response("not found", { status: 404 });
    },
  });

  // The request is refused before it is sent, so the token only has to exist, not be valid.
  const token = "manifest-host-pinning-token";
  await Promise.all([
    write(
      join(packageDir, "bunfig.toml"),
      Bun.TOML.stringify({
        install: {
          cache: false,
          registry: { url: `http://localhost:${port}/`, token },
        },
      }),
    ),
    write(
      packageJson,
      JSON.stringify({
        name: "foo",
        version: "1.0.0",
        dependencies: {
          "innocent": `npm:\\\\localhost:${offRegistry.port}\\pkg@1.0.0`,
        },
      }),
    ),
  ]);

  const { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "pipe",
    stderr: "pipe",
    env,
  });

  const err = await stderr.text();
  await stdout.text();

  // The manifest request must be refused with a clear error (today the name is
  // already refused while resolving, before a URL is built; the URL check stays
  // behind it as a second line of defense)...
  expect(err).toMatch(/invalid dependency name|is not on registry/);
  // ...and no request (carrying the registry Authorization header) may reach
  // a host other than the configured registry.
  expect(received).toEqual([]);
  expect(await exited).not.toBe(0);
});

test.concurrent(
  "registry override from a project .env only keeps the saved token when the host matches and the scheme is not downgraded",
  async () => {
    const { packageDir, packageJson, env } = await setupTest();
    // `bun install` loads the project's `.env` before computing installer
    // options, so a repo-committed `.env` can point BUN_CONFIG_REGISTRY at a
    // different registry host. The token configured for the default registry
    // scope is host-scoped and must only be attached to requests for that host.
    const received: { url: string; authorization: string | null }[] = [];
    using otherRegistry = Bun.serve({
      port: 0,
      fetch(req) {
        received.push({ url: req.url, authorization: req.headers.get("authorization") });
        return new Response("not found", { status: 404 });
      },
    });

    const token = "default-registry-secret-token";

    // Case 1: the .env points the registry at a different host. The manifest
    // request must reach that host without the default registry's token.
    await Promise.all([
      write(
        join(packageDir, "bunfig.toml"),
        Bun.TOML.stringify({
          install: {
            cache: false,
            registry: { url: `http://localhost:${port}/`, token },
          },
        }),
      ),
      write(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "no-deps": "1.0.0",
          },
        }),
      ),
      write(join(packageDir, ".env"), `BUN_CONFIG_REGISTRY=http://127.0.0.1:${otherRegistry.port}/\n`),
    ]);

    {
      const { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "pipe",
        stderr: "pipe",
        env,
      });
      await stderr.text();
      await stdout.text();

      // The .env override must take effect: the manifest request goes to the
      // overridden registry...
      expect(received.length).toBeGreaterThan(0);
      // ...but the token configured for the localhost registry must not be sent
      // to the different host.
      expect(received.filter(r => r.authorization !== null)).toEqual([]);
      // The overridden registry returned 404, so this install fails.
      expect(await exited).not.toBe(0);
    }

    // Case 2: when the override points at the same host the token was
    // configured for, the token is still sent.
    received.length = 0;
    await Promise.all([
      rm(join(packageDir, "bun.lock"), { force: true }),
      rm(join(packageDir, "bun.lockb"), { force: true }),
      write(
        join(packageDir, "bunfig.toml"),
        Bun.TOML.stringify({
          install: {
            cache: false,
            registry: { url: `http://127.0.0.1:${otherRegistry.port}/`, token },
          },
        }),
      ),
      write(join(packageDir, ".env"), `BUN_CONFIG_REGISTRY=http://127.0.0.1:${otherRegistry.port}/\n`),
    ]);

    {
      const { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "pipe",
        stderr: "pipe",
        env,
      });
      await stderr.text();
      await stdout.text();

      expect(received.length).toBeGreaterThan(0);
      expect(received.some(r => r.authorization === `Bearer ${token}`)).toBe(true);
      expect(await exited).not.toBe(0);
    }

    // Case 3: the override points at the same host but downgrades https to
    // http. The token configured for the https registry must not be sent.
    received.length = 0;
    await Promise.all([
      rm(join(packageDir, "bun.lock"), { force: true }),
      rm(join(packageDir, "bun.lockb"), { force: true }),
      write(
        join(packageDir, "bunfig.toml"),
        Bun.TOML.stringify({
          install: {
            cache: false,
            registry: { url: `https://127.0.0.1:${otherRegistry.port}/`, token },
          },
        }),
      ),
      write(join(packageDir, ".env"), `BUN_CONFIG_REGISTRY=http://127.0.0.1:${otherRegistry.port}/\n`),
    ]);

    {
      const { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "pipe",
        stderr: "pipe",
        env,
      });
      await stderr.text();
      await stdout.text();

      expect(received.length).toBeGreaterThan(0);
      expect(received.filter(r => r.authorization !== null)).toEqual([]);
      expect(await exited).not.toBe(0);
    }
  },
);

describe.concurrent("registry/token env var priority", () => {
  // BUN_CONFIG_* takes precedence over NPM_CONFIG_*, which takes precedence
  // over npm_config_*. An empty value falls through to the next candidate.
  async function installAndCaptureAuth(extraEnv: Record<string, string>) {
    const { packageDir, packageJson, env } = await setupTest();
    const received: (string | null)[] = [];
    await using server = Bun.serve({
      port: 0,
      fetch(req) {
        received.push(req.headers.get("authorization"));
        return new Response("not found", { status: 404 });
      },
    });

    await Promise.all([
      write(
        join(packageDir, "bunfig.toml"),
        Bun.TOML.stringify({
          install: {
            cache: false,
            registry: `http://localhost:${server.port}/`,
          },
        }),
      ),
      write(packageJson, JSON.stringify({ name: "foo", version: "1.0.0", dependencies: { "no-deps": "1.0.0" } })),
    ]);

    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env: { ...env, ...extraEnv },
    });
    await Promise.all([stdout.text(), stderr.text(), exited]);
    return received;
  }

  test("BUN_CONFIG_TOKEN wins over NPM_CONFIG_TOKEN and npm_config_token", async () => {
    const received = await installAndCaptureAuth({
      BUN_CONFIG_TOKEN: "from-bun",
      NPM_CONFIG_TOKEN: "from-npm-upper",
      npm_config_token: "from-npm-lower",
    });
    expect(received.length).toBeGreaterThan(0);
    expect(received[0]).toBe("Bearer from-bun");
  });

  test("empty BUN_CONFIG_TOKEN falls through to NPM_CONFIG_TOKEN", async () => {
    // npm_config_token is intentionally omitted: on Windows env vars are
    // case-insensitive, so NPM_CONFIG_TOKEN and npm_config_token are the
    // same key in the child and their relative priority is unobservable.
    const received = await installAndCaptureAuth({
      BUN_CONFIG_TOKEN: "",
      NPM_CONFIG_TOKEN: "from-npm",
    });
    expect(received.length).toBeGreaterThan(0);
    expect(received[0]).toBe("Bearer from-npm");
  });

  test("BUN_CONFIG_REGISTRY wins over NPM_CONFIG_REGISTRY", async () => {
    const { packageDir, packageJson, env } = await setupTest();
    const hits = { preferred: 0, other: 0 };
    await using preferred = Bun.serve({
      port: 0,
      fetch() {
        hits.preferred++;
        return new Response("not found", { status: 404 });
      },
    });
    await using other = Bun.serve({
      port: 0,
      fetch() {
        hits.other++;
        return new Response("not found", { status: 404 });
      },
    });

    await Promise.all([
      write(join(packageDir, "bunfig.toml"), `[install]\ncache = false\n`),
      write(packageJson, JSON.stringify({ name: "foo", version: "1.0.0", dependencies: { "no-deps": "1.0.0" } })),
    ]);

    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...env,
        BUN_CONFIG_REGISTRY: `http://localhost:${preferred.port}/`,
        NPM_CONFIG_REGISTRY: `http://localhost:${other.port}/`,
        npm_config_registry: `http://localhost:${other.port}/`,
      },
    });
    await Promise.all([stdout.text(), stderr.text(), exited]);

    expect(hits).toEqual({ preferred: 1, other: 0 });
  });
});

test.concurrent("npm manifest cache entries with invalid package version records are treated as invalid", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  await write(
    packageJson,
    JSON.stringify({
      name: "foo",
      version: "1.0.0",
      dependencies: {
        "no-deps": "1.0.0",
      },
    }),
  );

  const { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "ignore",
    stderr: "pipe",
    env,
  });
  const [out, err, exitCode] = await Promise.all([stdout.text(), stderr.text(), exited]);
  expect(err).toContain("Saved lockfile");
  expect(out).toContain("+ no-deps@1.0.0");
  expect(exitCode).toBe(0);

  const cacheDir = join(packageDir, ".bun-cache");
  const manifestFile = (await readdirSorted(cacheDir)).find(name => name.endsWith(".npm"));
  expect(manifestFile).toBeString();
  const original = join(cacheDir, manifestFile!);

  const { parseManifest } = npm_manifest_test_helpers;
  expect(parseManifest(original, registryUrl()).versions.length).toBeGreaterThan(0);

  const bytes = new Uint8Array(await file(original).arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const alignUp = (value: number, alignment: number) => Math.ceil(value / alignment) * alignment;
  let pos = alignUp(49 + 16, 8) + 120;
  const readArray = (alignment: number) => {
    const byteLength = Number(view.getBigUint64(pos, true));
    pos += 8;
    if (byteLength === 0) return { start: pos, byteLength: 0 };
    pos = alignUp(pos, alignment);
    const start = pos;
    pos += byteLength;
    return { start, byteLength };
  };
  readArray(1);
  readArray(8);
  readArray(8);
  readArray(8);
  const versionRecords = readArray(8);
  expect(versionRecords.byteLength).toBeGreaterThan(0);
  expect(versionRecords.byteLength % 248).toBe(0);
  expect(versionRecords.start + versionRecords.byteLength).toBeLessThanOrEqual(bytes.byteLength);

  bytes.fill(0xff, versionRecords.start, versionRecords.start + versionRecords.byteLength);
  const corrupted = join(packageDir, "corrupted-manifest.npm");
  await write(corrupted, bytes);

  expect(() => parseManifest(corrupted, registryUrl())).toThrow("manifest is invalid");
});

test.concurrent("npm manifest cache entries are only reused for the package name they were saved for", async () => {
  const { packageDir, packageJson, env } = await setupTest();
  const { parseManifest } = npm_manifest_test_helpers;
  const cacheDir = join(packageDir, ".bun-cache");

  await write(
    packageJson,
    JSON.stringify({
      name: "foo",
      version: "1.0.0",
      dependencies: {
        "basic-1": "1.0.0",
        "no-deps": "1.0.0",
      },
    }),
  );

  {
    await using proc = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "ignore",
      stderr: "pipe",
      env,
    });
    const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(err).toContain("Saved lockfile");
    expect(out).toContain("+ basic-1@1.0.0");
    expect(out).toContain("+ no-deps@1.0.0");
    expect(exitCode).toBe(0);
  }

  const manifestFiles = (await readdirSorted(cacheDir)).filter(name => name.endsWith(".npm"));
  const byName: Record<string, string> = {};
  for (const manifestFile of manifestFiles) {
    const fullPath = join(cacheDir, manifestFile);
    byName[parseManifest(fullPath, registryUrl()).name] = fullPath;
  }
  expect(Object.keys(byName).sort()).toEqual(["basic-1", "no-deps"]);

  copyFileSync(byName["basic-1"], byName["no-deps"]);
  expect(parseManifest(byName["no-deps"], registryUrl()).name).toBe("basic-1");

  await Promise.all([
    rm(join(packageDir, "node_modules"), { recursive: true, force: true }),
    rm(join(packageDir, "bun.lockb"), { force: true }),
    rm(join(packageDir, "bun.lock"), { force: true }),
    write(
      packageJson,
      JSON.stringify({
        name: "foo",
        version: "1.0.0",
        dependencies: {
          "no-deps": "1.0.0",
        },
      }),
    ),
  ]);

  await using proc = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "ignore",
    stderr: "pipe",
    env,
  });
  const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(err).toContain("Saved lockfile");
  expect(out).toContain("+ no-deps@1.0.0");
  expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toEqual({
    name: "no-deps",
    version: "1.0.0",
  });

  const lockfile = parseLockfile(packageDir);
  const npmPackages = (Object.values(lockfile.packages) as any[]).filter(pkg => pkg.resolution.tag === "npm");
  expect(npmPackages.map(pkg => pkg.name)).toEqual(["no-deps"]);
  expect(npmPackages[0].resolution.resolved).toBe(`http://localhost:${port}/no-deps/-/no-deps-1.0.0.tgz`);

  // The rejected entry stays in place until its replacement is renamed over it, which the process waits for before it
  // exits.
  expect(parseManifest(byName["no-deps"], registryUrl()).name).toBe("no-deps");
  expect(exitCode).toBe(0);
});

test.concurrent(
  "a cached manifest whose name hash disagrees with the name installs with the hash of the name",
  async () => {
    const { packageDir, packageJson, env } = await setupTest();
    const { parseManifest } = npm_manifest_test_helpers;
    const cacheDir = join(packageDir, ".bun-cache");
    const lockbPath = join(packageDir, "bun.lockb");

    // bun.lockb stores packages as columns. `name` (8 bytes per package) comes
    // first, then `name_hash` (8 bytes per package). Package 0 is the root.
    const nameHashes = async () => {
      const lockb = Buffer.from(await file(lockbPath).arrayBuffer());
      const count = Number(lockb.readBigUInt64LE(86));
      const start = Number(lockb.readBigUInt64LE(110)) + count * 8;
      return Array.from({ length: count }, (_, i) => lockb.readBigUInt64LE(start + i * 8));
    };

    // The name must be longer than 8 bytes. Shorter names are stored inline and
    // never touch the string buffer.
    await write(
      packageJson,
      JSON.stringify({
        name: "foo",
        version: "1.0.0",
        dependencies: {
          "dep-with-tags": "1.0.0",
        },
      }),
    );

    {
      await using proc = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env,
      });
      const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(err).toContain("Saved lockfile");
      expect(out).toContain("+ dep-with-tags@1.0.0");
      expect(exitCode).toBe(0);
    }

    const hashes = await nameHashes();
    expect(hashes).toHaveLength(2);
    const nameHash = hashes[1];

    const manifestFiles = (await readdirSorted(cacheDir)).filter(name => name.endsWith(".npm"));
    expect(manifestFiles).toHaveLength(1);
    const manifestPath = join(cacheDir, manifestFiles[0]);

    // The package record starts at byte 72 (the 49-byte header and the registry
    // hash and length, aligned to 8). Its name is at byte 32 of the record: a
    // string (8 bytes), then the hash (8 bytes).
    const hashOffset = 72 + 32 + 8;
    const manifest = Buffer.from(await file(manifestPath).arrayBuffer());
    expect(manifest.readBigUInt64LE(hashOffset)).toBe(nameHash);
    manifest.writeBigUInt64LE(nameHash ^ 0xffffn, hashOffset);
    await write(manifestPath, manifest);
    expect(parseManifest(manifestPath, registryUrl()).name).toBe("dep-with-tags");

    await Promise.all([
      rm(join(packageDir, "node_modules"), { recursive: true, force: true }),
      rm(lockbPath, { force: true }),
    ]);

    // The root's dependency had already pooled the name by its bytes, so the
    // size pass reserved nothing for it. The append looked the name up by the
    // cached hash, found nothing, and wrote the name past the reserved bytes:
    // "panic: range end index N out of range for slice of length M".
    await using proc = spawn({
      cmd: [bunExe(), "install", "--prefer-offline"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "ignore",
      stderr: "pipe",
      env,
    });
    const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(err).toContain("Saved lockfile");
    expect(out).toContain("+ dep-with-tags@1.0.0");
    expect(exitCode).toBe(0);

    expect(await nameHashes()).toEqual(hashes);
  },
);

// A manifest cache entry is written to a temporary file in the temporary
// directory and renamed into the cache directory. Every install on the machine
// shares the temporary directory, so the temporary file name has to be unique
// per writer. It used to be the package name hash and the current millisecond:
// two installs that saved the same package in the same millisecond opened one
// file, and the rename of one moved the other's bytes into its cache (an entry
// for the wrong registry) or left it with no entry at all. Linux writes the
// entry with O_TMPFILE and does not use the name.
describe.concurrent("manifest cache temporary files", () => {
  const { parseManifest } = npm_manifest_test_helpers;
  const name = "shared-temp-name";
  const tarballPath = `/${name}-1.0.0.tgz`;
  let tarball: Uint8Array;
  beforeAll(async () => {
    tarball = await new Bun.Archive(
      { "package/package.json": JSON.stringify({ name, version: "1.0.0" }) },
      { compress: "gzip" },
    ).bytes();
  });

  function cacheDirOf(cwd: string) {
    return join(cwd, ".bun-cache");
  }

  async function cacheEntries(cwd: string) {
    return (await readdirSorted(cacheDirOf(cwd))).filter(entry => entry.endsWith(".npm"));
  }

  /**
   * Serves `name` to the project at `cwd`. The manifest response waits for
   * `hold`. The tarball response waits until the manifest's cache entry exists
   * (bun install writes it from a thread pool task it does not wait for before
   * exiting, so this keeps the install alive until the entry is on disk), or
   * gives up after a few seconds so a lost write still ends as a failed assertion.
   */
  function serveRegistry(cwd: string, hold: () => Promise<void> = async () => {}) {
    return Bun.serve({
      port: 0,
      async fetch(request) {
        const { origin, pathname } = new URL(request.url);
        if (pathname === tarballPath) {
          const deadline = Date.now() + 5_000;
          while ((await cacheEntries(cwd)).length === 0 && Date.now() < deadline) await Bun.sleep(10);
          return new Response(tarball);
        }
        if (pathname !== `/${name}`) return new Response("not found", { status: 404 });
        await hold();
        return Response.json({
          name,
          "dist-tags": { latest: "1.0.0" },
          versions: { "1.0.0": { name, version: "1.0.0", dist: { tarball: `${origin}${tarballPath}` } } },
        });
      },
    });
  }

  /** Installs `name` into the project at `cwd`, with its own cache directory, and returns the cache entry it left, by package name. */
  async function installAndReadCache(env: NodeJS.Dict<string>, cwd: string, registryHref: string) {
    const cacheDir = cacheDirOf(cwd);
    mkdirSync(cacheDir, { recursive: true });
    await Promise.all([
      write(join(cwd, "package.json"), JSON.stringify({ name: "app", dependencies: { [name]: "1.0.0" } })),
      write(join(cwd, "bunfig.toml"), `[install]\nregistry = "${registryHref}"\n`),
    ]);
    await using proc = spawn({
      cmd: [bunExe(), "install"],
      cwd,
      stdout: "pipe",
      stdin: "ignore",
      stderr: "pipe",
      env: { ...env, BUN_INSTALL_CACHE_DIR: cacheDir },
    });
    const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(err).not.toContain("error:");
    expect(out).toContain(`+ ${name}@1.0.0`);
    expect(exitCode).toBe(0);

    // parseManifest rejects an entry that was saved for another registry.
    const entries = await cacheEntries(cwd);
    try {
      return {
        entries,
        cached: entries.length === 1 ? parseManifest(join(cacheDir, entries[0]), registryHref).name : undefined,
      };
    } catch (error) {
      return { entries, cached: String(error) };
    }
  }

  test("concurrent installs saving the same manifest keep their own cache entries", async () => {
    const { packageDir, env } = await setupTest();
    const installs = 4;
    for (let round = 0; round < 3; round++) {
      // Every registry holds its manifest response until all of them have been
      // asked, so the installs parse and save the manifest at the same time.
      let asked = 0;
      const { promise: allAsked, resolve: release } = Promise.withResolvers<void>();
      const projects = Array.from({ length: installs }, (_, i) => join(packageDir, `round-${round}-${i}`));
      const registries = projects.map(cwd =>
        serveRegistry(cwd, () => {
          if (++asked === installs) release();
          return allAsked;
        }),
      );
      try {
        const results = await Promise.all(
          projects.map((cwd, i) => installAndReadCache(env, cwd, registries[i].url.href)),
        );
        expect({ round, cached: results.map(result => result.cached) }).toEqual({
          round,
          cached: Array(installs).fill(name),
        });
      } finally {
        for (const server of registries) server.stop(true);
      }
    }
  });

  test("the temporary file is not named after the package and the current millisecond", async () => {
    const { packageDir, env } = await setupTest();
    // A cold install caches the manifest as <hash of name>-<hash of registry url>.npm.
    const first = join(packageDir, "first");
    await using registry = serveRegistry(first);
    const { entries, cached } = await installAndReadCache(env, first, registry.url.href);
    expect(cached).toBe(name);
    const nameHash = entries[0].slice(0, entries[0].indexOf("-"));
    expect(nameHash).toMatch(/^[0-9a-f]{16}$/);

    // Hold the manifest response until a directory sits at the old temporary
    // file name of this package for every millisecond of the next seconds. An
    // install that picks such a name cannot open it (EISDIR) and saves nothing.
    const second = join(packageDir, "second");
    const { promise: trapReady, resolve: trapIsReady } = Promise.withResolvers<void>();
    await using trapped = serveRegistry(second, () => trapReady);
    const installed = installAndReadCache(env, second, trapped.url.href);
    const tmpDir = String(env.BUN_TMPDIR);
    mkdirSync(tmpDir, { recursive: true });
    const start = Date.now() - 100;
    for (let ms = start; ms < Date.now() + 3_000 && ms < start + 10_000; ms++) {
      mkdirSync(join(tmpDir, `${nameHash}.npm-${ms.toString(16).padStart(16, "0")}`));
    }
    trapIsReady();
    expect((await installed).cached).toBe(name);
  });
});

describe("manifest conditional requests", () => {
  type ManifestRequest = {
    accept: string | null;
    authorization: string | null;
    ifNoneMatch: string | null;
    ifModifiedSince: string | null;
    status: number;
  };
  const token = "conditional-request-token";
  const etag = '"no-deps-manifest-v1"';
  const lastModified = "Wed, 21 Oct 2015 07:28:00 GMT";

  /**
   * An install queues the write of a manifest's cache entry before it asks for the tarball, and nothing waits
   * for that write. The registry holds the tarball until the entry is on disk, so the install cannot exit first.
   */
  async function manifestIsCached(validator: string) {
    const cacheDir = join(packageDir, ".bun-cache");
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      for (const name of existsSync(cacheDir) ? readdirSync(cacheDir) : []) {
        if (name.endsWith(".npm") && readFileSync(join(cacheDir, name)).includes(validator)) return;
      }
      await new Promise(resolve => setImmediate(resolve));
    }
  }

  /** `served` is read on every request, so a test can change what the registry serves between installs. */
  function startRegistry(served: { etag?: string; lastModified?: string; versions?: string[]; cacheControl?: string }) {
    const requests: ManifestRequest[] = [];
    const tarballRequests: string[] = [];
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        const { pathname } = new URL(req.url);
        const tarball = pathname.match(/^\/no-deps\/-\/no-deps-(.+)\.tgz$/);
        if (tarball) {
          tarballRequests.push(tarball[1]);
          await manifestIsCached(served.etag ?? served.lastModified ?? "no-deps");
          return new Response(
            file(join(import.meta.dir, "registry", "packages", "no-deps", `no-deps-${tarball[1]}.tgz`)),
          );
        }
        if (pathname !== "/no-deps") {
          return new Response("unexpected", { status: 404 });
        }
        const entry: ManifestRequest = {
          accept: req.headers.get("accept"),
          authorization: req.headers.get("authorization"),
          ifNoneMatch: req.headers.get("if-none-match"),
          ifModifiedSince: req.headers.get("if-modified-since"),
          status: 200,
        };
        requests.push(entry);
        const notModified =
          (served.etag !== undefined && entry.ifNoneMatch === served.etag) ||
          (served.etag === undefined &&
            served.lastModified !== undefined &&
            entry.ifModifiedSince === served.lastModified);
        const headers: Record<string, string> = {};
        if (served.cacheControl !== undefined) headers["Cache-Control"] = served.cacheControl;
        if (notModified) {
          entry.status = 304;
          return new Response(null, { status: 304, headers });
        }
        if (served.etag !== undefined) headers["ETag"] = served.etag;
        if (served.lastModified !== undefined) headers["Last-Modified"] = served.lastModified;
        const versions = served.versions ?? ["1.0.0"];
        return Response.json(
          {
            name: "no-deps",
            "dist-tags": { latest: versions.at(-1) },
            versions: Object.fromEntries(
              versions.map(version => [
                version,
                {
                  name: "no-deps",
                  version,
                  dist: { tarball: `http://localhost:${server.port}/no-deps/-/no-deps-${version}.tgz` },
                },
              ]),
            ),
          },
          { headers },
        );
      },
    });
    return { server, requests, tarballRequests };
  }

  let registryPort = 0;
  let packageDir: string;
  let packageJson: string;
  let env: NodeJS.Dict<string>;
  async function setup(serverPort: number) {
    ({ packageDir, packageJson, env } = await setupTest());
    registryPort = serverPort;
    await Promise.all([
      write(
        join(packageDir, "bunfig.toml"),
        Bun.TOML.stringify({
          install: {
            cache: join(packageDir, ".bun-cache"),
            registry: { url: `http://localhost:${registryPort}/`, token },
          },
        }),
      ),
      write(packageJson, JSON.stringify({ name: "foo", dependencies: { "no-deps": "^1.0.0" } })),
    ]);
  }

  /** Without a lockfile, the next install has to resolve no-deps again (from the manifest cache or the registry). */
  async function clean() {
    await Promise.all([
      rm(join(packageDir, "node_modules"), { recursive: true, force: true }),
      rm(join(packageDir, "bun.lock"), { force: true }),
      rm(join(packageDir, "bun.lockb"), { force: true }),
    ]);
  }

  /** Runs `bun install` from scratch and checks that it installed `no-deps@${version}`. */
  async function install(version: string, ...args: string[]) {
    await clean();
    await using proc = spawn({
      cmd: [bunExe(), "install", ...args],
      cwd: packageDir,
      stdout: "pipe",
      stderr: "pipe",
      env,
    });
    const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(err).not.toContain("error:");
    expect(out).toContain(`+ no-deps@${version}`);
    expect(exitCode).toBe(0);
    expect(await file(join(packageDir, "node_modules", "no-deps", "package.json")).json()).toStrictEqual({
      name: "no-deps",
      version,
    });
    const npmPackages = (Object.values(parseLockfile(packageDir).packages) as any[]).filter(
      pkg => pkg.resolution.tag === "npm",
    );
    expect(npmPackages.map(pkg => [pkg.name, pkg.resolution.resolved])).toStrictEqual([
      ["no-deps", `http://localhost:${registryPort}/no-deps/-/no-deps-${version}.tgz`],
    ]);
  }

  const accept = "application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*";
  const authorization = `Bearer ${token}`;

  test("If-None-Match is sent from the cached etag and a 304 reuses the cached manifest", async () => {
    const { server, requests, tarballRequests } = startRegistry({ etag, lastModified });
    using _ = server;
    await setup(server.port);

    await install("1.0.0");
    await install("1.0.0", "--force");
    expect(requests).toStrictEqual([
      { accept, authorization, ifNoneMatch: null, ifModifiedSince: null, status: 200 },
      { accept, authorization, ifNoneMatch: etag, ifModifiedSince: null, status: 304 },
    ]);
    expect(tarballRequests).toStrictEqual(["1.0.0"]);

    // Whether or not the --force install got to rewrite the cache entry before it
    // exited (nothing waits for that write), a fresh manifest is on disk.
    await install("1.0.0");
    expect(requests).toHaveLength(2);
    expect(tarballRequests).toStrictEqual(["1.0.0"]);
  });

  test("a changed etag returns 200 and the new manifest and etag are cached", async () => {
    const served = { etag, versions: ["1.0.0"] };
    const { server, requests, tarballRequests } = startRegistry(served);
    using _ = server;
    await setup(server.port);

    await install("1.0.0");

    // The registry's manifest changes because a version was published. Installing it
    // downloads a tarball, which arrives once the cache entry is rewritten.
    served.versions.push("1.0.1");
    served.etag = '"no-deps-manifest-v2"';
    await install("1.0.1", "--force");
    await install("1.0.1", "--force");
    expect(requests).toStrictEqual([
      { accept, authorization, ifNoneMatch: null, ifModifiedSince: null, status: 200 },
      { accept, authorization, ifNoneMatch: etag, ifModifiedSince: null, status: 200 },
      { accept, authorization, ifNoneMatch: '"no-deps-manifest-v2"', ifModifiedSince: null, status: 304 },
    ]);
    expect(tarballRequests).toStrictEqual(["1.0.0", "1.0.1"]);
  });

  test("If-Modified-Since is sent when the registry only provided Last-Modified", async () => {
    const { server, requests, tarballRequests } = startRegistry({ lastModified });
    using _ = server;
    await setup(server.port);

    await install("1.0.0");
    await install("1.0.0", "--force");
    expect(requests).toStrictEqual([
      { accept, authorization, ifNoneMatch: null, ifModifiedSince: null, status: 200 },
      { accept, authorization, ifNoneMatch: null, ifModifiedSince: lastModified, status: 304 },
    ]);
    expect(tarballRequests).toStrictEqual(["1.0.0"]);
  });

  test("no validators means every --force install refetches unconditionally", async () => {
    const { server, requests } = startRegistry({});
    using _ = server;
    await setup(server.port);

    await install("1.0.0");
    await install("1.0.0", "--force");
    expect(requests).toStrictEqual([
      { accept, authorization, ifNoneMatch: null, ifModifiedSince: null, status: 200 },
      { accept, authorization, ifNoneMatch: null, ifModifiedSince: null, status: 200 },
    ]);
  });

  test.each(["no-cache", "no-store", "max-age=0", "private, No-Cache, max-age=600", "max-age=600, max-age=0"])(
    "Cache-Control: %s makes every install ask whether the cached manifest still holds",
    async cacheControl => {
      const { server, requests, tarballRequests } = startRegistry({ etag, cacheControl });
      using _ = server;
      await setup(server.port);

      await install("1.0.0");
      await install("1.0.0");
      await install("1.0.0");
      expect(requests.map(request => [request.ifNoneMatch, request.status])).toStrictEqual([
        [null, 200],
        [etag, 304],
        [etag, 304],
      ]);
      expect(tarballRequests).toStrictEqual(["1.0.0"]);
    },
  );

  // registry.npmjs.org sends the first. Verdaccio sends only an ETag.
  test.each(["public, max-age=300", "max-age=31536000, immutable", "public", "(absent)"])(
    "Cache-Control: %s lets the next install use the cached manifest",
    async cacheControl => {
      const { server, requests } = startRegistry({
        etag,
        cacheControl: cacheControl === "(absent)" ? undefined : cacheControl,
      });
      using _ = server;
      await setup(server.port);

      await install("1.0.0");
      await install("1.0.0");
      expect(requests).toHaveLength(1);
    },
  );

  test("a version published to a registry that sends no-cache can be installed immediately", async () => {
    const served = { etag, cacheControl: "no-cache", versions: ["1.0.0"] };
    const { server, requests } = startRegistry(served);
    using _ = server;
    await setup(server.port);

    await install("1.0.0");
    served.versions.push("1.0.1");
    served.etag = '"no-deps-manifest-v2"';
    await install("1.0.1");
    expect(requests.map(request => request.status)).toStrictEqual([200, 200]);
  });

  // Debug builds take the time that a cached manifest's age is measured at from the environment.
  describe.skipIf(!isDebug)("max-age", () => {
    const installAfter = (seconds: number) => {
      env = { ...env, BUN_CONFIG_MANIFEST_CACHE_CONTROL_TIMESTAMP: String(Math.floor(Date.now() / 1000) + seconds) };
      return install("1.0.0");
    };

    test.each([
      ["max-age=60", 5, 120],
      ["max-age=31536000", 200, 400],
    ])("%s: the cached manifest is used after %d seconds and checked after %d", async (cacheControl, early, late) => {
      const { server, requests } = startRegistry({ etag, cacheControl });
      using _ = server;
      await setup(server.port);

      await install("1.0.0");
      await installAfter(early);
      expect(requests).toHaveLength(1);
      await installAfter(late);
      expect(requests.map(request => request.status)).toStrictEqual([200, 304]);
    });
  });

  function cachedManifestPath() {
    const cacheDir = join(packageDir, ".bun-cache");
    const names = readdirSync(cacheDir).filter(name => name.endsWith(".npm"));
    expect(names).toHaveLength(1);
    return join(cacheDir, names[0]);
  }
  // In a cache entry: the record of the package, and in it the time at which the entry expires.
  const packageRecord = 72;
  const expiry = packageRecord + 24;

  test.each([3600, 365 * 24 * 3600])(
    "a cached manifest that expires %d seconds from now, as a clock that stood ahead leaves it, is checked",
    async ahead => {
      const served = { etag, versions: ["1.0.0"] };
      const { server, requests } = startRegistry(served);
      using _ = server;
      await setup(server.port);
      await install("1.0.0");

      const manifestPath = cachedManifestPath();
      const manifest = readFileSync(manifestPath);
      const now = Math.floor(Date.now() / 1000);
      expect(manifest.readUInt32LE(expiry)).toBeWithin(now, now + 301);
      manifest.writeUInt32LE(now + ahead, expiry);
      await write(manifestPath, manifest);

      served.versions.push("1.0.1");
      served.etag = '"no-deps-manifest-v2"';
      await install("1.0.1");
      expect(requests.map(request => [request.ifNoneMatch, request.status])).toStrictEqual([
        [null, 200],
        [etag, 200],
      ]);
    },
  );

  test("a cached manifest in which an offset or a length leaves its array is fetched again", async () => {
    const { server, requests } = startRegistry({ etag });
    using _ = server;
    await setup(server.port);
    await install("1.0.0");

    const manifestPath = cachedManifestPath();
    const whole = readFileSync(manifestPath);
    // Arrays follow the package record, each behind its length in bytes. The fifth has 248 bytes for each version.
    let versionRecord = 0;
    let end = packageRecord + 120;
    for (const alignment of [1, 8, 8, 8, 8]) {
      const byteLength = Number(whole.readBigUInt64LE(end));
      versionRecord = byteLength === 0 ? end + 8 : Math.ceil((end + 8) / alignment) * alignment;
      end = versionRecord + byteLength;
    }
    expect(end - versionRecord).toBe(248);

    const outside = 0x10000;
    for (const [what, at, value] of [
      ["offset of the etag", packageRecord + 8, outside],
      ["offset of the versions of the releases", packageRecord + 48, outside],
      ["offset of the records of the releases", packageRecord + 56, outside],
      ["number of the records of the releases", packageRecord + 60, 0],
      ["offset of the names of the dist-tags", packageRecord + 80, outside],
      ["offset of the versions of the dist-tags", packageRecord + 88, outside],
      ["offset of the names of the dependencies", versionRecord + 68, outside],
      ["number of the names of the dependencies", versionRecord + 72, outside],
      ["offset of the ranges of the dependencies", versionRecord + 76, outside],
      ["number of the ranges of the dependencies", versionRecord + 80, outside],
      ["offset of the names of the optional dependencies", versionRecord + 84, outside],
      ["offset of the names of the peer dependencies", versionRecord + 100, outside],
      ["offset of the bundled dependencies", versionRecord + 132, outside],
    ] as const) {
      const damaged = Buffer.from(whole);
      damaged.writeUInt32LE(value, at);
      await write(manifestPath, damaged);
      requests.length = 0;
      await install("1.0.0");

      const written = readFileSync(manifestPath);
      whole.copy(written, expiry, expiry, expiry + 4);
      expect({
        what,
        requests: requests.map(request => [request.ifNoneMatch, request.status]),
        isWholeAgain: written.equals(whole),
      }).toEqual({ what, requests: [[null, 200]], isWholeAgain: true });
    }
  });

  // The 304 makes the install rewrite the cache entry from a thread pool task that nothing
  // waits for, so the install can exit at any point of the rewrite. On Linux the rewrite used
  // to unlink the entry and link the new file in its place, so an install exiting in between
  // deleted the entry, and another install reading the cache in between missed it. The poll
  // below is that other reader. Linux only: the other platforms rename the new file into place.
  test.skipIf(!isLinux)("rewriting a cached manifest never leaves the cache without the entry", async () => {
    const { server, requests } = startRegistry({ etag });
    using _ = server;
    await setup(server.port);
    await install("1.0.0");

    const cacheDir = join(packageDir, ".bun-cache");
    const manifestFiles = (await readdirSorted(cacheDir)).filter(name => name.endsWith(".npm"));
    expect(manifestFiles).toHaveLength(1);
    const manifestPath = join(cacheDir, manifestFiles[0]);

    const forcedInstalls = 10;
    for (let i = 0; i < forcedInstalls; i++) {
      await clean();
      await using proc = spawn({
        cmd: [bunExe(), "install", "--force"],
        cwd: packageDir,
        stdout: "pipe",
        stderr: "pipe",
        env,
      });
      let running = true;
      const exited = proc.exited.finally(() => {
        running = false;
      });
      let timesMissing = 0;
      while (running) {
        for (let poll = 0; poll < 512; poll++) {
          if (!existsSync(manifestPath)) timesMissing++;
        }
        // Gives the event loop a turn to notice the exit between batches of polls.
        await new Promise(resolve => setImmediate(resolve));
      }
      const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), exited]);
      expect(err).not.toContain("error:");
      expect(out).toContain("+ no-deps@1.0.0");
      expect(exitCode).toBe(0);
      expect({ install: i, timesMissing, presentAfterExit: existsSync(manifestPath) }).toStrictEqual({
        install: i,
        timesMissing: 0,
        presentAfterExit: true,
      });
    }
    expect(requests).toStrictEqual([
      { accept, authorization, ifNoneMatch: null, ifModifiedSince: null, status: 200 },
      ...Array.from({ length: forcedInstalls }, () => ({
        accept,
        authorization,
        ifNoneMatch: etag,
        ifModifiedSince: null,
        status: 304,
      })),
    ]);
  });
});

describe.concurrent("--dry-run lists the packages that the install puts in node_modules", () => {
  test.each([
    {
      cmd: ["install"],
      dependencies: { "has-peer": "1.0.0", "one-dep": "1.0.0", "no-deps": "1.0.1" },
      listed: [" has-peer@1.0.0", " no-deps@1.0.1", " one-dep@1.0.0", " peer-no-deps@1.0.1"],
    },
    { cmd: ["add", "has-peer@1.0.0"], dependencies: {}, listed: [" peer-no-deps@1.0.1", "installed has-peer@1.0.0"] },
  ])("bun $cmd", async ({ cmd, dependencies, listed }) => {
    const { packageDir, packageJson, env } = await setupTest();
    await write(
      packageJson,
      JSON.stringify({ name: "foo", dependencies, optionalDependencies: { "native-foo-x64": "1.0.0" } }),
    );

    const run = async (...flags: string[]) => {
      await using proc = spawn({
        cmd: [bunExe(), ...cmd, ...flags],
        cwd: packageDir,
        stdout: "pipe",
        stderr: "pipe",
        env,
      });
      const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(err).not.toContain("error:");
      expect(exitCode).toBe(0);
      return out.split("\n");
    };

    const lines = await run("--dry-run");
    expect(lines.filter(line => /^( |installed )/.test(line)).sort()).toEqual(listed);
    expect(existsSync(join(packageDir, "node_modules"))).toBeFalse();

    await run();
    expect((await readdirSorted(join(packageDir, "node_modules"))).filter(name => !name.startsWith("."))).toEqual(
      listed.map(line => line.slice(line.lastIndexOf(" ") + 1, line.indexOf("@"))).sort(),
    );
  });
});
