import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";

describe("hosted-git-info boundary conditions", () => {
  async function install(files: Record<string, string>, env: Record<string, string> = {}) {
    using dir = tempDir("hosted-git-info-boundary", files);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "install"],
      cwd: String(dir),
      env: { ...bunEnv, BUN_INSTALL_CACHE_DIR: join(String(dir), ".cache"), ...env },
      stderr: "pipe",
      stdout: "ignore",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    return { stderr, exitCode };
  }

  // A `#` directly after `github.com/` made the parser subtract from index 0: https://github.com/oven-sh/bun/pull/24561
  // bun downloads this URL as a tarball, as written. Only a proxy can keep that request away from github.com.
  test.concurrent("handle git with pound", async () => {
    const requests: string[] = [];
    await using proxy = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request) {
        requests.push(`${request.method} ${request.url}`);
        return new Response(null, { status: 404 });
      },
    });
    const url = `http://127.0.0.1:${proxy.port}`;

    const { stderr, exitCode } = await install(
      { "package.json": JSON.stringify({ name: "test", dependencies: { dependency: "https://github.com/#" } }) },
      { http_proxy: url, HTTP_PROXY: url, https_proxy: url, HTTPS_PROXY: url, no_proxy: "", NO_PROXY: "" },
    );

    expect(stderr).toContain("error: ProxyConnectFailed (404) downloading tarball dependency@https://github.com/#");
    expect(requests).toEqual(["CONNECT github.com:443"]);
    expect(exitCode).toBe(1);
  });

  // A shortcut with nothing after the colon parses to an empty user, project and committish.
  // The expected output is what a release build prints for these specs.
  describe("shortcut with nothing after the colon", () => {
    // No package has one of these names, so the overrides apply to nothing and the install is empty.
    test.concurrent("override values of all five providers", async () => {
      const { stderr, exitCode } = await install({
        "package.json": JSON.stringify({
          name: "app",
          version: "1.0.0",
          overrides: { a: "github:", b: "gitlab:", c: "bitbucket:", d: "gist:", e: "sourcehut:" },
        }),
      });

      expect(stderr).toContain("No packages! Deleted empty lockfile");
      expect(exitCode).toBe(0);
    });

    test.concurrent("override value github: that bun.lock also has", async () => {
      const { stderr, exitCode } = await install({
        "package.json": JSON.stringify({ name: "app", version: "1.0.0", overrides: { zz: "github:" } }),
        "bun.lock": JSON.stringify({
          lockfileVersion: 1,
          workspaces: { "": { name: "app" } },
          overrides: { zz: "github:" },
          packages: {},
        }),
      });

      // bun prints "failed to parse lockfile" and "Ignoring lockfile" when it cannot load bun.lock.
      expect(stderr.split(/\r?\n/).filter(line => line.includes("lockfile"))).toEqual([
        "No packages! Deleted empty lockfile",
      ]);
      expect(exitCode).toBe(0);
    });

    test.concurrent("resolutions value github:", async () => {
      const { stderr, exitCode } = await install({
        "package.json": JSON.stringify({ name: "app", version: "1.0.0", resolutions: { zz: "github:" } }),
      });

      expect(stderr).toContain("No packages! Deleted empty lockfile");
      expect(exitCode).toBe(0);
    });

    test.concurrent("version range github: in an override key", async () => {
      const { stderr, exitCode } = await install({
        "package.json": JSON.stringify({ name: "app", version: "1.0.0", overrides: { "zz@github:": "1.0.0" } }),
      });

      expect(stderr).toContain('warn: Invalid version range "github:" for "zz"');
      expect(stderr).toContain("No packages! Deleted empty lockfile");
      expect(exitCode).toBe(0);
    });

    test.concurrent("dependency github:", async () => {
      const requests: string[] = [];
      await using server = Bun.serve({
        port: 0,
        fetch(req) {
          requests.push(new URL(req.url).pathname);
          return new Response("Not Found", { status: 404 });
        },
      });

      const { stderr, exitCode } = await install(
        { "package.json": JSON.stringify({ name: "app", version: "1.0.0", dependencies: { zz: "github:" } }) },
        { GITHUB_API_URL: `http://localhost:${server.port}` },
      );

      expect(stderr).toContain(`error: GET http://localhost:${server.port}/repos//tarball/ - 404`);
      expect(requests).toEqual(["/repos//tarball/"]);
      expect(exitCode).toBe(1);
    });
  });
});
