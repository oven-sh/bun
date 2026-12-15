import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { itBundled } from "./expectBundled";

for (let backend of ["api", "cli"] as const) {
  describe(`bundler/${backend}`, () => {
    // TODO: make this work as expected with process.env isntead of relying on the initial env vars.
    if (backend === "cli")
      itBundled("env/inline", {
        env: {
          FOO: "bar",
          BAZ: "123",
        },
        backend: backend,
        dotenv: "inline",
        files: {
          "/a.js": `
        console.log(process.env.FOO);
        console.log(process.env.BAZ);
      `,
        },
        run: {
          env: {
            FOO: "barz",
            BAZ: "123z",
          },
          stdout: "bar\n123\n",
        },
      });

    // A variable from the process environment (not a .env file) is inlined at build time. It has to be one this
    // process started with (the api backend builds in-process), spelled as the environment spells it (on Windows the
    // inlined name is case-sensitive even though process.env is not: `Path`, not `PATH`).
    const systemKey = ["HOME", "OS", "NUMBER_OF_PROCESSORS", "COMPUTERNAME", "USER", "LANG"].find(
      key => process.env[key] && /^[\x20-\x7e]+$/.test(process.env[key]!) && !/["`$\\]/.test(process.env[key]!),
    )!;
    const systemValue = process.env[systemKey]!;
    itBundled("env/inline system", {
      env: {
        [systemKey]: systemValue,
      },
      backend: backend,
      dotenv: "inline",
      files: {
        "/a.js": `
        console.log(process.env.${systemKey});
      `,
      },
      run: {
        env: {
          [systemKey]: "the run-time value, which inlining should have replaced",
        },
        stdout: systemValue + "\n",
      },
    });

    itBundled("env/define wins over an inlined variable", {
      env: { [systemKey]: systemValue },
      backend: backend,
      dotenv: "inline",
      define: { [`process.env.${systemKey}`]: '"defined"' },
      files: { "/a.js": `console.log(process.env.${systemKey});` },
      run: { stdout: "defined\n" },
    });

    // Test disable mode - no env vars are inlined
    itBundled("env/disable", {
      env: {
        FOO: "bar",
        BAZ: "123",
      },
      backend: backend,
      dotenv: "disable",
      files: {
        "/a.js": `
        console.log(process.env.FOO);
        console.log(process.env.BAZ);
      `,
      },
      run: {
        stdout: "undefined\nundefined\n",
      },
    });

    // TODO: make this work as expected with process.env isntead of relying on the initial env vars.
    // Test pattern matching - only vars with prefix are inlined
    if (backend === "cli")
      itBundled("env/pattern-matching", {
        env: {
          PUBLIC_FOO: "public_value",
          PUBLIC_BAR: "another_public",
          PRIVATE_SECRET: "secret_value",
        },
        dotenv: "PUBLIC_*",
        backend: backend,
        files: {
          "/a.js": `
        console.log(process.env.PUBLIC_FOO);
        console.log(process.env.PUBLIC_BAR);
        console.log(process.env.PRIVATE_SECRET);
      `,
        },
        run: {
          env: {
            PUBLIC_FOO: "BAD_FOO",
            PUBLIC_BAR: "BAD_BAR",
          },
          stdout: "public_value\nanother_public\nundefined\n",
        },
      });

    if (backend === "cli")
      // Test nested environment variable references
      itBundled("nested-refs", {
        env: {
          BASE_URL: "https://api.example.com",
          SHOULD_PRINT_BASE_URL: "process.env.BASE_URL",
          SHOULD_PRINT_$BASE_URL: "$BASE_URL",
        },
        dotenv: "inline",
        backend: backend,
        files: {
          "/a.js": `
      // Test nested references
      console.log(process.env.SHOULD_PRINT_BASE_URL);
      console.log(process.env.SHOULD_PRINT_$BASE_URL);
    `,
        },
        run: {
          env: {
            "BASE_URL": "https://api.example.com",
          },
          stdout: "process.env.BASE_URL\n$BASE_URL",
        },
      });
  });
}

// Assigning to a proxy variable in process.env updates the native env map and frees the old value.
test("Bun.build inlines the env values from when it was called", async () => {
  const atCall = "http://proxy-when-the-build-was-scheduled.example:1111/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const duringBuild = "http://proxy-assigned-while-bundling.example:2222/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  using dir = tempDir("bun-build-env-copy", {
    "entry.ts": "export {};",
    "build-fixture.ts": /* ts */ `
      process.env.HTTPS_PROXY = ${JSON.stringify(atCall)};
      const result = await Bun.build({
        entrypoints: ["./entry.ts"],
        env: "inline",
        plugins: [
          {
            name: "assign-proxy-env-while-bundling",
            setup(build) {
              build.onLoad({ filter: /entry\\.ts$/ }, () => {
                process.env.HTTPS_PROXY = ${JSON.stringify(duringBuild)};
                return { loader: "ts", contents: "console.log(process.env.HTTPS_PROXY);" };
              });
            },
          },
        ],
      });
      process.stdout.write(await result.outputs[0].text());
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "build-fixture.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stdout).toContain(`console.log(${JSON.stringify(atCall)})`);
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
});

const cli = ["build", "entry.tsx", "--outdir=out", "--env=PUBLIC_*"];
const cliDefine = (value: string, quote = '"') => `--define=process.env.NODE_ENV=${quote}${value}${quote}`;
const apiDefine = (value: string) => `"define": { "process.env.NODE_ENV": "'${value}'" }`;
test.concurrent.each([
  ["production", [...cli, "--development"], "development jsxDEV"],
  ["development", [...cli, "--production"], "production jsx"],
  ["", [...cli, cliDefine("development", '\\"'), "--production"], "development jsxDEV"],
  ["", [...cli, cliDefine("production", '\\"'), "--development"], "production jsx"],
  ["", [...cli, cliDefine("test"), "--production"], "test jsx test test production"],
  ["", [...cli, cliDefine("test"), "--development"], "test jsxDEV test test development"],
  ["", ["api.ts", `{ ${apiDefine("test")}, "development": false }`], "test jsx test test production"],
  ["", ["api.ts", `{ ${apiDefine("test")}, "development": true }`], "test jsxDEV test test development"],
  ["production", ["api.ts", `{ "development": true }`], "development jsxDEV"],
  ["development", ["api.ts", `{ "development": false }`], "production jsx"],
])("NODE_ENV=%s bun %j builds for %s", async (ambient, args, expected) => {
  using dir = tempDir("bun-build-mode", {
    "entry.tsx": `import condition from "conditional";
console.log(process.env.NODE_ENV, <a />, process.env.BUN_ENV, process.env.PUBLIC_MODE, condition);`,
    "api.ts": `await Bun.build({ entrypoints: ["entry.tsx"], outdir: "out", env: "PUBLIC_*", ...JSON.parse(process.argv[2]) });`,
    ".env.development": "PUBLIC_MODE=development\n",
    ".env.production": "PUBLIC_MODE=production\n",
    ".env.test": "PUBLIC_MODE=test\n",
    "node_modules/conditional/package.json": `{ "exports": { "development": "./development.js", "default": "./production.js" } }`,
    "node_modules/conditional/development.js": `export default "development";`,
    "node_modules/conditional/production.js": `export default "production";`,
    "node_modules/react/jsx-runtime.js": `export const jsx = () => "jsx";`,
    "node_modules/react/jsx-dev-runtime.js": `export const jsxDEV = () => "jsxDEV";`,
  });
  const env = { ...bunEnv, NODE_ENV: ambient, BUN_ENV: ambient };
  await using build = Bun.spawn({
    cmd: [bunExe(), ...args],
    env,
    cwd: String(dir),
    stdout: "ignore",
    stderr: "inherit",
  });
  expect(await build.exited).toBe(0);

  await using run = Bun.spawn({ cmd: [bunExe(), "out/entry.js"], env, cwd: String(dir), stderr: "inherit" });
  const [stdout, exitCode] = await Promise.all([run.stdout.text(), run.exited]);
  const [mode, runtime, ...others] = expected.split(" ");
  expect(stdout.trim().split(" ")).toEqual([mode, runtime, ...(others.length ? others : [mode, mode, mode])]);
  expect(exitCode).toBe(0);
});

test.concurrent.each([
  ["react-jsx", ["--env=disable", "--development"], "react/jsx-dev-runtime"],
  ["react-jsx", ["--no-bundle", "--development"], "react/jsx-dev-runtime"],
  ["react-jsxdev", ["--no-bundle", "--production"], "react/jsx-runtime"],
])("tsconfig.json says %s and bun build %j imports %s", async (jsx, flags, runtime) => {
  using dir = tempDir("bun-build-mode-jsx", {
    "entry.tsx": `console.log(<a />);`,
    "tsconfig.json": JSON.stringify({ compilerOptions: { jsx } }),
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "build", "entry.tsx", "--packages=external", ...flags],
    env: bunEnv,
    cwd: String(dir),
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toContain(runtime);
  expect(exitCode).toBe(0);
});

test.concurrent("each Bun.build has the .env files of its own mode, and its macros those of the script", async () => {
  using dir = tempDir("bun-build-both-modes", {
    "macro.ts": `export const mode = () => process.env.NODE_ENV + " " + process.env.ONLY_IN_PRODUCTION;`,
    "entry.ts": `import { mode } from "./macro.ts" with { type: "macro" };
console.log(mode(), process.env.ONLY_IN_PRODUCTION, process.env.HTTPS_PROXY, process.env.HTTP_PROXY);`,
    "build.ts": `process.env.HTTPS_PROXY = "http://assigned.example";
delete process.env.HTTP_PROXY;
for (const development of [false, true, false]) {
  const { outputs } = await Bun.build({ entrypoints: ["./entry.ts"], env: "inline", development });
  new Function(await outputs[0].text())();
}`,
    ".env": "HTTPS_PROXY=http://from-the-file.example\nHTTP_PROXY=http://deleted.example\n",
    ".env.production": "ONLY_IN_PRODUCTION=set\n",
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "build.ts"],
    env: { ...bunEnv, NODE_ENV: undefined, HTTPS_PROXY: undefined, HTTP_PROXY: undefined },
    cwd: String(dir),
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout.split(/\r?\n/).filter(line => line.includes("http:"))).toEqual([
    "development undefined set http://assigned.example undefined",
    "development undefined undefined http://assigned.example undefined",
    "development undefined set http://assigned.example undefined",
  ]);
  expect(exitCode).toBe(0);
});

test.concurrent.each([
  [`delete process.env.HTTP_PROXY`, "http://process.example", ".env", "undefined"],
  [`process.env.HTTP_PROXY = "http://file.example"`, undefined, ".env.development", "http://file.example"],
  [``, undefined, ".env.development", "undefined"],
])("Bun.build after %j with HTTP_PROXY=%s in the process and one in %s", async (write, ambient, file, expected) => {
  using dir = tempDir("bun-build-proxy", {
    "entry.ts": `console.log(process.env.HTTP_PROXY);`,
    "build.ts": `${write};
const { outputs } = await Bun.build({ entrypoints: ["./entry.ts"], env: "inline", development: false });
new Function("process", await outputs[0].text())({ env: {} });`,
    [file]: "HTTP_PROXY=http://file.example\n",
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "build.ts"],
    env: { ...bunEnv, HTTP_PROXY: ambient },
    cwd: String(dir),
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout.trim()).toBe(expected);
  expect(exitCode).toBe(0);
});

test.concurrent("Bun.build in a Worker has the .env files of the directory that the Worker started in", async () => {
  using dir = tempDir("bun-build-worker-after-chdir", {
    "build.ts": `if (Bun.isMainThread) {
  process.chdir("sub");
  new Worker(import.meta.url);
} else {
  const { outputs } = await Bun.build({ entrypoints: ["./entry.ts"], env: "PUBLIC_*", development: false });
  new Function("process", await outputs[0].text())({ env: {} });
}`,
    ".env": "PUBLIC_A=a\n",
    "sub/.env": "PUBLIC_B=b\n",
    "sub/.env.development": "PUBLIC_MODE=development\n",
    "sub/entry.ts": `console.log(process.env.PUBLIC_A, process.env.PUBLIC_B, process.env.PUBLIC_MODE);`,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "build.ts"], env: bunEnv, cwd: String(dir), stderr: "ignore" });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout.trim()).toBe("a b undefined");
  expect(exitCode).toBe(0);
});

test.concurrent.skipIf(isWindows || process.getuid?.() === 0)(
  "Bun.build goes on where its script can no longer read the directory that it started in",
  async () => {
    using dir = tempDir("bun-build-unreadable-start", {
      "start/build.ts": `import { chmodSync } from "node:fs";
process.chdir("../other");
chmodSync("../start", 0);
try {
  const { outputs } = await Bun.build({ entrypoints: ["./entry.ts"], env: "PUBLIC_*", development: false });
  new Function("process", await outputs[0].text())({ env: {} });
} finally {
  chmodSync("../start", 0o755);
}`,
      "start/.env.development": "PUBLIC_MODE=development\n",
      "other/entry.ts": `console.log(process.env.PUBLIC_MODE);`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build.ts"],
      env: bunEnv,
      cwd: join(String(dir), "start"),
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim()).toBe("undefined");
    expect(exitCode).toBe(0);
  },
);

test.concurrent("Bun.build finds .env.production where its script found no .env file", async () => {
  using dir = tempDir("bun-build-only-env-production", {
    "sub/entry.ts": `console.log(process.env.PUBLIC_MODE);`,
    "build.ts": `process.chdir("sub");
const { outputs } = await Bun.build({ entrypoints: ["./entry.ts"], env: "PUBLIC_*", development: false });
new Function(await outputs[0].text())();`,
    ".env.production": "PUBLIC_MODE=production\n",
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "build.ts"],
    env: { ...bunEnv, NODE_ENV: undefined },
    cwd: String(dir),
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout.trim()).toBe("production");
  expect(exitCode).toBe(0);
});
