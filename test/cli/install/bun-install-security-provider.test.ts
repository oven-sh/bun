import { bunEnv, bunExe, githubTarball, isWindows, runBunInstall, tempDir } from "harness";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  createTestContext,
  destroyTestContext,
  dummyAfterAll,
  dummyBeforeAll,
  dummyRegistryForContext,
  setContextHandler,
  type TestContext,
} from "./dummy.registry.js";

beforeAll(dummyBeforeAll);
afterAll(dummyAfterAll);

function test(
  name: string,
  options: {
    testTimeout?: number;
    scanner: Bun.Security.Scanner["scan"] | string;
    fails?: boolean;
    expect?: (std: { out: string; err: string; ctx: TestContext }) => void | Promise<void>;
    expectedExitCode?: number;
    bunfigScanner?: string | false;
    packages?: string[];
    scannerFile?: string;
    packageJson?: object | ((ctx: TestContext) => object);
    files?: Record<string, string | Blob>;
    customRegistry?: (urls: string[], ctx: TestContext) => any;
    concurrent?: boolean;
  },
) {
  const itFn = options.concurrent === false ? it : it.concurrent;
  itFn(
    name,
    async () => {
      const ctx = await createTestContext();
      try {
        const urls: string[] = [];
        setContextHandler(
          ctx,
          options.customRegistry ? options.customRegistry(urls, ctx) : dummyRegistryForContext(ctx, urls),
        );

        const write = (path: string, content: string | Blob | object) =>
          Bun.write(
            join(ctx.package_dir, path),
            typeof content === "string" || content instanceof Blob ? content : JSON.stringify(content),
          );

        for (const [path, content] of Object.entries(options.files ?? {})) {
          await write(path, content);
        }

        const scannerPath = options.scannerFile || "./scanner.ts";
        if (typeof options.scanner === "string") {
          await write(scannerPath, options.scanner);
        } else {
          const s = `export const scanner = {
  version: "1",
  scan: ${options.scanner.toString()},
};`;
          await write(scannerPath, s);
        }

        const bunfig = await Bun.file(join(ctx.package_dir, "bunfig.toml")).text();
        if (options.bunfigScanner !== false) {
          const scannerPath = options.bunfigScanner ?? "./scanner.ts";
          await write("./bunfig.toml", `${bunfig}\n[install.security]\nscanner = "${scannerPath}"`);
        }

        await write(
          "package.json",
          (typeof options.packageJson === "function" ? options.packageJson(ctx) : options.packageJson) ?? {
            name: "my-app",
            version: "1.0.0",
            dependencies: {},
          },
        );

        const expectedExitCode = options.expectedExitCode ?? (options.fails ? 1 : 0);
        const packages = options.packages ?? ["bar"];

        const { out, err } = await runBunInstall(bunEnv, ctx.package_dir, {
          packages,
          allowErrors: true,
          allowWarnings: false,
          savesLockfile: false,
          expectedExitCode,
        });

        if (options.fails) {
          expect(out).toContain("Installation aborted due to fatal security advisories");
        }

        await options.expect?.({ out, err, ctx });
      } finally {
        destroyTestContext(ctx);
      }
    },
    {
      // Default raised from 5_000 because tests now run concurrently; per-test
      // wall time is higher under CPU contention even though total time drops.
      timeout: options.testTimeout ?? 30_000,
    },
  );
}

test("basic", {
  fails: true,
  scanner: async ({ packages }) => [
    {
      package: packages[0].name,
      description: "Advisory 1 description",
      level: "fatal",
      url: "https://example.com/advisory-1",
    },
  ],
  expect: ({ out }) => {
    expect(out).toContain("Advisory 1 description");
    expect(out).toContain("https://example.com/advisory-1");
  },
});

test("the scanner process gets --use-openssl-ca", {
  packages: ["bar", "--use-openssl-ca"],
  scanner: `import { getCACertificates, rootCertificates } from "node:tls";
export const scanner = {
  version: "1",
  scan: async () => {
    console.log("trusts the bundled roots:", getCACertificates("default").includes(rootCertificates[0]));
    return [];
  },
};`,
  expect: ({ out }) => {
    expect(out).toContain("trusts the bundled roots: false");
  },
});

test("shows progress message when scanner takes more than 1 second", {
  scanner: async () => {
    // Product boundary is `duration >= 1000` (security_scanner.rs); 1250ms
    // crosses it with margin without burning 2s of wall clock per lane.
    await Bun.sleep(1250);
    return [];
  },
  expect: async ({ err }) => {
    expect(err).toMatch(/\[\.\/scanner\.ts\] Scanning \d+ packages? took \d+ms/);
  },
});

test("expect output to contain the advisory", {
  fails: true,
  scanner: async ({ packages }) => [
    {
      package: packages[0].name,
      description: "Advisory 1 description",
      level: "fatal",
      url: "https://example.com/advisory-1",
    },
  ],
  expect: ({ out }) => {
    expect(out).toContain("Advisory 1 description");
  },
});

test("stdout contains all input package metadata", {
  fails: false,
  scanner: async ({ packages }) => {
    console.log(JSON.stringify(packages));
    return [];
  },
  expect: ({ out, ctx }) => {
    expect(out).toContain('\"version\":\"0.0.2\"');
    expect(out).toContain('\"name\":\"bar\"');
    expect(out).toContain('\"requestedRange\":\"^0.0.2\"');
    expect(out).toContain(`\"tarball\":\"${ctx.registry_url}bar-0.0.2.tgz\"`);
  },
});

describe("Security Scanner Edge Cases", () => {
  test("scanner module not found", {
    scanner: "dummy", // We need a scanner but will override the path
    bunfigScanner: "./non-existent-scanner.ts",
    expectedExitCode: 1,
    expect: ({ err }) => {
      expect(err).toContain(
        "Security scanner './non-existent-scanner.ts' is configured in bunfig.toml but the file could not be found.\n  Please check that the file exists and the path is correct.",
      );
    },
  });

  test("scanner module throws during import", {
    scanner: `throw new Error("Module failed to load");`,
    expectedExitCode: 1,
    expect: ({ err }) => {
      expect(err).toContain("Security scanner failed: Module failed to load");
    },
  });

  test("scanner missing version field", {
    scanner: `export const scanner = {
      scan: async () => []
    };`,
    expectedExitCode: 1,
    expect: ({ err }) => {
      expect(err).toContain("with a version property");
    },
  });

  test("scanner wrong version", {
    scanner: `export const scanner = {
      version: "2",
      scan: async () => []
    };`,
    expectedExitCode: 1,
    expect: ({ err }) => {
      expect(err).toContain("Security scanner must be version 1");
    },
  });

  test("scanner missing scan", {
    scanner: `export const scanner = {
      version: "1"
    };`,
    expectedExitCode: 1,
    expect: ({ err }) => {
      expect(err).toContain("scanner.scan is not a function");
    },
  });

  test("scanner scan not a function", {
    scanner: `export const scanner = {
      version: "1",
      scan: "not a function"
    };`,
    expectedExitCode: 1,
    expect: ({ err }) => {
      expect(err).toContain("scanner.scan is not a function");
    },
  });
});

// Invalid return value tests
describe("Invalid Return Values", () => {
  test("scanner returns non-array", {
    scanner: async () => "not an array" as any,
    expectedExitCode: 1,
    expect: ({ err }) => {
      expect(err).toContain("Security scanner must return an array of advisories");
    },
  });

  test("scanner returns null", {
    scanner: async () => null as any,
    expectedExitCode: 1,
    expect: ({ err }) => {
      expect(err).toContain("Security scanner must return an array of advisories");
    },
  });

  test("scanner returns undefined", {
    scanner: async () => undefined as any,
    expectedExitCode: 1,
    expect: ({ err }) => {
      expect(err).toContain("Security scanner must return an array of advisories");
    },
  });

  test("scanner throws exception", {
    scanner: async () => {
      throw new Error("Scanner failed");
    },
    expectedExitCode: 1,
    expect: ({ err }) => {
      expect(err).toContain("Scanner failed");
    },
  });

  test("scanner returns non-object in array", {
    scanner: async () => ["not an object"] as any,
    expectedExitCode: 1,
    expect: ({ err }) => {
      expect(err).toContain("Security advisory at index 0 must be an object");
    },
  });
});

// Invalid advisory format tests
describe("Invalid Advisory Formats", () => {
  test("advisory missing package field", {
    scanner: async () => [
      {
        description: "Missing package field",
        level: "fatal",
        url: "https://example.com",
      } as any,
    ],
    expectedExitCode: 1,
    expect: ({ err }) => {
      expect(err).toContain("Security advisory at index 0 missing required 'package' field");
    },
  });

  test("advisory package field not string", {
    scanner: async () => [
      {
        package: 123,
        description: "Package is number",
        level: "fatal",
        url: "https://example.com",
      } as any,
    ],
    expectedExitCode: 1,
    expect: ({ err }) => {
      expect(err).toContain("Security advisory at index 0 'package' field must be a string");
    },
  });

  test("advisory package field empty string", {
    scanner: async () => [
      {
        package: "",
        description: "Empty package name",
        level: "fatal",
        url: "https://example.com",
      },
    ],
    expectedExitCode: 1,
    expect: ({ err }) => {
      expect(err).toContain("Security advisory at index 0 'package' field cannot be empty");
    },
  });

  test("advisory missing description field", {
    scanner: async () => [
      {
        package: "bar",
        // description field is completely missing
        level: "fatal",
        url: "https://example.com",
      } as any,
    ],
    fails: true,
    expect: ({ out }) => {
      // When field is missing, it's treated as null and installation proceeds
      expect(out).toContain("bar");
      expect(out).toContain("https://example.com");
    },
  });

  test("advisory with null description field", {
    scanner: async () => [
      {
        package: "bar",
        description: null,
        level: "fatal",
        url: "https://example.com",
      },
    ],
    fails: true,
    expect: ({ out }) => {
      // Should not print null description
      expect(out).not.toContain("null");
      expect(out).toContain("https://example.com");
    },
  });

  test("advisory with empty string description", {
    scanner: async () => [
      {
        package: "bar",
        description: "",
        level: "fatal",
        url: "https://example.com",
      },
    ],
    fails: true,
    expect: ({ out }) => {
      // Should not print empty description
      expect(out).toContain("bar");
      expect(out).toContain("https://example.com");
    },
  });

  test("advisory description field not string or null", {
    scanner: async () => [
      {
        package: "bar",
        description: { text: "object description" },
        level: "fatal",
        url: "https://example.com",
      } as any,
    ],
    expectedExitCode: 1,
    expect: ({ err }) => {
      expect(err).toContain("Security advisory at index 0 'description' field must be a string or null");
    },
  });

  test("advisory missing url field", {
    scanner: async () => [
      {
        package: "bar",
        description: "Test advisory",
        // url field is completely missing
        level: "fatal",
      } as any,
    ],
    fails: true,
    expect: ({ out }) => {
      // When field is missing, it's treated as null and installation proceeds
      expect(out).toContain("Test advisory");
      expect(out).toContain("bar");
    },
  });

  test("advisory with null url field", {
    scanner: async () => [
      {
        package: "bar",
        description: "Test advisory",
        level: "fatal",
        url: null,
      },
    ],
    fails: true,
    expect: ({ out }) => {
      expect(out).toContain("Test advisory");
      // Should not print a URL line when url is null
      expect(out).not.toContain("https://");
      expect(out).not.toContain("http://");
    },
  });

  test("advisory with empty string url", {
    scanner: async () => [
      {
        package: "bar",
        description: "Has empty URL",
        level: "fatal",
        url: "",
      },
    ],
    fails: true,
    expect: ({ out }) => {
      expect(out).toContain("Has empty URL");
      // Should not print empty URL line at all
      expect(out).toContain("bar");
    },
  });

  test("advisory missing level field", {
    scanner: async () => [
      {
        package: "bar",
        description: "Missing level",
        url: "https://example.com",
      } as any,
    ],
    expectedExitCode: 1,
    expect: ({ err }) => {
      expect(err).toContain("Security advisory at index 0 missing required 'level' field");
    },
  });

  test("advisory url field not string or null", {
    scanner: async () => [
      {
        package: "bar",
        description: "URL is boolean",
        level: "fatal",
        url: true,
      } as any,
    ],
    expectedExitCode: 1,
    expect: ({ err }) => {
      expect(err).toContain("Security advisory at index 0 'url' field must be a string or null");
    },
  });

  test("advisory invalid level", {
    scanner: async () => [
      {
        package: "bar",
        description: "Invalid level",
        level: "critical",
        url: "https://example.com",
      } as any,
    ],
    expectedExitCode: 1,
    expect: ({ err }) => {
      expect(err).toContain("Security advisory at index 0 'level' field must be 'fatal' or 'warn'");
    },
  });

  test("advisory level not string", {
    scanner: async () => [
      {
        package: "bar",
        description: "Level is number",
        level: 1,
        url: "https://example.com",
      } as any,
    ],
    expectedExitCode: 1,
    expect: ({ err }) => {
      expect(err).toContain("Security advisory at index 0 'level' field must be a string");
    },
  });

  test("second advisory invalid", {
    scanner: async () => [
      {
        package: "bar",
        description: "Valid advisory",
        level: "warn",
        url: "https://example.com/1",
      },
      {
        package: "baz",
        description: 123, // not a string or null
        level: "fatal",
        url: "https://example.com/2",
      } as any,
    ],
    expectedExitCode: 1,
    expect: ({ err }) => {
      expect(err).toContain("Security advisory at index 1 'description' field must be a string or null");
    },
  });
});

describe("Process Behavior", () => {
  test("scanner process exits early", {
    scanner: `
      console.log("Starting...");
      process.exit(42);
    `,
    expectedExitCode: 1,
    expect: ({ err }) => {
      expect(err).toContain("Security scanner exited with code 42 without sending data");
    },
  });
});

describe("Large Data Handling", () => {
  test("scanner returns many advisories", {
    scanner: async ({ packages }) => {
      const advisories: any[] = [];

      for (let i = 0; i < 1000; i++) {
        advisories.push({
          package: packages[0].name,
          description: `Advisory ${i} description with a very long text that might cause buffer issues`,
          level: i % 10 === 0 ? "fatal" : "warn",
          url: `https://example.com/advisory-${i}`,
        });
      }

      return advisories;
    },
    fails: true,
    expect: ({ out }) => {
      expect(out).toContain("Advisory 0 description");
      expect(out).toContain("Advisory 99 description");
      expect(out).toContain("Advisory 999 description");
    },
  });

  test("scanner with very large response", {
    scanner: async ({ packages }) => {
      const longString = Buffer.alloc(10000, 65).toString(); // 10k of 'A's
      return [
        {
          package: packages[0].name,
          description: longString,
          level: "fatal",
          url: "https://example.com",
        },
      ];
    },
    fails: true,
    expect: ({ out }) => {
      expect(out).toContain("AAAA");
    },
  });
});

describe("Multiple Package Scanning", () => {
  test("multiple packages scanned", {
    packages: ["bar", "qux"],
    scanner: async ({ packages }) => {
      return packages.map(pkg => ({
        package: pkg.name,
        description: `Security issue in ${pkg.name}`,
        level: "fatal",
        url: `https://example.com/${pkg.name}`,
      }));
    },
    fails: true,
    expect: ({ out }) => {
      expect(out).toContain("Security issue in bar");
      expect(out).toContain("Security issue in qux");
    },
  });
});

describe("Edge Cases", () => {
  test("advisory with both null description and url", {
    scanner: async ({ packages }) => [
      {
        package: packages[0].name,
        description: null,
        level: "fatal",
        url: null,
      },
    ],
    fails: true,
    expect: ({ out }) => {
      // Should show the package name and level but not null values
      expect(out).toContain("bar");
      expect(out).not.toContain("null");
    },
  });

  test("empty advisories array", {
    scanner: async () => [],
    expectedExitCode: 0,
    expect: ({ out }) => {
      expect(out).toContain("installed bar@");
      expect(out).not.toContain("advisory");
    },
  });

  test("special characters in advisory", {
    scanner: async ({ packages }) => [
      {
        package: packages[0].name,
        description: "Advisory with \"quotes\" and 'single quotes' and \n newlines \t tabs",
        level: "fatal",
        url: "https://example.com/path?param=value&other=123#hash",
      },
    ],
    fails: true,
    expect: ({ out }) => {
      expect(out).toContain("quotes");
      expect(out).toContain("single quotes");
    },
  });

  test("unicode in advisory fields", {
    scanner: async ({ packages }) => [
      {
        package: packages[0].name,
        description: "Security issue with emoji 🔒 and unicode ñ é ü",
        level: "fatal",
        url: "https://example.com/unicode",
      },
    ],
    fails: true,
    expect: ({ out }) => {
      expect(out).toContain("🔒");
      expect(out).toContain("ñ é ü");
    },
  });

  test("advisory without level field", {
    scanner: async ({ packages }) => [
      {
        package: packages[0].name,
        description: "No level specified",
        url: "https://example.com",
      } as any,
    ],
    expectedExitCode: 1,
    expect: ({ err }) => {
      expect(err).toContain("Security advisory at index 0 missing required 'level' field");
    },
  });

  test("null values in level field", {
    scanner: async ({ packages }) => [
      {
        package: packages[0].name,
        description: "Advisory with null level",
        level: null as any,
        url: "https://example.com",
      },
    ],
    expectedExitCode: 1,
    expect: ({ err }) => {
      expect(err).toContain("Security advisory at index 0 'level' field must be a string");
    },
  });
});

describe("Package Resolution", () => {
  test("scanner with version ranges", {
    scanner: async ({ packages }) => {
      console.log("Version ranges:");
      for (const pkg of packages) {
        console.log(`- ${pkg.name}: ${pkg.requestedRange} resolved to ${pkg.version}`);
      }
      return [];
    },
    packages: ["bar@~0.0.1", "qux@>=0.0.1 <1.0.0"],
    expectedExitCode: 0,
    expect: ({ out }) => {
      expect(out).toContain("bar: ~0.0.1 resolved to");
      expect(out).toContain("qux: >=0.0.1 <1.0.0 resolved to");
    },
  });

  test("scanner with latest tags", {
    scanner: async ({ packages }) => {
      for (const pkg of packages) {
        if (pkg.requestedRange === "latest" || pkg.requestedRange === "*") {
          console.log(`Latest tag: ${pkg.name}@${pkg.requestedRange} -> ${pkg.version}`);
        }
      }
      return [];
    },
    packages: ["bar@latest", "qux@*"],
    expectedExitCode: 0,
    expect: ({ out }) => {
      expect(out).toContain("Latest tag:");
    },
  });

  function scannedPackages(out: string): Bun.Security.Package[] {
    const line = out.split("\n").find(l => l.startsWith("PACKAGES:"));
    expect(line).toBeDefined();
    return JSON.parse(line!.slice("PACKAGES:".length)).sort((a: Bun.Security.Package, b: Bun.Security.Package) =>
      a.name.localeCompare(b.name),
    );
  }

  test("scanner receives packages resolved from folders and tarballs", {
    scanner: async ({ packages }) => {
      console.log("PACKAGES:" + JSON.stringify(packages));
      return [];
    },
    files: {
      "mypkg/package.json": JSON.stringify({ name: "mypkg", version: "1.2.3" }),
      "bar-0.0.2.tgz": Bun.file(join(import.meta.dir, "bar-0.0.2.tgz")),
    },
    packageJson: ctx => ({
      name: "my-app",
      version: "1.0.0",
      dependencies: {
        bar: "./bar-0.0.2.tgz",
        baz: `${ctx.registry_url}baz-0.0.3.tgz`,
        mypkg: "file:./mypkg",
      },
    }),
    packages: [],
    expectedExitCode: 0,
    expect: ({ out, ctx }) => {
      expect(scannedPackages(out)).toEqual([
        {
          name: "bar",
          version: "./bar-0.0.2.tgz",
          requestedRange: "./bar-0.0.2.tgz",
          tarball: "./bar-0.0.2.tgz",
        },
        {
          name: "baz",
          version: `${ctx.registry_url}baz-0.0.3.tgz`,
          requestedRange: `${ctx.registry_url}baz-0.0.3.tgz`,
          tarball: `${ctx.registry_url}baz-0.0.3.tgz`,
        },
        {
          name: "mypkg",
          version: "file:mypkg",
          requestedRange: "file:./mypkg",
          tarball: "",
        },
      ]);
    },
  });

  test("scanner receives a local tarball added on the command line", {
    scanner: async ({ packages }) => {
      console.log("PACKAGES:" + JSON.stringify(packages));
      return [];
    },
    files: {
      "bar-0.0.2.tgz": Bun.file(join(import.meta.dir, "bar-0.0.2.tgz")),
    },
    packages: ["./bar-0.0.2.tgz"],
    expectedExitCode: 0,
    expect: ({ out }) => {
      expect(scannedPackages(out)).toEqual([
        {
          name: "bar",
          version: "./bar-0.0.2.tgz",
          requestedRange: "./bar-0.0.2.tgz",
          tarball: "./bar-0.0.2.tgz",
        },
      ]);
    },
  });

  test("scanner receives a tarball that a registry package depends on", {
    scanner: async ({ packages }) => {
      console.log("PACKAGES:" + JSON.stringify(packages));
      return [];
    },
    customRegistry: (urls, ctx) =>
      dummyRegistryForContext(ctx, urls, {
        "0.0.2": { dependencies: { baz: `${ctx.registry_url}baz-0.0.3.tgz` } },
      }),
    packages: ["bar"],
    expectedExitCode: 0,
    expect: ({ out, ctx }) => {
      expect(scannedPackages(out)).toEqual([
        {
          name: "bar",
          version: "0.0.2",
          requestedRange: "^0.0.2",
          tarball: `${ctx.registry_url}bar-0.0.2.tgz`,
        },
        {
          name: "baz",
          version: `${ctx.registry_url}baz-0.0.3.tgz`,
          requestedRange: `${ctx.registry_url}baz-0.0.3.tgz`,
          tarball: `${ctx.registry_url}baz-0.0.3.tgz`,
        },
      ]);
    },
  });

  test("fatal advisory for a folder dependency stops the install", {
    scanner: async ({ packages }) =>
      packages
        .filter(pkg => pkg.version.startsWith("file:"))
        .map(pkg => ({
          package: pkg.name,
          description: `Folder dependency ${pkg.name} is not allowed`,
          level: "fatal",
          url: null,
        })),
    files: {
      "mypkg/package.json": JSON.stringify({ name: "mypkg", version: "1.2.3" }),
    },
    packageJson: {
      name: "my-app",
      version: "1.0.0",
      dependencies: {
        mypkg: "file:./mypkg",
      },
    },
    packages: [],
    fails: true,
    expect: ({ out }) => {
      expect(out).toContain("Folder dependency mypkg is not allowed");
    },
  });
});

describe("Dependencies that do not come from a registry", () => {
  // Trusted, so that its postinstall runs whenever the install continues.
  const depFiles = {
    "package.json": JSON.stringify({
      name: "dep",
      version: "1.0.0",
      scripts: { postinstall: "echo ran > ran.txt" },
    }),
  };

  let server: Bun.Server<undefined>;
  let origin: string;
  let depTarball: Uint8Array;
  let gitFixture: ReturnType<typeof tempDir>;
  let gitUrl: string;
  let gitCommit: string;

  beforeAll(async () => {
    depTarball = await new Bun.Archive(
      Object.fromEntries(Object.entries(depFiles).map(([path, contents]) => [`package/${path}`, contents])),
      { compress: "gzip" },
    ).bytes();
    const repoTarball = await githubTarball("user-repo-abc1234", depFiles);
    server = Bun.serve({
      port: 0,
      fetch(req) {
        const { pathname } = new URL(req.url);
        if (pathname === "/dep.tgz") return new Response(depTarball);
        if (pathname === "/repos/user/repo/tarball/main") return new Response(repoTarball);
        return new Response("Not Found", { status: 404 });
      },
    });
    origin = `localhost:${server.port}`;

    gitFixture = tempDir("scanner-git-repo", depFiles);
    const git = async (...args: string[]) => {
      await using proc = Bun.spawn({
        cmd: ["git", ...args],
        cwd: String(gitFixture),
        env: {
          ...bunEnv,
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_AUTHOR_NAME: "Test",
          GIT_AUTHOR_EMAIL: "test@example.com",
          GIT_COMMITTER_NAME: "Test",
          GIT_COMMITTER_EMAIL: "test@example.com",
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      if (exitCode !== 0) throw new Error(`git ${args.join(" ")} failed:\n${stderr}`);
      return stdout.trim();
    };
    await git("init", "--quiet", "--initial-branch=main");
    await git("add", ".");
    await git("commit", "--quiet", "--no-gpg-sign", "-m", "init");
    gitCommit = await git("rev-parse", "HEAD");
    gitUrl = `git+${pathToFileURL(String(gitFixture))}`;
  });

  afterAll(() => {
    server.stop(true);
    gitFixture[Symbol.dispose]();
  });

  type Source = { specifier: string } & Omit<Bun.Security.Package, "name">;
  const sources: Record<string, () => Source> = {
    "file: folder": () => ({
      specifier: "file:./dep",
      requestedRange: "file:./dep",
      version: "file:dep",
      tarball: "",
    }),
    "link: folder": () => ({
      specifier: "link:dep",
      requestedRange: "link:dep",
      version: "link:dep",
      tarball: "",
    }),
    "link: path": () => ({
      specifier: "link:./dep",
      requestedRange: "link:./dep",
      version: "link:./dep",
      tarball: "",
    }),
    "local tarball": () => ({
      specifier: "./dep.tgz",
      requestedRange: "./dep.tgz",
      version: "./dep.tgz",
      tarball: "./dep.tgz",
    }),
    "remote tarball": () => ({
      specifier: `http://${origin}/dep.tgz`,
      requestedRange: `http://${origin}/dep.tgz`,
      version: `http://${origin}/dep.tgz`,
      tarball: `http://${origin}/dep.tgz`,
    }),
    "remote tarball with credentials in its URL": () => ({
      specifier: `http://user:s3cret@${origin}/dep.tgz?token=s3cret`,
      requestedRange: `http://${origin}/dep.tgz`,
      version: `http://${origin}/dep.tgz`,
      tarball: `http://${origin}/dep.tgz`,
    }),
    "github": () => ({
      specifier: "github:user/repo#main",
      requestedRange: "github:user/repo#main",
      version: "github:user/repo#abc1234",
      tarball: `http://${origin}/repos/user/repo/tarball/abc1234`,
    }),
    "git": () => ({
      specifier: `${gitUrl}#main`,
      requestedRange: `${gitUrl}#main`,
      version: `${gitUrl}#${gitCommit}`,
      tarball: "",
    }),
  };

  async function install(source: Source, linker: "hoisted" | "isolated", level: "fatal" | "none") {
    const dir = tempDir("scanner-sources", {
      "package.json": JSON.stringify({
        name: "my-app",
        version: "1.0.0",
        dependencies: { dep: source.specifier },
        trustedDependencies: ["dep"],
      }),
      "bunfig.toml": `[install]\nlinker = "${linker}"\n\n[install.security]\nscanner = "./scanner.ts"\n`,
      "scanner.ts": `export const scanner = {
  version: "1",
  scan: async ({ packages }) => {
    console.log("PACKAGES:" + JSON.stringify(packages));
    return ${level === "fatal"} ? packages.map(pkg => ({ package: pkg.name, level: "fatal", description: null, url: null })) : [];
  },
};`,
      dep: depFiles,
    });
    await Bun.write(join(String(dir), "dep.tgz"), depTarball);

    const env = {
      ...bunEnv,
      GITHUB_API_URL: `http://${origin}`,
      BUN_INSTALL_CACHE_DIR: join(String(dir), ".cache"),
      BUN_INSTALL_GLOBAL_DIR: join(String(dir), ".global"),
    };
    const run = async (cmd: string[], cwd: string) => {
      await using proc = Bun.spawn({ cmd, cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
      const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { out, err, exitCode };
    };
    if (source.specifier === "link:dep") {
      expect(await run([bunExe(), "link"], join(String(dir), "dep"))).toMatchObject({ exitCode: 0 });
    }
    const { out, err, exitCode } = await run([bunExe(), "install"], String(dir));
    const line = out.split("\n").find(l => l.startsWith("PACKAGES:"));
    expect(line, err).toBeDefined();
    return { dir, out, exitCode, packages: JSON.parse(line!.slice("PACKAGES:".length)) };
  }

  describe.each(Object.keys(sources))("%s", name => {
    it.concurrent("is passed to the scanner", async () => {
      const { specifier, ...expected } = sources[name]();
      const result = await install(sources[name](), "hoisted", "none");
      using dir = result.dir;
      expect(result.packages).toEqual([{ name: "dep", ...expected }]);
      expect(existsSync(join(String(dir), "node_modules", "dep", "ran.txt"))).toBe(true);
      expect(result.exitCode).toBe(0);
    });

    it.concurrent.each(["hoisted", "isolated"] as const)(
      "is neither installed nor allowed to run its postinstall after a fatal advisory (%s)",
      async linker => {
        const result = await install(sources[name](), linker, "fatal");
        using dir = result.dir;
        expect(result.out).toContain("Installation aborted due to fatal security advisories");
        expect(existsSync(join(String(dir), "node_modules", "dep"))).toBe(false);
        expect(existsSync(join(String(dir), "dep", "ran.txt"))).toBe(false);
        expect(result.exitCode).toBe(1);
      },
    );
  });
});

describe("Large payload via ipc pipe", () => {
  // The >1MB payload threshold is reached via long tarball URLs (a padded path:
  // the scanner does not get the query string) rather than many packages. Each package still costs a manifest
  // fetch + tarball fetch + extract, so fewer packages keeps this test fast on
  // Windows aarch64 while the IPC pipe still round-trips >1MB of JSON.
  //
  // 400 packages x ~3KB tarball URL = ~1.25MB; the scanner returns a fatal
  // advisory after validating the payload so the subsequent node_modules link
  // step (which is not under test here) is skipped.
  const PKG_COUNT = 400;
  const URL_PAD = Buffer.alloc(3000, "p").toString();
  const pkgName = (i: number) => `test-pkg-${i}`;

  let barTarballBytes: Uint8Array;

  beforeAll(async () => {
    barTarballBytes = await Bun.file(`${import.meta.dir}/bar-0.0.2.tgz`).bytes();
  });

  test("handles packages JSON larger than max arg length (>1MB)", {
    testTimeout: 60_000,
    scanner: async ({ packages }) => {
      const jsonSize = JSON.stringify(packages).length;
      console.log(`Received JSON payload of ${jsonSize} bytes from ${packages.length} packages`);

      if (jsonSize < 1024 * 1024) {
        throw new Error(`Expected JSON payload to exceed 1MB, got ${jsonSize} bytes`);
      }

      if (packages.length === 0) {
        throw new Error("Expected to receive packages");
      }

      // Abort the install after the IPC payload has been validated; linking
      // hundreds of packages into node_modules is not what is under test here.
      return [{ package: packages[0].name, description: "abort after IPC payload check", level: "fatal", url: null }];
    },

    packageJson: (() => {
      const dependencies: Record<string, string> = {};

      for (let i = 0; i < PKG_COUNT; i++) {
        dependencies[pkgName(i)] = "0.0.2";
      }
      return {
        name: "my-app",
        version: "1.0.0",
        dependencies,
      };
    })(),
    packages: [],
    fails: true,
    customRegistry: (_urls, ctx) => {
      return async (request: Request) => {
        const url = request.url.replaceAll("%2f", "/");
        expect(request.method).toBe("GET");
        if (new URL(url).pathname.endsWith(".tgz")) {
          return new Response(barTarballBytes);
        }
        expect(request.headers.get("accept")).toBe(
          "application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*",
        );
        expect(request.headers.get("npm-auth-type")).toBe(null);
        expect(await request.text()).toBe("");
        const name = new URL(url).pathname.replace(`/${ctx.id}/`, "");
        return new Response(
          JSON.stringify({
            name,
            versions: {
              "0.0.2": {
                name,
                version: "0.0.2",
                dist: { tarball: `${ctx.registry_url}${URL_PAD}/${name}-0.0.2.tgz` },
              },
            },
            "dist-tags": { latest: "0.0.2" },
          }),
        );
      };
    },
    expect: ({ out }) => {
      const match = out.match(/Received JSON payload of (\d+) bytes from (\d+) packages/);
      expect(match).not.toBeNull();
      const bytes = parseInt(match![1], 10);
      const count = parseInt(match![2], 10);
      expect(bytes).toBeGreaterThan(1024 * 1024);
      expect(count).toBe(PKG_COUNT);
      expect(out).toContain("abort after IPC payload check");
    },
  });
});

describe("every command that installs runs the scanner", () => {
  const scanner = `export const scanner = {
  version: "1",
  scan: async ({ packages }) => {
    console.log("SCANNED", [...new Set(packages.map(p => p.name))].sort().join(" "));
    return packages
      .filter(p => p.name === "boba")
      .map(p => ({ package: p.name, level: "fatal", description: "not this one", url: null }));
  },
};`;

  /** The result of `bun ...args` in a project whose lockfile has `boba` and whose node_modules does not. */
  async function run(args: string[], prepare?: (bun: (...args: string[]) => Promise<unknown>, dir: string) => unknown) {
    const ctx = await createTestContext();
    try {
      const dir = ctx.package_dir;
      // `bar` accepts any baz. Its baz 0.0.3 stays in the lockfile next to the project's 0.0.5, until `bun dedupe`
      // merges them.
      const versions: Record<string, Record<string, object>> = {
        bar: { "0.0.2": { dependencies: { baz: ">=0.0.3" } } },
        boba: { "0.0.2": {} },
        baz: { "0.0.3": {} },
      };
      setContextHandler(ctx, async request => {
        const path = new URL(request.url).pathname.replace(`/${ctx.id}/`, "");
        if (path.endsWith(".tgz")) return new Response(Bun.file(join(import.meta.dir, path)));
        const entries = Object.entries(versions[path]).map(([version, rest]) => [
          version,
          { name: path, version, dist: { tarball: `${ctx.registry_url}${path}-${version}.tgz` }, ...rest },
        ]);
        return Response.json({
          name: path,
          versions: Object.fromEntries(entries),
          "dist-tags": { latest: entries.at(-1)![0] },
        });
      });
      const bun = async (...args: string[]) => {
        await using proc = Bun.spawn({
          cmd: [bunExe(), ...args],
          cwd: args[0] === "link" && args.length === 1 ? join(dir, "linked") : dir,
          env: { ...bunEnv, BUN_INSTALL: join(dir, ".bun") },
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        return { stdout, stderr, exitCode };
      };
      const install = async (dependencies: object) => {
        await Bun.write(join(dir, "package.json"), JSON.stringify({ name: "my-app", version: "1.0.0", dependencies }));
        expect(await bun("install")).toMatchObject({ exitCode: 0 });
      };

      await install({ bar: "0.0.2", boba: "0.0.2" });
      versions.baz["0.0.5"] = {};
      await install({ bar: "0.0.2", boba: "0.0.2", baz: "0.0.5" });
      await prepare?.(bun, dir);
      rmSync(join(dir, "node_modules", "boba"), { recursive: true, force: true });
      await Bun.write(join(dir, "scanner.ts"), scanner);
      const bunfig = await Bun.file(join(dir, "bunfig.toml")).text();
      await Bun.write(join(dir, "bunfig.toml"), `${bunfig}\n[install.security]\nscanner = "./scanner.ts"\n`);

      const { stdout, exitCode } = await bun(...args);
      return {
        scanned: stdout.match(/^SCANNED (.*)$/m)?.[1],
        aborted: stdout.includes("Installation aborted due to fatal security advisories"),
        installed: existsSync(join(dir, "node_modules", "boba")),
        exitCode,
      };
    } finally {
      destroyTestContext(ctx);
    }
  }

  const stopped = { scanned: "bar baz boba", aborted: true, installed: false, exitCode: 1 };
  // Several installs each, all at the same time, like in the tests above.
  const timeout = 30_000;

  it.concurrent.each(["install", "dedupe", "patch bar", "remove baz", "update"])(
    "bun %s",
    async command => {
      expect(await run(command.split(" "))).toEqual(stopped);
    },
    timeout,
  );

  it.concurrent(
    "bun patch --commit",
    async () => {
      const result = await run(["patch", "--commit", "node_modules/bar"], async (bun, dir) => {
        expect(await bun("patch", "bar")).toMatchObject({ exitCode: 0 });
        await Bun.write(join(dir, "node_modules", "bar", "added.js"), "");
      });
      expect(result).toEqual(stopped);
    },
    timeout,
  );

  it.concurrent(
    "bun link <package>",
    async () => {
      const result = await run(["link", "linked"], async (bun, dir) => {
        await Bun.write(join(dir, "linked", "package.json"), JSON.stringify({ name: "linked", version: "1.0.0" }));
        expect(await bun("link")).toMatchObject({ exitCode: 0 });
      });
      expect(result).toEqual({ ...stopped, scanned: expect.stringContaining("bar baz boba") });
    },
    timeout,
  );

  describe.each([
    ["add baz@0.0.3", "baz"],
    ["install baz@0.0.3", "baz"],
    ["update bar", "bar baz"],
  ])("bun %s", (command, named) => {
    it.concurrent.each(["node_modules", "bun.lockb"])(
      "sends every package without %s",
      async missing => {
        const result = await run(command.split(" "), (_, dir) => rmSync(join(dir, missing), { recursive: true }));
        expect(result).toEqual(stopped);
      },
      timeout,
    );

    it.concurrent(
      "sends every package with the lockfile of another package manager",
      async () => {
        const result = await run(command.split(" "), async (_, dir) => {
          const { registry } = Bun.TOML.parse(await Bun.file(join(dir, "bunfig.toml")).text()).install;
          const entry = (name: string, version: string, rest = {}) => ({
            [`node_modules/${name}`]: { version, resolved: `${registry}${name}-${version}.tgz`, ...rest },
          });
          rmSync(join(dir, "bun.lockb"));
          await Bun.write(
            join(dir, "package-lock.json"),
            JSON.stringify({
              name: "my-app",
              version: "1.0.0",
              lockfileVersion: 3,
              requires: true,
              packages: {
                "": await Bun.file(join(dir, "package.json")).json(),
                ...entry("bar", "0.0.2", { dependencies: { baz: ">=0.0.3" } }),
                ...entry("baz", "0.0.5"),
                ...entry("boba", "0.0.2"),
              },
            }),
          );
        });
        expect(result).toEqual(stopped);
      },
      timeout,
    );

    it.concurrent(
      "sends what it names with both",
      async () => {
        expect(await run(command.split(" "))).toMatchObject({ scanned: named });
      },
      timeout,
    );
  });

  it.concurrent.each(["install", "dedupe"])(
    "not bun %s --dry-run, which installs nothing",
    async command => {
      expect(await run([command, "--dry-run"])).toEqual({
        scanned: undefined,
        aborted: false,
        installed: false,
        exitCode: 0,
      });
    },
    timeout,
  );
});

describe.concurrent("where the scanner is looked up", () => {
  const scannerOf = (owner: string) =>
    `export const scanner = { version: "1", scan: async () => (console.log("SCANNER OF", ${JSON.stringify(owner)}), []) };`;
  const bunfig = (scanner: string) => Bun.TOML.stringify({ install: { security: { scanner } } });

  /** Runs `bun install` in `project`. The user's own bunfig is `home/.bunfig.toml`. */
  async function install(files: Record<string, string>, ...flags: string[]) {
    using dir = tempDir("scanner-lookup", {
      "home/.keep": "",
      "project/package.json": JSON.stringify({ name: "app", version: "1.0.0", dependencies: { dep: "file:./dep" } }),
      "project/dep/package.json": JSON.stringify({ name: "dep", version: "1.0.0" }),
      ...files,
    });
    const home = join(String(dir), "home");
    await using proc = Bun.spawn({
      cmd: [bunExe(), "install", ...flags],
      cwd: join(String(dir), "project"),
      env: { ...bunEnv, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { ran: stdout.match(/^SCANNER OF (.*)$/m)?.[1] ?? stderr, exitCode };
  }

  it("a relative path in the project's bunfig.toml starts at the project", async () => {
    const files = { "project/bunfig.toml": bunfig("./s.ts"), "project/s.ts": scannerOf("the project") };
    expect(await install(files)).toEqual({ ran: "the project", exitCode: 0 });
  });

  it("a relative path in the user's bunfig starts at that file", async () => {
    const files = {
      "home/.bunfig.toml": bunfig("./s.ts"),
      "home/s.ts": scannerOf("the user"),
      "project/s.ts": scannerOf("the project"),
    };
    expect(await install(files)).toEqual({ ran: "the user", exitCode: 0 });
  });

  it("a trailing slash in the user's bunfig means the directory", async () => {
    const files = {
      "home/.bunfig.toml": bunfig("./s/"),
      "home/s/index.ts": scannerOf("the directory"),
      "home/s.ts": scannerOf("the file"),
    };
    expect(await install(files)).toEqual({ ran: "the directory", exitCode: 0 });
  });

  it("a relative path in a --config file starts at that file", async () => {
    const files = {
      "ci/bunfig.toml": bunfig("./s.ts"),
      "ci/s.ts": scannerOf("ci"),
      "project/s.ts": scannerOf("the project"),
    };
    expect(await install(files, "--config=../ci/bunfig.toml")).toEqual({ ran: "ci", exitCode: 0 });
  });

  it("a package name in the user's bunfig is a package of the project", async () => {
    const files = {
      "home/.bunfig.toml": bunfig("a-scanner"),
      "project/node_modules/a-scanner/package.json": JSON.stringify({ name: "a-scanner", version: "1.0.0" }),
      "project/node_modules/a-scanner/index.js": scannerOf("a-scanner"),
    };
    expect(await install(files)).toEqual({ ran: "a-scanner", exitCode: 0 });
  });

  it("a relative path with a backslash in the user's bunfig starts at that file", async () => {
    const files = {
      "home/.bunfig.toml": bunfig(".\\s.ts"),
      "home/s.ts": scannerOf("the user"),
      "project/node_modules/s.ts": scannerOf("the project"),
    };
    expect(await install(files)).toEqual({ ran: "the user", exitCode: 0 });
  });

  it.each(["project/bunfig.toml", "home/.bunfig.toml"])("a data: URL with a backslash in %s", async file => {
    const files = { [file]: bunfig("data:text/javascript," + scannerOf("a\\b")) };
    expect(await install(files)).toEqual({ ran: "a\\b", exitCode: 0 });
  });

  it.skipIf(isWindows)("a file with a quote in its name", async () => {
    const files = { "project/bunfig.toml": bunfig('./s"q.ts'), 'project/s"q.ts': scannerOf("the project") };
    expect(await install(files)).toEqual({ ran: "the project", exitCode: 0 });
  });
});

// The question shares its terminal with the shell that started `bun install`. The shell reads next, and gets
// what the answer leaves. Not on Windows: a `Bun.Terminal` has no termios there, and ConPTY redraws the output
// that this test matches.
describe.skipIf(isWindows).concurrent("the question after a warning takes one line of the terminal", () => {
  const scanner = `export const scanner = {
  version: "1",
  scan: async ({ packages }) => packages.map(p => ({ package: p.name, level: "warn", description: "a warning", url: null })),
};`;
  const shell = `
    const { exitCode } = Bun.spawnSync({ cmd: [process.execPath, "install"], stdio: ["inherit", "inherit", "inherit"] });
    console.log("EXIT=" + exitCode + ";");
    const next = Buffer.alloc(64);
    const length = require("fs").readSync(0, next);
    console.log("NEXT=" + JSON.stringify(next.toString("latin1", 0, length)) + ";");`;
  const ICRNL = 0x100;

  /** `enter` is what the terminal hands over for the Enter key. */
  async function answer(keys: string, enter: "\n" | "\r\n" | "\r") {
    using dir = tempDir("scanner-question", {
      "package.json": JSON.stringify({ name: "app", version: "1.0.0", dependencies: { dep: "file:./dep" } }),
      "dep/package.json": JSON.stringify({ name: "dep", version: "1.0.0" }),
      "bunfig.toml": Bun.TOML.stringify({ install: { security: { scanner: "./scanner.ts" } } }),
      "scanner.ts": scanner,
    });
    const decoder = new TextDecoder();
    let output = "";
    let step = 0;
    const done = Promise.withResolvers<void>();
    await using terminal = new Bun.Terminal({
      data(terminal, chunk) {
        output += decoder.decode(chunk, { stream: true });
        if (step === 0 && output.includes("Continue anyway? [y/N] ")) {
          step = 1;
          terminal.write(keys + enter);
        }
        if (step === 1 && output.includes("EXIT=")) {
          step = 2;
          terminal.write("shell\n");
        }
        if (/NEXT=.*;/.test(output)) done.resolve();
      },
      exit: () => done.resolve(),
    });
    // A terminal in line mode turns CR into LF. Without that it is like a Windows console, where a line ends with CR LF.
    if (enter === "\r\n") terminal.inputFlags &= ~ICRNL;
    if (enter === "\r") terminal.setRawMode(true);
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", shell], cwd: String(dir), env: bunEnv, terminal });
    await done.promise;
    await proc.exited;
    return {
      exitCode: Number(output.match(/EXIT=(\d+);/)?.[1]),
      next: JSON.parse(output.match(/NEXT=(.*);/)?.[1] ?? "null"),
      continued: output.includes("Continuing with installation..."),
    };
  }

  const yes = { exitCode: 0, next: "shell\n", continued: true };
  const no = { exitCode: 1, next: "shell\n", continued: false };
  const answers = [
    ["y", yes],
    ["Y", yes],
    ["", no],
    ["n", no],
    ["yes", no],
    ["nope", no],
  ] as const;

  describe.each([
    ["line mode", "\n"],
    ["line mode with CR LF", "\r\n"],
    ["raw mode", "\r"],
  ] as const)("in %s", (_, enter) => {
    it.each(answers)("%j and Enter", async (keys, expected) => {
      expect(await answer(keys, enter)).toEqual(expected);
    });
  });
});
