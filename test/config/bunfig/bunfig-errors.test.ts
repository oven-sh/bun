import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, bunRun, isWindows, tempDir } from "harness";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

describe.concurrent("bunfig.toml type-mismatch error messages", () => {
  const cases: [config: string, expected: string][] = [
    [`smol = "yes"`, "expected boolean but received string"],
    [`logLevel = 3`, "expected string but received number"],
    [`telemetry = "no"`, "expected boolean but received string"],
    [`define = 3`, "expected object but received number"],
    [`[serve]\nport = "abc"`, "expected number but received string"],
  ];

  test.each(cases)("%s -> %s", async (config, expected) => {
    using dir = tempDir("bunfig-type-mismatch", {
      "bunfig.toml": config + "\n",
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", "1"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    const errorLine = stderr.split("\n").find(l => l.startsWith("error:")) ?? stderr;
    expect(errorLine).toBe(`error: ${expected}`);
    expect(stderr).not.toMatch(/\be_(string|boolean|number|object|array|null)\b/);
    expect(stdout).toBe("");
    expect(exitCode).not.toBe(0);
  });
});

describe.concurrent("bunfig.toml invalid-value error messages name every accepted value", () => {
  const settings: { key: string; accepted: string[]; rejected: string[]; error: string }[] = [
    {
      key: "prefer",
      accepted: [`"online"`, `"offline"`, `"latest"`],
      rejected: [`"bogus"`],
      error: `error: Invalid prefer setting, must be "online", "offline" or "latest"`,
    },
    {
      key: "auto",
      accepted: [`true`, `false`, `"auto"`, `"force"`, `"fallback"`, `"disable"`],
      // A string that is not a setting and a value of another type take different paths.
      rejected: [`"bogus"`, `5`],
      error: `error: Invalid auto install setting, must be true, false, "auto", "force", "fallback" or "disable"`,
    },
  ];

  async function runWithInstallSetting(key: string, value: string) {
    using dir = tempDir("bunfig-invalid-value", { "bunfig.toml": `[install]\n${key} = ${value}\n` });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", "console.log('ran')"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, error: stderr.split("\n").find(line => line.startsWith("error:")), exitCode };
  }

  const rejectedCases = settings.flatMap(setting => setting.rejected.map(value => ({ ...setting, value })));
  test.each(rejectedCases)("install.$key = $value", async ({ key, value, accepted, error }) => {
    const result = await runWithInstallSetting(key, value);
    expect(result).toEqual({ stdout: "", error, exitCode: 1 });
    // Each value that the next test shows bun accepts is in the message.
    expect(accepted.filter(name => !result.error!.includes(name))).toEqual([]);
  });

  const acceptedCases = settings.flatMap(({ key, accepted }) => accepted.map(value => [key, value]));
  test.each(acceptedCases)("install.%s = %s is accepted", async (key, value) => {
    expect(await runWithInstallSetting(key, value)).toEqual({ stdout: "ran\n", error: undefined, exitCode: 0 });
  });
});

// bun builds every config path in a stack buffer of MAX_PATH_BYTES (the platform's
// PATH_MAX, see bun_core), so the longest path it can hold is MAX_PATH_BYTES - 1
// bytes plus the NUL terminator. Paths that do not fit used to overflow the buffer
// (a panic at startup); they must be treated like any other unreadable config.
//
// On Windows the buffer is ~96 KiB, longer than any path, argument or environment
// variable the OS accepts, so the overflow cannot be reached there.
describe.concurrent.skipIf(isWindows)("config paths that do not fit in a path buffer", () => {
  const MAX_PATH_BYTES = process.platform === "linux" || process.platform === "android" ? 4096 : 1024;
  // A TOML syntax error: every command fails to load it, and the error names the
  // path the config was loaded from.
  const INVALID_BUNFIG = "[install\n";
  const SEGMENT = Buffer.alloc(200, "d").toString();

  /** An absolute path below `root` whose UTF-8 encoding is exactly `length` bytes long. */
  function pathOfLength(root: string, length: number): string {
    let path = root;
    // Leave room for the final component, which has to stay under NAME_MAX (255).
    while (length - Buffer.byteLength(path) > 256) path = join(path, SEGMENT);
    path = join(path, Buffer.alloc(length - Buffer.byteLength(path) - 1, "L").toString());
    expect(Buffer.byteLength(path)).toBe(length);
    return path;
  }

  /** Writes an invalid config at `configPath` and returns it. */
  function invalidConfigAt(configPath: string): string {
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(configPath, INVALID_BUNFIG);
    return configPath;
  }

  async function runBun(args: string[], cwd: string, env: Record<string, string | undefined> = {}) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...args],
      env: { ...bunEnv, ...env },
      cwd,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  type Result = Awaited<ReturnType<typeof runBun>>;

  function expectLoadedFrom({ stdout, stderr, exitCode }: Result, configPath: string) {
    expect(stderr).toContain(`at ${configPath}:`);
    expect(stderr).toContain("failed to load bunfig");
    expect(stdout).toBe("");
    expect(exitCode).toBe(1);
  }

  function expectNameTooLong({ stdout, stderr, exitCode }: Result, configArg: string) {
    expect(stderr.replaceAll(configArg, "<config>")).toBe(
      'ENAMETOOLONG: <config>: File name too long (open())\nwhile reading config "<config>"\n',
    );
    expect(stdout).toBe("");
    expect(exitCode).toBe(1);
  }

  describe("bunfig.toml auto-loaded from the working directory", () => {
    const PRINT_CWD_BYTES = "console.log(Buffer.byteLength(process.cwd()))";

    test("is loaded when its path is exactly MAX_PATH_BYTES - 1 bytes", async () => {
      using dir = tempDir("bunfig-long-cwd", {});
      const cwd = pathOfLength(String(dir), MAX_PATH_BYTES - "/bunfig.toml".length - 1);
      const config = invalidConfigAt(join(cwd, "bunfig.toml"));
      expect(Buffer.byteLength(config)).toBe(MAX_PATH_BYTES - 1);

      expectLoadedFrom(await runBun(["-e", PRINT_CWD_BYTES], cwd), config);
    });

    // No bunfig.toml exists in these directories: its path would be too long to
    // create, and the path is built (and used to overflow) before it is opened.
    const skippedCases: [configPathWouldBe: string, cwdBytes: number][] = [
      ["exactly MAX_PATH_BYTES bytes, leaving no room for the NUL", MAX_PATH_BYTES - "/bunfig.toml".length],
      ["longer than the buffer", MAX_PATH_BYTES - 1],
    ];

    test.each(skippedCases)("bun -e still runs when the bunfig.toml path would be %s", async (_, cwdBytes) => {
      using dir = tempDir("bunfig-long-cwd", {});
      const cwd = pathOfLength(String(dir), cwdBytes);
      mkdirSync(cwd, { recursive: true });

      expect(await runBun(["-e", PRINT_CWD_BYTES], cwd)).toEqual({
        stdout: `${cwdBytes}\n`,
        stderr: "",
        exitCode: 0,
      });
    });

    test("bun <file> still runs when the bunfig.toml path does not fit", async () => {
      using dir = tempDir("bunfig-long-cwd", {});
      const cwdBytes = MAX_PATH_BYTES - "/bunfig.toml".length;
      const cwd = pathOfLength(String(dir), cwdBytes);
      mkdirSync(cwd, { recursive: true });
      writeFileSync(join(cwd, "x.cjs"), PRINT_CWD_BYTES);

      expect(await runBun(["x.cjs"], cwd)).toEqual({
        stdout: `${cwdBytes}\n`,
        stderr: "",
        exitCode: 0,
      });
    });
  });

  describe("--config=<relative path>", () => {
    test("is loaded when the resolved path is exactly MAX_PATH_BYTES - 1 bytes", async () => {
      using dir = tempDir("bunfig-long-config", {});
      const config = invalidConfigAt(pathOfLength(String(dir), MAX_PATH_BYTES - 1));

      expectLoadedFrom(await runBun([`--config=${relative(String(dir), config)}`, "-e", "1"], String(dir)), config);
    });

    test("fails with ENAMETOOLONG when the resolved path is MAX_PATH_BYTES bytes", async () => {
      using dir = tempDir("bunfig-long-config", {});
      const configArg = relative(String(dir), pathOfLength(String(dir), MAX_PATH_BYTES));

      expectNameTooLong(await runBun([`--config=${configArg}`, "-e", "1"], String(dir)), configArg);
    });

    test("fails with ENAMETOOLONG when the argument alone is longer than the buffer", async () => {
      using dir = tempDir("bunfig-long-config", {});
      const configArg = Buffer.alloc(MAX_PATH_BYTES + 1000, "a").toString();

      expectNameTooLong(await runBun([`--config=${configArg}`, "-e", "1"], String(dir)), configArg);
    });

    test("is loaded when a path longer than the buffer normalizes to one that fits", async () => {
      using dir = tempDir("bunfig-long-config", { "bunfig.toml": INVALID_BUNFIG });
      const hop = "x/../";
      const hops = Buffer.alloc(Math.ceil(MAX_PATH_BYTES / hop.length) * hop.length, hop).toString();
      const configArg = hops + "bunfig.toml";
      expect(configArg.length).toBeGreaterThan(MAX_PATH_BYTES);

      expectLoadedFrom(
        await runBun([`--config=${configArg}`, "-e", "1"], String(dir)),
        join(String(dir), "bunfig.toml"),
      );
    });
  });

  describe("--config=<absolute path>", () => {
    test("is loaded when the path is exactly MAX_PATH_BYTES - 1 bytes", async () => {
      using dir = tempDir("bunfig-long-config", {});
      const config = invalidConfigAt(pathOfLength(String(dir), MAX_PATH_BYTES - 1));

      expectLoadedFrom(await runBun([`--config=${config}`, "-e", "1"], String(dir)), config);
    });

    const tooLongCases: [pathIs: string, configArgBelow: (root: string) => string][] = [
      ["exactly MAX_PATH_BYTES bytes", root => pathOfLength(root, MAX_PATH_BYTES)],
      ["longer than the buffer", () => "/" + Buffer.alloc(MAX_PATH_BYTES + 1000, "a").toString()],
    ];

    test.each(tooLongCases)("fails with ENAMETOOLONG when the path is %s", async (_, configArgBelow) => {
      using dir = tempDir("bunfig-long-config", {});
      const configArg = configArgBelow(String(dir));

      expectNameTooLong(await runBun([`--config=${configArg}`, "-e", "1"], String(dir)), configArg);
    });
  });

  // Install commands also read $XDG_CONFIG_HOME/.bunfig.toml (or $HOME/.bunfig.toml).
  // `bun pm cache` prints the cache directory once that config has been handled.
  describe("global .bunfig.toml", () => {
    const PACKAGE_JSON = { "package.json": JSON.stringify({ name: "bunfig-global-test" }) };
    // `bun pm cache` creates the directory it prints, and silently falls back to
    // node_modules/.cache when it cannot, so it has to live inside the temp dir.
    const cacheDirIn = (dir: string) => join(dir, "install-cache");
    async function pmCache(dir: string, env: Record<string, string | undefined>): Promise<Result> {
      const result = await runBun(["pm", "cache"], dir, { BUN_INSTALL_CACHE_DIR: cacheDirIn(dir), ...env });
      return { ...result, stdout: result.stdout.trim() };
    }
    /** The global config was skipped and the command went on to print the cache directory. */
    const printedCacheDir = (dir: string): Result => ({ stdout: cacheDirIn(dir), stderr: "", exitCode: 0 });

    test("is loaded when its path is exactly MAX_PATH_BYTES - 1 bytes", async () => {
      using dir = tempDir("bunfig-long-global", PACKAGE_JSON);
      const configHome = pathOfLength(String(dir), MAX_PATH_BYTES - "/.bunfig.toml".length - 1);
      const config = invalidConfigAt(join(configHome, ".bunfig.toml"));
      expect(Buffer.byteLength(config)).toBe(MAX_PATH_BYTES - 1);

      expectLoadedFrom(await pmCache(String(dir), { XDG_CONFIG_HOME: configHome }), config);
    });

    // The directories never exist; only the length of the variable matters. The
    // longest value used here still leaves room for the "/.npmrc" that install
    // commands append to the same variables afterwards.
    const skippedCases: [configPathWouldBe: string, configHomeLength: number][] = [
      ["exactly MAX_PATH_BYTES bytes, leaving no room for the NUL", MAX_PATH_BYTES - "/.bunfig.toml".length],
      ["longer than the buffer", MAX_PATH_BYTES - "/.npmrc".length - 1],
    ];

    test.each(skippedCases)("is skipped when its $XDG_CONFIG_HOME path would be %s", async (_, configHomeLength) => {
      using dir = tempDir("bunfig-long-global", PACKAGE_JSON);
      const configHome = pathOfLength(String(dir), configHomeLength);

      expect(await pmCache(String(dir), { XDG_CONFIG_HOME: configHome })).toEqual(printedCacheDir(String(dir)));
    });

    test("is skipped when its $HOME path would be exactly MAX_PATH_BYTES bytes", async () => {
      using dir = tempDir("bunfig-long-global", PACKAGE_JSON);
      const home = pathOfLength(String(dir), MAX_PATH_BYTES - "/.bunfig.toml".length);

      expect(await pmCache(String(dir), { HOME: home, XDG_CONFIG_HOME: undefined })).toEqual(
        printedCacheDir(String(dir)),
      );
    });
  });
});

// ESLint and Prettier end with 2 if their configuration cannot be used. Every other command ends with 1.
describe.concurrent("bun lint and bun fmt", () => {
  async function run(command: string[], config: string) {
    using dir = tempDir("bunfig-lint-format", { "bunfig.toml": config, "a.js": "a;\n" });
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...command],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, error: stderr.split("\n").find(line => line.startsWith("error:")), exitCode };
  }

  test.each([
    ["lint", "[lint]\nquiet = 1\n", "error: expected boolean but received number"],
    ["fmt", "[fmt]\nsemi = 1\n", "error: expected boolean but received number"],
    ["lint", "lint = true\n", "error: expected object but received boolean"],
    ["fmt", "fmt = true\n", "error: expected object but received boolean"],
    ["fmt", "[format]\nsemi = false\n", "error: Unknown section [format]"],
    ["lint", "logLevel = 3\n", "error: expected string but received number"],
    ["fmt", "logLevel = 3\n", "error: expected string but received number"],
  ])("bun %s with %j", async (command, config, error) => {
    expect(await run([command, "a.js"], config)).toEqual({ stdout: "", error, exitCode: 2 });
  });

  test.each(["lint", "fmt"])("bun %s with a file that is not TOML", async command => {
    const result = await run([command, "a.js"], "[install\n");
    expect(result.stdout).toBe("");
    expect(result.exitCode).toBe(2);
  });

  // `bun lint` has a rule that holds a file against what `bun fmt` prints.
  test("[fmt] is read by both, [lint] by bun lint, and neither by another command", async () => {
    const [ofLint, ofFormat] = ["[lint]\nnoSuchKey = 1\n", "[fmt]\nnoSuchKey = 1\n"];
    const [lint, format, other] = await Promise.all([
      run(["lint", "a.js"], ofLint),
      run(["fmt", "a.js"], ofFormat),
      run(["-e", "console.log(1)"], ofLint + ofFormat),
    ]);
    expect(lint.error).toStartWith(`error: Unknown key "noSuchKey" in [lint]`);
    expect(format.error).toStartWith(`error: Unknown key "noSuchKey" in [fmt]`);
    expect(other).toEqual({ stdout: "1\n", error: undefined, exitCode: 0 });
    const [onlyFormat, onlyLint] = await Promise.all([
      run(["lint", "--no-config-lookup", "a.js"], ofFormat),
      run(["fmt", "--check", "a.js"], ofLint),
    ]);
    expect(onlyFormat.error).toStartWith(`error: Unknown key "noSuchKey" in [fmt]`);
    expect(onlyFormat.exitCode).toBe(2);
    expect(onlyLint).toEqual({ stdout: expect.any(String), error: undefined, exitCode: 0 });
  });
});

test.skipIf(isWindows)("a backslash separates in the path of an entry point, and not in a data: URL", async () => {
  using dir = tempDir("bunfig-entry-points", {
    "bunfig.toml": String.raw`
      [bundle]
      entryPoints = ['.\src\a.js', './src/[id]\d.js', '\src\e.js', 'data:text/javascript,console.log("b\x63")']
    `,
    "src/a.js": `console.log("a");`,
    "src/[id]/d.js": `console.log("d");`,
    "src/e.js": `console.log("e");`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "build", "--root=.", "--outdir=out", "--entry-naming=[hash].js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  const outputs = await Array.fromAsync(new Bun.Glob("out/*.js").scan({ cwd: String(dir), absolute: true }), file =>
    Bun.file(file).text(),
  );

  expect(stderr).toBe("");
  expect(outputs.map(text => text.match(/^console\.log\("(.*)"\);$/m)?.[1]).sort()).toEqual(["a", "bc", "d", "e"]);
  expect(exitCode).toBe(0);
});

test.skipIf(isWindows)("bunfig.toml is loaded when the cwd contains a backslash", async () => {
  using dir = tempDir("bunfig-backslash", { "a\\b": { "bunfig.toml": `[define]\nFROM = '"bunfig"'\n` } });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-p", "FROM"],
    env: bunEnv,
    cwd: join(String(dir), "a\\b"),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect({ stdout, stderr }).toEqual({ stdout: "bunfig\n", stderr: "" });
  expect(exitCode).toBe(0);
});

test("a backslash separates in jsxImportSource and [macros]", async () => {
  using dir = tempDir("bunfig-specifiers", {
    "bunfig.toml": String.raw`
      jsxImportSource = 'pkg\jsx'
      [macros.target]
      value = 'pkg\macro\index.js'
    `,
    "node_modules/pkg/jsx/jsx-dev-runtime.js": `exports.jsxDEV = () => "jsx";`,
    "node_modules/pkg/macro/index.js": `export const value = () => "macro";`,
    "index.tsx": `import { value } from "target"; console.log(<a />, value());`,
  });
  expect(await bunRun(join(String(dir), "index.tsx"))).toMatchObject({
    stdout: expect.stringMatching(/^jsx macro$/m),
    stderr: "",
    exitCode: 0,
  });
});

test.skipIf(isWindows)("a path that starts with a backslash is below the project", async () => {
  using dir = tempDir("bunfig-leading-backslash", {
    "bunfig.toml": String.raw`
      [test]
      root = '\tests'
    `,
    "tests/a.test.js": `test("runs", () => {});`,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "test"], env: bunEnv, cwd: String(dir), stderr: "pipe" });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);

  expect(stderr).toContain(" 1 pass");
  expect(exitCode).toBe(0);
});
