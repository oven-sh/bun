import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isWindows, tempDir } from "harness";
import { symlinkSync } from "node:fs";
import { join } from "node:path";

// At runtime, tsconfig "jsx": "react-jsx" selects the production automatic runtime (jsx/jsxs),
// "react-jsxdev" selects the development runtime (jsxDEV), matching TypeScript/esbuild.
// https://github.com/oven-sh/bun/issues/4227

const shimFiles = {
  "node_modules/shim/package.json": JSON.stringify({
    name: "shim",
    version: "1.0.0",
    type: "module",
    exports: {
      ".": "./rt.js",
      "./jsx-runtime": "./rt.js",
      "./jsx-dev-runtime": "./dev.js",
    },
  }),
  "node_modules/shim/rt.js": `
    export const Fragment = Symbol.for("F");
    export const jsx = () => (console.log("prod jsx"), {});
    export const jsxs = jsx;
  `,
  "node_modules/shim/dev.js": `
    export const Fragment = Symbol.for("F");
    export const jsxDEV = () => (console.log("dev jsxDEV"), {});
  `,
  "m.jsx": `const a = <div p="1">x</div>;\nglobalThis.s = a;\n`,
};

describe("tsconfig compilerOptions.jsx", () => {
  test.each([
    ["react-jsx", "prod jsx"],
    ["react-jsxdev", "dev jsxDEV"],
  ] as const)('"%s" selects the matching automatic runtime, apart from in a build', async (jsx, runStdout) => {
    using dir = tempDir("jsx-tsconfig", {
      ...shimFiles,
      "tsconfig.json": JSON.stringify({
        compilerOptions: { jsx, jsxImportSource: "shim" },
      }),
    });

    // bun run
    {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "run", "m.jsx"],
        env: { ...bunEnv, NODE_ENV: undefined, BUN_ENV: undefined },
        cwd: String(dir),
        stdout: "pipe",
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect({ stdout: stdout.trim(), exitCode }).toEqual({ stdout: runStdout, exitCode: 0 });
    }

    // bun build
    {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "build", "m.jsx", "--external", "shim*"],
        env: { ...bunEnv, NODE_ENV: undefined, BUN_ENV: undefined },
        cwd: String(dir),
        stdout: "pipe",
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(stdout).toContain('"shim/jsx-runtime"');
      expect(stdout).not.toContain("jsx-dev-runtime");
      expect(exitCode).toBe(0);
    }
  });

  // The Solid.js JSX transform was removed in 88538b7c2c. The parser only knows
  // the classic and automatic runtimes, so "solid-js" must not select anything else.
  test.concurrent('jsxImportSource "solid-js" uses the automatic runtime', async () => {
    using dir = tempDir("jsx-tsconfig-solid", {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { jsx: "react-jsx", jsxImportSource: "solid-js" },
      }),
      "m.jsx": `export const a = <div p="1">x</div>;\n`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "m.jsx", "--external", "solid-js*"],
      env: { ...bunEnv, NODE_ENV: undefined, BUN_ENV: undefined },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toContain('"solid-js/jsx-runtime"');
    expect(stdout).not.toContain("React.createElement");
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  // https://github.com/oven-sh/bun/issues/3528
  test.each(["react-jsx", "preserve"])(
    'Bun.Transpiler with jsx "%s" and jsxImportSource "solid-js" uses the automatic runtime',
    jsx => {
      const transpiler = new Bun.Transpiler({
        loader: "tsx",
        autoImportJSX: true,
        tsconfig: { compilerOptions: { jsx, jsxImportSource: "solid-js" } },
      });
      const out = transpiler.transformSync(`export default <div>hi</div>;`);
      expect(out).toMatch(/^import \{ jsx(DEV)? as \w+ \} from "solid-js\/jsx(-dev)?-runtime";\n/);
      expect(out).toMatch(/\nexport default jsx(DEV)?_\w+\("div"/);
      expect(out).not.toContain("React.createElement");
    },
  );
});

// https://github.com/oven-sh/bun/issues/15844
describe("an option that bunfig.toml or a --jsx-* flag states is not taken from tsconfig.json", () => {
  const runtimeOf = (name: string) => ({
    [`node_modules/${name}/jsx-runtime.js`]: `export const jsx = () => "${name} jsx", jsxs = jsx, Fragment = "";`,
    [`node_modules/${name}/jsx-dev-runtime.js`]: `export const jsxDEV = () => "${name} jsxDEV", Fragment = "";`,
  });
  const files = {
    ...runtimeOf("from-tsconfig"),
    ...runtimeOf("stated"),
    "m.jsx": `
      Object.assign(globalThis, {
        React: { createElement: () => "React.createElement" },
        stated: () => "stated",
        fromTsconfig: () => "fromTsconfig",
      });
      console.log(<div />);
    `,
  };
  const automatic = { jsx: "react-jsx", jsxImportSource: "from-tsconfig" };
  const automaticDev = { jsx: "react-jsxdev", jsxImportSource: "from-tsconfig" };

  // [name, compilerOptions, bunfig.toml, flags, what the element prints, what the compiled element names]
  const cases = [
    [
      "bunfig.toml: jsx and jsxFactory",
      automatic,
      `jsx = "react"\njsxFactory = "stated"\n`,
      [],
      "stated",
      `stated("div"`,
    ],
    [
      "bunfig.toml: jsxImportSource",
      automaticDev,
      `jsxImportSource = "stated"\n`,
      [],
      "stated jsxDEV",
      `from "stated/jsx-dev-runtime"`,
    ],
    [
      'bunfig.toml: jsx = "react-jsxDEV"',
      automatic,
      `jsx = "react-jsxDEV"\n`,
      [],
      "from-tsconfig jsxDEV",
      `from "from-tsconfig/jsx-dev-runtime"`,
    ],
    [
      "flags: --jsx-runtime and --jsx-factory",
      automatic,
      "",
      ["--jsx-runtime=classic", "--jsx-factory=stated"],
      "stated",
      `stated("div"`,
    ],
    [
      "flags: --jsx-import-source",
      automatic,
      "",
      ["--jsx-import-source=stated"],
      "stated jsx",
      `from "stated/jsx-runtime"`,
    ],
    // A flag with a value means the production runtime, and bunfig.toml states the same.
    [
      'bunfig.toml: jsx = "react-jsx" beside a flag',
      automaticDev,
      `jsx = "react-jsx"\n`,
      ["--jsx-import-source=stated"],
      "stated jsx",
      `from "stated/jsx-runtime"`,
    ],
    [
      'bunfig.toml: jsx = "react" alone',
      automatic,
      `jsx = "react"\n`,
      [],
      "React.createElement",
      `React.createElement("div"`,
    ],
    [
      "flags beside a bunfig.toml without JSX options",
      automatic,
      `smol = false\n`,
      ["--jsx-runtime=classic", "--jsx-factory=stated"],
      "stated",
      `stated("div"`,
    ],
    [
      'bunfig.toml: jsx = "react-jsxDEV" beside a flag',
      automatic,
      `jsx = "react-jsxDEV"\n`,
      ["--jsx-import-source=stated"],
      "stated jsxDEV",
      `from "stated/jsx-dev-runtime"`,
    ],
    // tsconfig.json still decides what no other source states.
    [
      "bunfig.toml: only jsxImportSource beside a classic tsconfig.json",
      { jsx: "react", jsxFactory: "fromTsconfig" },
      `jsxImportSource = "stated"\n`,
      [],
      "fromTsconfig",
      `fromTsconfig("div"`,
    ],
    [
      "flags: an empty --jsx-import-source",
      automatic,
      "",
      ["--jsx-import-source="],
      "from-tsconfig jsx",
      `from "from-tsconfig/jsx-runtime"`,
    ],
  ] as const;

  test.concurrent.each(cases)("%s", async (_, compilerOptions, bunfig, flags, printed, compiled) => {
    using dir = tempDir("jsx-stated-over-tsconfig", {
      ...files,
      "tsconfig.json": JSON.stringify({ compilerOptions }),
      ...(bunfig && { "bunfig.toml": bunfig }),
    });
    const run = async (...cmd: string[]) => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), ...cmd],
        env: { ...bunEnv, NODE_ENV: undefined, BUN_ENV: undefined },
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout, exitCode };
    };
    const names = async (text: string, ...cmd: string[]) => {
      const { stdout, exitCode } = await run("build", ...flags, ...cmd);
      return { compiled: stdout.includes(text), exitCode };
    };
    const inProduction = compiled.replace("/jsx-dev-runtime", "/jsx-runtime");
    const inDevelopment = compiled.replace("/jsx-runtime", "/jsx-dev-runtime");
    // Without bundling, tsconfig.json can turn jsxDEV off, unless bunfig.toml has taken the option from it.
    const unbundledInDevelopment = bunfig.includes("react-jsx") ? inDevelopment : compiled;
    // `bun run` reads bunfig.toml after the flags, the others before.
    const [ran, ranWithRun, bundled, transpiled, bundledDev, transpiledDev] = await Promise.all([
      run(...flags, "m.jsx"),
      run("run", ...flags, "m.jsx"),
      names(inProduction, "m.jsx", "--external", "*"),
      names(inProduction, "--no-bundle", "m.jsx"),
      names(inDevelopment, "--development", "m.jsx", "--external", "*"),
      names(unbundledInDevelopment, "--development", "--no-bundle", "m.jsx"),
    ]);
    expect({ ran, ranWithRun, bundled, transpiled, bundledDev, transpiledDev }).toEqual({
      ran: { stdout: printed + "\n", exitCode: 0 },
      ranWithRun: { stdout: printed + "\n", exitCode: 0 },
      bundled: { compiled: true, exitCode: 0 },
      transpiled: { compiled: true, exitCode: 0 },
      bundledDev: { compiled: true, exitCode: 0 },
      transpiledDev: { compiled: true, exitCode: 0 },
    });
  });

  test.concurrent.each([
    [`jsx = "react"`, automatic, "React.createElement"],
    [`jsx = "react-jsxDEV"`, automatic, "from-tsconfig jsxDEV"],
    [`smol = false`, { jsx: "react", jsxFactory: "fromTsconfig" }, "fromTsconfig"],
  ])("the workers of bun test --parallel, with %s", async (bunfig, compilerOptions, printed) => {
    const file = `${files["m.jsx"]}\ntest("jsx", () => expect(<div />).toBe(${JSON.stringify(printed)}));`;
    using dir = tempDir("jsx-stated-parallel", {
      ...files,
      "tsconfig.json": JSON.stringify({ compilerOptions }),
      "bunfig.toml": bunfig,
      "a.test.jsx": file,
      "b.test.jsx": file,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--parallel=2"],
      env: { ...bunEnv, NODE_ENV: undefined, BUN_ENV: undefined },
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toContain("PARALLEL");
    expect(stderr).toContain("2 pass");
    expect(exitCode).toBe(0);
  });

  describe.each([
    [true, "jsxDEV"],
    [{ hmr: false }, "jsxDEV"],
    [false, "jsx"],
  ])("an HTML route with development: %j", (development, call) => {
    test.concurrent.each([
      [`jsxImportSource = "stated"`, [], "stated jsx", `stated ${call}`],
      [`smol = false`, ["--jsx-import-source=stated"], "stated jsx", `stated ${call}`],
      [`jsx = "react"\njsxFactory = "stated"`, [], "stated", `stated("div"`],
      [
        `jsxImportSource = "stated"`,
        ["--tsconfig-override=./tsconfig.json"],
        "from-tsconfig jsx",
        `from-tsconfig ${call}`,
      ],
      // The mode of the server decides between jsx and jsxDEV.
      [`jsx = "react-jsx"`, [], "from-tsconfig jsx", `from-tsconfig ${call}`],
      [`jsx = "react-jsxDEV"`, [], "from-tsconfig jsxDEV", `from-tsconfig ${call}`],
    ])("%j %j", async (bunfig, flags, onServer, inPage) => {
      using dir = tempDir("jsx-stated-html-route", {
        ...files,
        "tsconfig.json": JSON.stringify({ compilerOptions: automatic }),
        "bunfig.toml": bunfig,
        "index.html": `<script type="module" src="./page.jsx"></script>`,
        "page.jsx": `console.log(<div />);`,
        "server.js": `
          import "./m.jsx";
          import page from "./index.html";
          using server = Bun.serve({ port: 0, development: ${JSON.stringify(development)}, routes: { "/": page } });
          const text = async path => (await fetch(new URL(path, server.url))).text();
          const script = await text((await text("/")).match(/src="([^"]+)"/)[1]);
          console.log(script.match(/(stated|from-tsconfig) jsx(DEV)?|stated\\("div"/g).join());
        `,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), ...flags, "server.js"],
        env: { ...bunEnv, NODE_ENV: undefined, BUN_ENV: undefined },
        cwd: String(dir),
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, exitCode }, stderr).toEqual({ stdout: `${onServer}\n${inPage}\n`, exitCode: 0 });
    });
  });

  test("only what the tsconfig.json of the project states gives way", async () => {
    const classic = (jsxFactory: string) => JSON.stringify({ compilerOptions: { jsx: "react", jsxFactory } });
    using dir = tempDir("jsx-stated-over-project-tsconfig", {
      // The tsconfig.json of the project, and the file that it extends.
      "tsconfig.json": JSON.stringify({ extends: "./base.json" }),
      "base.json": JSON.stringify({ compilerOptions: automatic }),
      "bunfig.toml": `jsx = "react"\njsxFactory = "stated"\n`,
      "m.jsx": `export const m = <div />;`,
      "nested/tsconfig.json": classic("fromNested"),
      "nested/n.jsx": `export const n = <div />;`,
      "extending/tsconfig.json": JSON.stringify({
        extends: "../base.json",
        compilerOptions: { jsxFragmentFactory: "own" },
      }),
      "extending/e.jsx": `export const e = [<div />, <></>];`,
      "named.json": classic("fromNamed"),
    });
    // The calls that the elements of a file compile to.
    const calls = async (...args: string[]) => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "build", "--no-bundle", ...args],
        env: { ...bunEnv, NODE_ENV: undefined, BUN_ENV: undefined },
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { calls: stdout.match(/\w+\(("div"|\w+)/g), exitCode };
    };
    const [project, nested, extending, named] = await Promise.all([
      calls("m.jsx"),
      calls("nested/n.jsx"),
      calls("extending/e.jsx"),
      calls("--tsconfig-override", "named.json", "m.jsx"),
    ]);
    expect({ project, nested, extending, named }).toEqual({
      project: { calls: ['stated("div"'], exitCode: 0 },
      // A tsconfig.json in a directory below keeps what it states itself, and so does the file of --tsconfig-override.
      nested: { calls: ['fromNested("div"'], exitCode: 0 },
      // What it takes with "extends" from a file of the project gives way: here the automatic runtime.
      extending: { calls: ['stated("div"', "stated(own"], exitCode: 0 },
      named: { calls: ['fromNamed("div"'], exitCode: 0 },
    });
  });

  test("a file of the project is the same file through a link to a directory", async () => {
    using dir = tempDir("jsx-stated-over-linked-tsconfig", {
      "real/tsconfig.json": JSON.stringify({ extends: "./base.json" }),
      // bunfig.toml states no fragment, so the one of this file shows that the file was read.
      "real/base.json": JSON.stringify({ compilerOptions: { ...automatic, jsxFragmentFactory: "fromBase" } }),
      "real/bunfig.toml": `jsx = "react"\njsxFactory = "stated"\n`,
      "real/m.jsx": `export const m = [<div />, <></>];`,
      // A linked tsconfig.json extends from where it really is, not from the link "real/app".
      "real/packages/app/tsconfig.json": JSON.stringify({ extends: "../../tsconfig.json" }),
      "real/packages/app/p.jsx": `export const p = [<div />, <></>];`,
    });
    const real = join(String(dir), "real");
    const link = join(String(dir), "link");
    symlinkSync(real, link, "junction");
    symlinkSync(join(real, "packages", "app"), join(real, "app"), "junction");
    const calls = async (file: string) => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "build", "--no-bundle", file],
        env: { ...bunEnv, NODE_ENV: undefined, BUN_ENV: undefined },
        cwd: real,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { calls: stdout.match(/\w+\(("div"|\w+)/g), exitCode };
    };
    const [linkToProject, linkInProject] = await Promise.all([calls(join(link, "m.jsx")), calls(join("app", "p.jsx"))]);
    const ofProject = { calls: ['stated("div"', "stated(fromBase"], exitCode: 0 };
    expect({ linkToProject, linkInProject }).toEqual({ linkToProject: ofProject, linkInProject: ofProject });
  });

  // test/aot/transpiler-parity compiles `bun main.js`, and these programs require files that don't exist at build time.
  const mainFromSource = ["-e", `import "./main.js"`];

  // A relative symlink takes a privilege on Windows.
  test.concurrent.skipIf(isWindows)("a link can come to lead to the project between two builds", async () => {
    const tsconfig = JSON.stringify({ compilerOptions: { jsx: "react", jsxFactory: "own" } });
    using dir = tempDir("jsx-stated-changed-link", {
      "tsconfig.json": tsconfig,
      "m.jsx": `console.log(<div />);`,
      "project/tsconfig.json": tsconfig,
      "project/m.jsx": `console.log(<div />);`,
      "project/main.js": `
        import { rmSync, symlinkSync } from "node:fs";
        for (const target of ["..", "."]) {
          symlinkSync(target, "linked");
          // The directory is read again to look for the file.
          try { require("./linked/missing.js"); } catch {}
          const { outputs } = await Bun.build({ entrypoints: ["linked/m.jsx"], jsx: { factory: "stated" } });
          console.log((await outputs[0].text()).match(/(\\w+)\\("div"/)[1]);
          rmSync("linked");
        }
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...mainFromSource],
      env: bunEnv,
      cwd: join(String(dir), "project"),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "own\nstated\n", stderr: "", exitCode: 0 });
  });

  // https://github.com/oven-sh/bun/issues/51816
  const cc = Bun.which("cc") || Bun.which("clang") || Bun.which("gcc");
  test.concurrent.skipIf(!isLinux || !cc)("a real path is only looked up if both state an option", async () => {
    using dir = tempDir("jsx-stated-real-path", {
      "shim.c": `
        #define _GNU_SOURCE
        #include <dlfcn.h>
        #include <stdio.h>
        char *realpath(const char *path, char *resolved) {
          dprintf(2, "%s\\n", path);
          return ((char *(*)(const char *, char *))dlsym(RTLD_NEXT, "realpath"))(path, resolved);
        }
      `,
      "tsconfig.json": JSON.stringify({ extends: "./base.json" }),
      "base.json": JSON.stringify({ compilerOptions: { jsx: "react", jsxFactory: "fromBase" } }),
      "m.jsx": `console.log(<div />);`,
      "early.js": ``,
      // The directory is read again to find the new file.
      "main.js": `
        require("./linked/early.js");
        require("node:fs").writeFileSync("late.js", "console.log('late');");
        require("./linked/late.js");
      `,
    });
    const cwd = String(dir);
    symlinkSync(".", join(cwd, "linked"));
    // With -nostdlib it has no symbol versions, so ASAN's own realpath finds it under the version it asks for.
    await Bun.$`${cc} -shared -fPIC -nostdlib -o shim.so shim.c`.cwd(cwd).env(bunEnv).quiet();
    const run = async (...args: string[]) => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), ...args],
        env: { ...bunEnv, LD_PRELOAD: [join(cwd, "shim.so"), bunEnv.LD_PRELOAD].filter(Boolean).join(":") },
        cwd,
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout, lookedUp: stderr.match(/linked\/.*\.json$/gm) ?? [], exitCode };
    };
    const [required, built, otherOption, sameOption] = await Promise.all([
      run(...mainFromSource),
      run("build", "linked/m.jsx"),
      run("build", "--jsx-fragment=stated", "linked/m.jsx"),
      run("build", "--jsx-factory=stated", "linked/m.jsx"),
    ]);
    expect({ required, built, otherOption, sameOption }).toEqual({
      required: { stdout: "late\n", lookedUp: [], exitCode: 0 },
      built: { stdout: expect.stringContaining('fromBase("div"'), lookedUp: [], exitCode: 0 },
      otherOption: { stdout: expect.stringContaining('fromBase("div"'), lookedUp: [], exitCode: 0 },
      sameOption: { stdout: expect.stringContaining('stated("div"'), lookedUp: ["linked/base.json"], exitCode: 0 },
    });
  });
});

describe("removed solid jsx runtime", () => {
  test.concurrent('bunfig.toml jsx = "solid" is an error', async () => {
    using dir = tempDir("jsx-bunfig-solid", {
      "bunfig.toml": `jsx = "solid"\n`,
      "m.jsx": `export const a = <div />;\n`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--no-bundle", "m.jsx"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toBe("");
    expect(stderr).toContain("Invalid jsx runtime, only 'react', 'react-jsx', and 'react-jsxDEV' are supported");
    expect(exitCode).toBe(1);
  });

  test.concurrent("--jsx-runtime=solid is an error", async () => {
    using dir = tempDir("jsx-flag-solid", {
      "m.jsx": `export const a = <div />;\n`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--no-bundle", "--jsx-runtime=solid", "m.jsx"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toBe("");
    expect(stderr).toContain('Invalid --jsx-runtime: "solid", expected "automatic" or "classic"');
    expect(exitCode).toBe(1);
  });
});
