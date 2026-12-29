import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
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

    if (backend === "cli")
      itBundled("env/inline a name with a dot", {
        env: { "PUBLIC_api.url": "a" },
        backend,
        dotenv: "PUBLIC_*",
        files: { "/a.js": `console.log(process.env.PUBLIC_api.url);` },
        run: { stdout: "a" },
      });

    if (backend === "cli")
      itBundled("env/a define keeps a name with a dot out", {
        env: { "PUBLIC_api.url": "a" },
        backend,
        dotenv: "PUBLIC_*",
        production: true,
        define: { "process.env.PUBLIC_api.url": '"b"' },
        files: { "/a.js": `console.log(process.env.PUBLIC_api.url);` },
        run: { stdout: "b" },
      });

    if (backend === "cli")
      itBundled("env/a define in brackets keeps a name with a dot out", {
        env: { "PUBLIC_api.url": "from-the-environment" },
        backend,
        dotenv: "PUBLIC_*",
        production: true,
        define: { 'process.env["PUBLIC_api.url"]': '"b"' },
        files: { "/a.js": `console.log(process.env.PUBLIC_api.url);` },
        onAfterBundle: api => api.expectFile("/out.js").not.toContain("from-the-environment"),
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
    itBundled("env/inline keeps a define in development", {
      backend,
      development: true,
      dotenv: "inline",
      define: { [`process.env.${systemKey}`]: '"defined"' },
      files: { "/a.js": `console.log(process.env.${systemKey});` },
      run: { stdout: "defined" },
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

for (const mode of ["production", "development"]) {
  for (const dotenv of ["inline", "APP_*"] as const) {
    itBundled(`env/--${mode} --env=${dotenv.replace("*", "")} keeps a define`, {
      backend: "cli",
      [mode]: true,
      dotenv,
      env: { APP_A: "secret", APP_B: "secret", APP_C: "inlined" },
      define: { "process.env.APP_A": "undefined", 'process.env["APP_B"]': '"defined"' },
      files: { "/a.js": `console.log(process.env.APP_A, process.env.APP_B, process.env.APP_C);` },
      run: { env: { APP_C: "at run time" }, stdout: "undefined defined inlined" },
    });
  }
  itBundled(`env/--${mode} wins over NODE_ENV`, {
    backend: "cli",
    [mode]: true,
    env: { NODE_ENV: "staging" },
    files: { "/a.js": `console.log(process.env.NODE_ENV);` },
    run: { stdout: mode },
  });
}

itBundled("env/a value that is not ASCII is counted in code units", {
  backend: "cli",
  dotenv: "PUBLIC_*",
  minifySyntax: true,
  env: { PUBLIC_NAME: "Café", PUBLIC_E: "éa" },
  files: {
    "/a.js": /* js */ `
      console.log(\`\${process.env.PUBLIC_NAME} CLI\`.length, process.env.PUBLIC_E.charCodeAt(2));
      console.log((process.env.PUBLIC_BYTES + "x").length, process.env.PUBLIC_BYTES.length);
    `,
    // "é" and a byte that is not UTF-8
    "/.env": Buffer.from("PUBLIC_BYTES=\xc3\xa9\x80", "latin1"),
  },
  run: { stdout: "8 NaN\n3 2" },
});

for (const target of ["browser", "bun"] as const) {
  for (const minifyRestructure of [false, true]) {
    itBundled(
      `env/a value that is not UTF-8 is what process.env has, ${target}${minifyRestructure ? " minified" : ""}`,
      {
        backend: "cli",
        dotenv: "PUBLIC_*",
        bundling: false,
        target,
        minifyRestructure,
        files: {
          "/a.js": /* js */ `
          console.log(escape([
            process.env.PUBLIC_LATIN1,
            process.env.PUBLIC_LATIN1 + " CLI",
            process.env.PUBLIC_START + process.env.PUBLIC_REST,
            (process.env.PUBLIC_START + "x").length,
            process.env.PUBLIC_START.charCodeAt(0),
            process.env.PUBLIC_START === process.env.PUBLIC_REST,
            process.env.PUBLIC_START === "\\ufffd",
            { "\\ufffd": 1, __proto__: null }[process.env.PUBLIC_START],
          ].join()));
        `,
          // The last two are the start and the rest of "€"
          "/.env": Buffer.from("PUBLIC_LATIN1=Caf\xe9\nPUBLIC_START=\xe2\x82\nPUBLIC_REST=\xac", "latin1"),
        },
        run: { stdout: escape("Caf\ufffd,Caf\ufffd CLI,\ufffd\ufffd,2,65533,true,true,1") },
      },
    );
  }
}

itBundled("env/--production --no-bundle keeps jsx under a development define", {
  backend: "cli",
  production: true,
  bundling: false,
  define: { "process.env.NODE_ENV": '"development"' },
  files: { "/a.jsx": `console.log(<a />);` },
  onAfterBundle: api => api.expectFile("/out.js").toContain("react/jsx-runtime"),
});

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
const define = (value: string) => `--define=process.env.NODE_ENV="${value}"`;
test.concurrent.each([
  ["", cli, "production jsx .env.production default"],
  ["development", cli, "production jsx .env.production default"],
  ["test", [...cli, "--env=inline"], "production jsx .env.production default"],
  ["production", [...cli, "--development"], "development jsxDEV .env.development development"],
  ["", [...cli, define("development")], "development jsxDEV .env.development development"],
  ["", [...cli, "--development", define("production")], "production jsx .env.development default"],
  ["", [...cli, "--production", define("development")], "development jsxDEV .env.production development"],
  ["", [...cli, `--define=process.env.NODE_ENV=\\"development\\"`], "development jsxDEV .env.development development"],
  ["", [...cli, define("staging")], "staging jsx .env.production default"],
  ["", ["api.ts", "{}"], "production jsx .env.development default"],
  ["development", ["api.ts", "{}"], "production jsx .env.development default"],
  ["test", ["api.ts", "{}"], "production jsx .env.test default"],
  ["production", ["api.ts", `{ "development": true }`], "development jsxDEV .env.production development"],
  ["", ["api.ts", `{ "jsx": { "development": true } }`], "production jsx .env.development default"],
  [
    "",
    ["api.ts", `{ "jsx": { "development": false }, "development": true }`],
    "development jsx .env.development development",
  ],
  [
    "",
    ["api.ts", `{ "jsx": { "runtime": "react-jsx" }, "development": true }`],
    "development jsxDEV .env.development development",
  ],
])("NODE_ENV=%s bun %j builds for %s", async (ambient, args, expected) => {
  using dir = tempDir("bun-build-mode", {
    "entry.tsx": `import condition from "conditional";
const files = [process.env.PUBLIC_DEVELOPMENT, process.env.PUBLIC_PRODUCTION, process.env.PUBLIC_TEST];
console.log(process.env.NODE_ENV, <a />, files.join(""), condition);`,
    "api.ts": `await Bun.build({ entrypoints: ["entry.tsx"], outdir: "out", env: "PUBLIC_*", ...JSON.parse(process.argv[2]) });`,
    ".env.development": "PUBLIC_DEVELOPMENT=.env.development\n",
    ".env.production": "PUBLIC_PRODUCTION=.env.production\n",
    ".env.test": "PUBLIC_TEST=.env.test\n",
    "node_modules/conditional/package.json": `{ "exports": { "development": "./development.js", "default": "./default.js" } }`,
    "node_modules/conditional/development.js": `export default "development";`,
    "node_modules/conditional/default.js": `export default "default";`,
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

  const cmd = [bunExe(), "--no-env-file", "out/entry.js"];
  await using run = Bun.spawn({ cmd, env, cwd: String(dir), stderr: "inherit" });
  const [stdout, exitCode] = await Promise.all([run.stdout.text(), run.exited]);
  expect(stdout.trim()).toBe(expected);
  expect(exitCode).toBe(0);
});

test.concurrent.each([
  [["build", "entry.tsx", "--react-fast-refresh"], "error: --react-fast-refresh requires --development"],
  [["compile", "entry.tsx", "--react-fast-refresh"], "error: --react-fast-refresh requires --development"],
  [["api.ts"], "error: reactFastRefresh requires development: true"],
])("bun %j is refused", async (args, expected) => {
  using dir = tempDir("bun-build-fast-refresh", {
    "entry.tsx": `export default () => 1;`,
    "api.ts": `await Bun.build({ entrypoints: ["entry.tsx"], reactFastRefresh: true });`,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), ...args], env: bunEnv, cwd: String(dir), stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "", stderr: expect.stringContaining(expected), exitCode: 1 });
});

test.concurrent.each([
  ["react-jsx", ["--env=disable", "--development"], "react/jsx-dev-runtime"],
  ["react-jsx", ["--no-bundle", define("development")], "react/jsx-runtime"],
  ["react-jsxdev", ["--no-bundle", "--development"], "react/jsx-dev-runtime"],
  ["react-jsxdev", ["--no-bundle", "--development", define("production")], "react/jsx-runtime"],
  ["react-jsxdev", ["--no-bundle", "--production", define("development")], "react/jsx-runtime"],
  ["react-jsxdev", ["--no-bundle"], "react/jsx-runtime"],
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
