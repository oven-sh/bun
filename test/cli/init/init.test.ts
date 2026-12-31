import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs, { readdirSync } from "fs";
import { bunEnv, bunExe, isWindows, normalizeBunSnapshot, tempDir, unprivilegedSpawnOptions } from "harness";
import { mkfifo } from "mkfifo";
import path from "path";
import { installEnv, TestRegistry } from "registry";
import reactTemplate from "../../../src/runtime/cli/init/react-shadcn/package.json";
import { npmAtOneMoment } from "../../_util/npm-at-one-moment";

// Whether `bun init` emits CLAUDE.md depends on a `claude` binary being on
// PATH, which varies by CI machine — disable the detection so the directory
// snapshots are stable everywhere.
const realInstallEnv = { ...bunEnv, BUN_AGENT_RULE_DISABLED: "1" };

// Every `bun init` runs `bun install`. For the tests of what `bun init` itself writes, the registry has an empty package
// for each dependency of the largest template.
const storage = tempDir("bun-init-registry", {});
const registry = new TestRegistry({ storage: String(storage) }).start();
const initEnv = { ...installEnv(String(storage), realInstallEnv), BUN_CONFIG_REGISTRY: registry.url };

beforeAll(async () => {
  const { dependencies, devDependencies, peerDependencies } = reactTemplate;
  for (const [name, range] of Object.entries({ ...dependencies, ...devDependencies, ...peerDependencies })) {
    const [major, minor = 0, patch = 0] = range.match(/\d+/g) ?? [1];
    const version = `${major}.${minor}.${patch}`;
    const manifest = { name, version };
    const tarball = `${path.posix.basename(name)}-${version}.tgz`;
    await Bun.write(
      path.join(String(storage), name, "package.json"),
      JSON.stringify({
        name,
        "dist-tags": { latest: version },
        "versions": { [version]: { ...manifest, dist: { tarball: `${registry.url}${name}/-/${tarball}` } } },
      }),
    );
    await Bun.Archive.write(
      path.join(String(storage), name, tarball),
      { "package/package.json": JSON.stringify(manifest) },
      { compress: "gzip" },
    );
  }
});

afterAll(() => {
  registry.stop();
  storage[Symbol.dispose]();
});

(isWindows ? describe : describe.concurrent)("bun init", () => {
  test("bun init works", async () => {
    await using temp = tempDir("bun-init-works", {});

    const { exited } = Bun.spawn({
      cmd: [bunExe(), "init", "-y"],
      cwd: temp,
      stdio: ["ignore", "inherit", "inherit"],
      env: initEnv,
    });

    expect(await exited).toBe(0);

    const pkg = JSON.parse(fs.readFileSync(path.join(String(temp), "package.json"), "utf8"));
    expect(pkg).toEqual({
      "name": path.basename(String(temp)).toLowerCase().replaceAll(" ", "-"),
      "module": "index.ts",
      "type": "module",
      "private": true,
      "scripts": {
        "typecheck": "bun check",
      },
      "devDependencies": {
        "@types/bun": "latest",
      },
      "peerDependencies": {
        "typescript": "^7",
      },
    });
    const readme = fs.readFileSync(path.join(String(temp), "README.md"), "utf8");
    expect(readme).toStartWith("# " + path.basename(String(temp)).toLowerCase().replaceAll(" ", "-") + "\n");
    expect(readme).toInclude("v" + Bun.version.replaceAll("-debug", ""));
    expect(readme).toInclude("index.ts");
    expect(readme).toInclude("bun check");
    expect(readme).toInclude("`bun lint`");
    expect(readme).toInclude("`bun fmt`");

    expect(fs.existsSync(path.join(String(temp), "index.ts"))).toBe(true);
    expect(fs.existsSync(path.join(String(temp), ".gitignore"))).toBe(true);
    expect(fs.readFileSync(path.join(String(temp), ".gitignore"), "utf8").split(/\r?\n/)).toEqual(
      expect.arrayContaining(["*.log", "report.[0-9]*.[0-9]*.[0-9]*.[0-9]*.json"]),
    );
    expect(fs.existsSync(path.join(String(temp), "node_modules"))).toBe(true);
    expect(fs.existsSync(path.join(String(temp), "tsconfig.json"))).toBe(true);
  }, 30_000);

  test("bun init falls back to --yes when stdin is not a TTY", async () => {
    await using temp = tempDir("bun-init-no-tty", {});

    // stdin is a pipe we never write to. Previously this hung at the template
    // menu waiting for a keystroke that never arrives.
    await using proc = Bun.spawn({
      cmd: [bunExe(), "init"],
      cwd: temp,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: initEnv,
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    // No interactive menu rendered: no "Select a project template" prompt and
    // no cursor-control escapes leaked into piped stdout.
    expect(stdout).not.toContain("Select a project template");
    expect(stdout).not.toContain("\x1b[");
    expect(stderr).not.toContain("\x1b[");
    expect(exitCode).toBe(0);

    expect(fs.existsSync(path.join(String(temp), "package.json"))).toBe(true);
    expect(fs.existsSync(path.join(String(temp), "index.ts"))).toBe(true);
    expect(fs.existsSync(path.join(String(temp), "tsconfig.json"))).toBe(true);
  }, 30_000);

  // Ctrl-D is EOF only on a POSIX tty; the Windows console has no equivalent
  // key that ends a cooked-mode read.
  test.skipIf(isWindows)("bun init exits quietly on Ctrl-D at a text prompt", async () => {
    await using temp = tempDir("bun-init-ctrl-d", {});

    const decoder = new TextDecoder();
    let output = "";
    const menu = Promise.withResolvers<void>();
    const namePrompt = Promise.withResolvers<void>();
    await using terminal = new Bun.Terminal({
      cols: 80,
      rows: 24,
      data(_, chunk: Uint8Array) {
        output += decoder.decode(chunk, { stream: true });
        if (output.includes("Select a project template")) menu.resolve();
        if (output.includes("package name")) namePrompt.resolve();
      },
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "init"],
      cwd: temp,
      env: initEnv,
      terminal,
    });
    // Fail with the child's output if it exits before a prompt we wait for.
    const exitedEarly = proc.exited.then(code => {
      throw new Error(`bun init exited before the prompt (code ${code}):\n${output}`);
    });
    exitedEarly.catch(() => {});

    await Promise.race([menu.promise, exitedEarly]);
    // "3" picks the third entry (Library) and submits it. Library is the
    // template that asks text questions.
    terminal.write("3");
    await Promise.race([namePrompt.promise, exitedEarly]);
    // The menu left raw mode before the text prompt printed, so Ctrl-D on the
    // empty line is EOF.
    terminal.write("\x04");

    const exitCode = await proc.exited;
    expect(output).not.toContain("An internal error occurred");
    expect(output).not.toContain("EndOfStream");
    expect(exitCode).toBe(0);
    expect(fs.existsSync(path.join(String(temp), "package.json"))).toBe(false);
  });

  test.skipIf(isWindows)("bun init marks the selection without color and confirms a pick by number", async () => {
    await using temp = tempDir("bun-init-menu", {});

    const decoder = new TextDecoder();
    let output = "";
    const menu = Promise.withResolvers<void>();
    const namePrompt = Promise.withResolvers<void>();
    await using terminal = new Bun.Terminal({
      data(_, chunk: Uint8Array) {
        output += decoder.decode(chunk, { stream: true });
        if (output.includes("Library")) menu.resolve();
        if (output.includes("package name")) namePrompt.resolve();
      },
    });
    await using proc = Bun.spawn({ cmd: [bunExe(), "init"], cwd: temp, env: initEnv, terminal });

    await Promise.race([menu.promise, proc.exited]);
    terminal.write("3");
    await Promise.race([namePrompt.promise, proc.exited]);

    expect(Bun.stripANSI(output).trim().split(/\r?\n/).slice(0, -1)).toEqual([
      "? Select a project template - Press return to submit.",
      ">   Blank",
      "    React",
      "    Library",
      "✓ Select a project template: Library",
    ]);
  });

  test("bun init in folder", async () => {
    await using temp = tempDir("bun-init-in-folder", {
      "mydir": {
        "index.ts": "// mydir/index.ts",
        "README.md": "// mydir/README.md",
        ".gitignore": "// mydir/.gitignore",
        "package.json": '{ "name": "mydir" }',
        "tsconfig.json": "// mydir/tsconfig.json",
      },
    });
    const { exited } = Bun.spawn({
      cmd: [bunExe(), "init", "-y", "mydir"],
      cwd: temp,
      stdio: ["ignore", "inherit", "inherit"],
      env: initEnv,
    });
    expect(await exited).toBe(0);
    expect(readdirSync(temp).sort()).toEqual(["mydir"]);
    expect(readdirSync(path.join(String(temp), "mydir")).sort()).toMatchInlineSnapshot(`
    [
      ".gitignore",
      "README.md",
      "bun.lock",
      "index.ts",
      "node_modules",
      "package.json",
      "tsconfig.json",
    ]
  `);
  });

  test("bun init error rather than overwriting file", async () => {
    await using temp = tempDir("bun-init-error-rather-than-overwriting-file", {
      "mydir": "don't delete me!!!",
    });
    const { exited } = Bun.spawn({
      cmd: [bunExe(), "init", "-y", "mydir"],
      cwd: temp,
      stdio: ["ignore", "pipe", "pipe"],
      env: initEnv,
    });
    expect(await exited).not.toBe(0);
    expect(readdirSync(temp).sort()).toEqual(["mydir"]);
    expect(await Bun.file(path.join(String(temp), "mydir")).text()).toBe("don't delete me!!!");
  });

  test("bun init utf-8", async () => {
    await using temp = tempDir("bun-init-utf-8", {});
    const { exited } = Bun.spawn({
      cmd: [bunExe(), "init", "-y", "u t f ∞™/subpath"],
      cwd: temp,
      stdio: ["ignore", "inherit", "inherit"],
      env: initEnv,
    });
    expect(await exited).toBe(0);
    expect(readdirSync(temp).sort()).toEqual(["u t f ∞™"]);
    expect(readdirSync(path.join(String(temp), "u t f ∞™")).sort()).toEqual(["subpath"]);
    expect(readdirSync(path.join(String(temp), "u t f ∞™/subpath")).sort()).toMatchInlineSnapshot(`
    [
      ".gitignore",
      "README.md",
      "bun.lock",
      "index.ts",
      "node_modules",
      "package.json",
      "tsconfig.json",
    ]
  `);
  });

  test("bun init twice", async () => {
    await using temp = tempDir("bun-init-twice", {});
    const { exited } = Bun.spawn({
      cmd: [bunExe(), "init", "-y", "mydir"],
      cwd: temp,
      stdio: ["ignore", "inherit", "inherit"],
      env: initEnv,
    });
    expect(await exited).toBe(0);
    expect(readdirSync(temp).sort()).toEqual(["mydir"]);
    expect(readdirSync(path.join(String(temp), "mydir")).sort()).toMatchInlineSnapshot(`
    [
      ".gitignore",
      "README.md",
      "bun.lock",
      "index.ts",
      "node_modules",
      "package.json",
      "tsconfig.json",
    ]
  `);
    await Bun.write(path.join(String(temp), "mydir/index.ts"), "my edited index.ts");
    await Bun.write(path.join(String(temp), "mydir/README.md"), "my edited README.md");
    await Bun.write(path.join(String(temp), "mydir/.gitignore"), "my edited .gitignore");
    await Bun.write(
      path.join(String(temp), "mydir/package.json"),
      JSON.stringify({
        ...(await Bun.file(path.join(String(temp), "mydir/package.json")).json()),
        name: "my edited package.json",
      }),
    );
    await Bun.write(path.join(String(temp), "mydir/tsconfig.json"), `my edited tsconfig.json`);
    const { exited: exited2, stderr } = Bun.spawn({
      cmd: [bunExe(), "init", "mydir"],
      cwd: temp,
      stdio: ["ignore", "pipe", "pipe"],
      env: initEnv,
    });
    expect(await exited2).toBe(0);
    // stdin is "ignore" (not a TTY), so this run behaves like `-y` and the
    // "package.json already exists" note is suppressed just as it is for `-y`.
    expect(await stderr.text()).toMatchInlineSnapshot(`""`);
    expect(await exited2).toBe(0);
    expect(readdirSync(temp).sort()).toEqual(["mydir"]);
    expect(readdirSync(path.join(String(temp), "mydir")).sort()).toMatchInlineSnapshot(`
    [
      ".gitignore",
      "README.md",
      "bun.lock",
      "index.ts",
      "node_modules",
      "package.json",
      "tsconfig.json",
    ]
  `);
    expect(await Bun.file(path.join(String(temp), "mydir/index.ts")).text()).toMatchInlineSnapshot(
      `"my edited index.ts"`,
    );
    expect(await Bun.file(path.join(String(temp), "mydir/README.md")).text()).toMatchInlineSnapshot(
      `"my edited README.md"`,
    );
    expect(await Bun.file(path.join(String(temp), "mydir/.gitignore")).text()).toMatchInlineSnapshot(
      `"my edited .gitignore"`,
    );
    expect(await Bun.file(path.join(String(temp), "mydir/package.json")).json()).toMatchInlineSnapshot(`
    {
      "devDependencies": {
        "@types/bun": "latest",
      },
      "module": "index.ts",
      "name": "my edited package.json",
      "peerDependencies": {
        "typescript": "^7",
      },
      "private": true,
      "scripts": {
        "typecheck": "bun check",
      },
      "type": "module",
    }
  `);
    expect(await Bun.file(path.join(String(temp), "mydir/tsconfig.json")).text()).toMatchInlineSnapshot(
      `"my edited tsconfig.json"`,
    );
  });

  test("bun init replaces a non-object dependencies field in an existing package.json", async () => {
    // A dependencies field that is not an object is garbage for every package
    // manager. `bun init` used to crash on it instead of filling in its own
    // entries.
    await using temp = tempDir("bun-init-non-object-deps", {
      "package.json": JSON.stringify({ name: "x", devDependencies: "nope", peerDependencies: null }),
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "init", "-y"],
      cwd: temp,
      stdio: ["ignore", "pipe", "pipe"],
      env: initEnv,
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toMatchObject({ exitCode: 0 });

    expect(await Bun.file(path.join(String(temp), "package.json")).json()).toEqual({
      name: "x",
      scripts: { typecheck: "bun check" },
      devDependencies: { "@types/bun": "latest" },
      peerDependencies: { typescript: "^7" },
      module: "index.ts",
      type: "module",
      private: true,
    });
  }, 30_000);

  test("bun init writes a typecheck script that is the type checker where `bun check` is a script", async () => {
    await using temp = tempDir("bun-init-check-script", {
      "package.json": JSON.stringify({ name: "x", scripts: { check: "echo mine" } }),
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "init", "-y"],
      cwd: temp,
      stdio: ["ignore", "pipe", "pipe"],
      env: initEnv,
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toMatchObject({ exitCode: 0 });

    expect((await Bun.file(path.join(String(temp), "package.json")).json()).scripts).toEqual({
      check: "echo mine",
      typecheck: "bun --check",
    });
  }, 30_000);

  test("bun init --react works", async () => {
    await using temp = tempDir("bun-init--react-works", {});

    const { exited } = Bun.spawn({
      cmd: [bunExe(), "init", "--react"],
      cwd: temp,
      stdio: ["ignore", "inherit", "inherit"],
      env: initEnv,
    });

    expect(await exited).toBe(0);

    const pkg = JSON.parse(fs.readFileSync(path.join(String(temp), "package.json"), "utf8"));
    expect(pkg).toHaveProperty("dependencies.react");
    expect(pkg).toHaveProperty("dependencies.react-dom");
    expect(pkg).toHaveProperty("devDependencies.@types/react");
    expect(pkg).toHaveProperty("devDependencies.@types/react-dom");
    expect(pkg.peerDependencies).toEqual({ typescript: "^7" });

    expect(fs.existsSync(path.join(String(temp), "src"))).toBe(true);
    expect(fs.existsSync(path.join(String(temp), "src/index.ts"))).toBe(true);
    expect(fs.existsSync(path.join(String(temp), "tsconfig.json"))).toBe(true);
  }, 30_000);

  test("bun init --react=tailwind works", async () => {
    await using temp = tempDir("bun-init--react=tailwind-works", {});

    const { exited } = Bun.spawn({
      cmd: [bunExe(), "init", "--react=tailwind"],
      cwd: temp,
      stdio: ["ignore", "inherit", "inherit"],
      env: initEnv,
    });

    expect(await exited).toBe(0);

    const pkg = JSON.parse(fs.readFileSync(path.join(String(temp), "package.json"), "utf8"));
    expect(pkg).toHaveProperty("dependencies.react");
    expect(pkg).toHaveProperty("dependencies.react-dom");
    expect(pkg).toHaveProperty("devDependencies.@types/react");
    expect(pkg).toHaveProperty("devDependencies.@types/react-dom");
    expect(pkg).toHaveProperty("dependencies.bun-plugin-tailwind");
    expect(pkg.peerDependencies).toEqual({ typescript: "^7" });

    expect(fs.existsSync(path.join(String(temp), "src"))).toBe(true);
    expect(fs.existsSync(path.join(String(temp), "src/index.ts"))).toBe(true);
  }, 30_000);

  test("bun init --react=shadcn works", async () => {
    await using temp = tempDir("bun-init--react=shadcn-works", {});

    const { exited } = Bun.spawn({
      cmd: [bunExe(), "init", "--react=shadcn"],
      cwd: temp,
      stdio: ["ignore", "inherit", "inherit"],
      env: initEnv,
    });

    expect(await exited).toBe(0);

    const pkg = JSON.parse(fs.readFileSync(path.join(String(temp), "package.json"), "utf8"));
    expect(pkg).toHaveProperty("dependencies.react");
    expect(pkg).toHaveProperty("dependencies.react-dom");
    expect(pkg).toHaveProperty("dependencies.@radix-ui/react-slot");
    expect(pkg).toHaveProperty("dependencies.class-variance-authority");
    expect(pkg).toHaveProperty("dependencies.clsx");
    expect(pkg).toHaveProperty("dependencies.bun-plugin-tailwind");
    expect(pkg.peerDependencies).toEqual({ typescript: "^7" });

    expect(fs.existsSync(path.join(String(temp), "src"))).toBe(true);
    expect(fs.existsSync(path.join(String(temp), "src/index.ts"))).toBe(true);
    expect(fs.existsSync(path.join(String(temp), "src/components"))).toBe(true);
    expect(fs.existsSync(path.join(String(temp), "src/components/ui"))).toBe(true);
  }, 30_000);

  test.each(["--react", "--react=tailwind", "--react=shadcn"])(
    "bun init %s writes the same [lint] section to bunfig.toml as bun lint --init",
    async flag => {
      await using temp = tempDir("bun-init-lint-section", { "alone/a.js": "" });
      const run = async (cwd: string, ...args: string[]) => {
        await using proc = Bun.spawn({
          cmd: [bunExe(), ...args],
          cwd,
          stdio: ["ignore", "pipe", "inherit"],
          env: initEnv,
        });
        const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
        return { stdout, exitCode };
      };
      expect((await run(path.join(String(temp), "alone"), "lint", "--init")).exitCode).toBe(0);
      expect((await run(String(temp), "init", flag, "app")).exitCode).toBe(0);
      expect(fs.readFileSync(path.join(String(temp), "app/bunfig.toml"), "utf8")).toEndWith(
        'env = "BUN_PUBLIC_*"\n\n' + fs.readFileSync(path.join(String(temp), "alone/bunfig.toml"), "utf8"),
      );
      expect(await run(path.join(String(temp), "app"), "lint", "--init")).toEqual({
        stdout: "bunfig.toml already has a [lint] section\n",
        exitCode: 0,
      });
      expect(fs.readFileSync(path.join(String(temp), "app/README.md"), "utf8")).toInclude("`bun lint`");
    },
    30_000,
  );

  test.each(["--react", "--react=tailwind", "--react=shadcn"])(
    "bun init %s writes a server that is in development under --hot and --watch, unless NODE_ENV is production",
    async flag => {
      await using temp = tempDir("bun-init-server-mode", {});
      const run = async (NODE_ENV: string | undefined, ...args: string[]) => {
        await using proc = Bun.spawn({
          cmd: [bunExe(), ...args],
          cwd: temp,
          stdio: ["ignore", "pipe", "pipe"],
          env: { ...initEnv, PORT: "0", NODE_ENV },
          // --watch starts a process that crashed again.
          timeout: 25_000,
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        return { NODE_ENV, args, stdout: stdout.replace(/🚀.*\n/, "").trim(), stderr, exitCode };
      };
      expect(await run(undefined, "init", flag)).toMatchObject({ exitCode: 0 });
      expect(JSON.parse(fs.readFileSync(path.join(String(temp), "package.json"), "utf8")).scripts).toMatchObject({
        dev: "bun --hot src/index.ts",
        start: "NODE_ENV=production bun src/index.ts",
      });
      fs.appendFileSync(path.join(String(temp), "src/index.ts"), "export { server };\n");
      const build = ["build", "--target=bun", "--production", "--external=*.html", "--outfile=src/built.js"];
      expect(await run(undefined, ...build, "src/index.ts")).toMatchObject({ exitCode: 0 });
      // --hot and --watch keep the process after an error.
      const mode = `console.log(await import(process.argv[2]).then(it => it.server.development, String));`;
      fs.writeFileSync(path.join(String(temp), "mode.ts"), mode + "process.exit(0);");

      const rows = [
        [undefined, ["--hot", "mode.ts", "./src/index.ts"], "true"],
        [undefined, ["--watch", "mode.ts", "./src/index.ts"], "true"],
        [undefined, ["mode.ts", "./src/index.ts"], "false"],
        ["development", ["mode.ts", "./src/index.ts"], "false"],
        ["production", ["--hot", "mode.ts", "./src/index.ts"], "false"],
        [undefined, ["--watch", "mode.ts", "./src/built.js"], "false"],
      ] as const;
      expect(await Promise.all(rows.map(([NODE_ENV, args]) => run(NODE_ENV, ...args)))).toMatchObject(
        rows.map(([NODE_ENV, args, stdout]) => ({ NODE_ENV, args, stdout, exitCode: 0 })),
      );
    },
    30_000,
  );

  test.each(["--react=tailwind", "--react=shadcn"])(
    "bun init %s writes a build script that builds for production and inlines BUN_PUBLIC_ variables",
    async flag => {
      await using temp = tempDir("bun-init-build-script", {});
      const run = async (env: Record<string, string>, ...args: string[]) => {
        await using proc = Bun.spawn({
          cmd: [bunExe(), ...args],
          cwd: temp,
          stdio: ["ignore", "pipe", "pipe"],
          env: { ...initEnv, NODE_ENV: undefined, ...env },
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        return { stdout, stderr, exitCode };
      };
      expect(await run({}, "init", flag)).toMatchObject({ exitCode: 0 });
      for (const [file, text] of Object.entries({
        "node_modules/bun-plugin-tailwind/index.js": `export default { name: "tailwind", setup() {} };`,
        "node_modules/react/jsx-runtime.js": `export const jsx = () => "jsx";`,
        "node_modules/react/jsx-dev-runtime.js": `export const jsxDEV = () => "jsxDEV";`,
        "src/index.html": `<script type="module" src="./frontend.tsx"></script>`,
        "src/frontend.tsx": `console.log(process.env.NODE_ENV, <p />, process.env.BUN_PUBLIC_A, process.env.PRIVATE_A);`,
      })) {
        await Bun.write(path.join(String(temp), file), text);
      }

      expect(await run({ BUN_PUBLIC_A: "a", PRIVATE_A: "a" }, "--bun", "run", "build")).toMatchObject({ exitCode: 0 });
      const [bundle] = new Bun.Glob("dist/*.js").scanSync({ cwd: String(temp), absolute: true });
      expect(await run({}, bundle)).toEqual({ stdout: "production jsx a undefined\n", stderr: "", exitCode: 0 });
    },
    30_000,
  );

  // Every template declares `typescript: "^7"`, so the `bun install` that
  // `bun init` runs installs TypeScript 7. Typecheck and build with that
  // exact install. https://github.com/oven-sh/bun/issues/33050
  test.each(["-y", "--react", "--react=tailwind", "--react=shadcn"])(
    "bun init %s installs TypeScript 7, typechecks, and builds",
    async flag => {
      await using temp = tempDir(`bun-init-ts7${flag.replace(/[^a-z]+/g, "-")}`, {});

      await using init = Bun.spawn({
        cmd: [bunExe(), "init", flag],
        cwd: temp,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...realInstallEnv, ...npmAtOneMoment() },
      });
      const [initStdout, initStderr, initExited] = await Promise.all([
        init.stdout.text(),
        init.stderr.text(),
        init.exited,
      ]);
      expect({ initStdout, initStderr, initExited }).toMatchObject({ initExited: 0 });

      const tsPkg = JSON.parse(
        fs.readFileSync(path.join(String(temp), "node_modules/typescript/package.json"), "utf8"),
      );
      expect(tsPkg.version).toStartWith("7.");

      // TypeScript 7's bin/tsc is a small ESM shim that execs the native
      // compiler from @typescript/typescript-<os>-<arch>, so running it under
      // the bun build under test is cheap, and it is what `bunx tsc` runs on a
      // machine without node.
      await using tsc = Bun.spawn({
        cmd: [bunExe(), "node_modules/typescript/bin/tsc", "--noEmit"],
        cwd: temp,
        stdio: ["ignore", "pipe", "pipe"],
        env: bunEnv,
      });
      const [tscStdout, tscStderr, tscExited] = await Promise.all([tsc.stdout.text(), tsc.stderr.text(), tsc.exited]);
      expect({ tscStdout, tscStderr, tscExited }).toMatchObject({ tscExited: 0 });

      // So does `bun check`, which is what the `typecheck` script of every template runs.
      // bun-plugin-tailwind's `bun` peer dep links a node_modules/.bin/bun that
      // would otherwise shadow bunExe() in the nested `bun check`, so pass --bun.
      await using check = Bun.spawn({
        cmd: [bunExe(), "--bun", "run", "typecheck"],
        cwd: temp,
        stdio: ["ignore", "pipe", "pipe"],
        env: bunEnv,
      });
      const [checkStdout, checkStderr, checkExited] = await Promise.all([
        check.stdout.text(),
        check.stderr.text(),
        check.exited,
      ]);
      expect({ checkStdout, checkStderr, checkExited }).toMatchObject({ checkStdout: "", checkExited: 0 });

      // `bun lint` reports nothing, not even a warning, and `bun fmt` has nothing to change.
      await using lint = Bun.spawn({
        cmd: [bunExe(), "lint", "-f", "json"],
        cwd: temp,
        stdio: ["ignore", "pipe", "pipe"],
        env: bunEnv,
      });
      const [lintStdout, lintStderr, lintExited] = await Promise.all([
        lint.stdout.text(),
        lint.stderr.text(),
        lint.exited,
      ]);
      const problems = JSON.parse(lintStdout).flatMap((file: { messages: unknown[] }) => file.messages);
      expect({ problems, lintStderr, lintExited }).toMatchObject({ problems: [], lintExited: 0 });

      await using format = Bun.spawn({
        cmd: [bunExe(), "fmt", "--check"],
        cwd: temp,
        stdio: ["ignore", "pipe", "pipe"],
        env: bunEnv,
      });
      const [formatStdout, formatStderr, formatExited] = await Promise.all([
        format.stdout.text(),
        format.stderr.text(),
        format.exited,
      ]);
      expect({ formatStdout, formatStderr, formatExited }).toMatchObject({ formatExited: 0 });

      // The blank template has no `build` script; the react templates do.
      // --bun for the same reason: the script is `bun run build.ts`.
      const pkg = JSON.parse(fs.readFileSync(path.join(String(temp), "package.json"), "utf8"));
      if (pkg.scripts?.build) {
        await using build = Bun.spawn({
          cmd: [bunExe(), "--bun", "run", "build"],
          cwd: temp,
          stdio: ["ignore", "pipe", "pipe"],
          env: bunEnv,
        });
        const [buildStdout, buildStderr, buildExited] = await Promise.all([
          build.stdout.text(),
          build.stderr.text(),
          build.exited,
        ]);
        expect({ buildStdout, buildStderr, buildExited }).toMatchObject({ buildExited: 0 });
      }
    },
    180_000,
  );

  test.skipIf(isWindows)(
    "`bun fmt --check` passes on the generated CLAUDE.md",
    async () => {
      await using temp = tempDir("bun-init-claude-md", { "bin/claude": "#!/bin/sh\n" });
      fs.chmodSync(path.join(String(temp), "bin/claude"), 0o755);
      await using init = Bun.spawn({
        cmd: [bunExe(), "init", "-y", "app"],
        cwd: temp,
        stdio: ["ignore", "ignore", "inherit"],
        env: {
          ...initEnv,
          BUN_AGENT_RULE_DISABLED: undefined,
          PATH: `${path.join(String(temp), "bin")}:${bunEnv.PATH}`,
          CURSOR_AGENT_RULE_DISABLED: "1",
        },
      });
      expect(await init.exited).toBe(0);
      expect(fs.readFileSync(path.join(String(temp), "app/CLAUDE.md"), "utf8")).toStartWith("Default to using Bun");

      await using format = Bun.spawn({
        cmd: [bunExe(), "fmt", "--check", "CLAUDE.md"],
        cwd: path.join(String(temp), "app"),
        stdio: ["ignore", "pipe", "pipe"],
        env: bunEnv,
      });
      const [stdout, stderr, exitCode] = await Promise.all([format.stdout.text(), format.stderr.text(), format.exited]);
      expect({ stdout, stderr, exitCode }).toMatchObject({ exitCode: 0 });
    },
    30_000,
  );

  test("nested `bun install` output is inherited", async () => {
    // `bun init` spawns `bun install` via spawn_sync_inherit. The child must
    // inherit stdout/stderr so its output reaches the parent's pipe — a
    // previous regression left the child with closed fds 1/2 and the install
    // output was silently dropped.
    await using temp = tempDir("bun-init-inherits-install-output", {});

    await using proc = Bun.spawn({
      cmd: [bunExe(), "init", "-y"],
      cwd: temp,
      env: initEnv,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).not.toContain("EBADF");
    // `bun install` prints its own version header on startup; seeing it here
    // proves the child's stdout reached us.
    expect(stdout).toContain("bun install");
    expect(stdout).toMatch(/\bpackages? installed\b/);
    expect(fs.existsSync(path.join(String(temp), "node_modules"))).toBe(true);
    expect(exitCode).toBe(0);
  }, 30_000);

  test("bun init --minimal only creates package.json and tsconfig.json", async () => {
    // Regression test for https://github.com/oven-sh/bun/issues/26050
    // --minimal should not create .cursor/, CLAUDE.md, .gitignore, or README.md
    await using temp = tempDir("bun-init-minimal", {});

    const { exited } = Bun.spawn({
      cmd: [bunExe(), "init", "--minimal", "-y"],
      cwd: temp,
      stdio: ["ignore", "inherit", "inherit"],
      env: {
        ...initEnv,
        BUN_AGENT_RULE_DISABLED: undefined,
        // Simulate Cursor being installed via CURSOR_TRACE_ID env var
        CURSOR_TRACE_ID: "test-trace-id",
      },
    });

    expect(await exited).toBe(0);

    // Should create package.json and tsconfig.json
    expect(fs.existsSync(path.join(String(temp), "package.json"))).toBe(true);
    expect(fs.existsSync(path.join(String(temp), "tsconfig.json"))).toBe(true);

    // Should NOT create these extra files with --minimal
    expect(fs.existsSync(path.join(String(temp), "index.ts"))).toBe(false);
    expect(fs.existsSync(path.join(String(temp), ".gitignore"))).toBe(false);
    expect(fs.existsSync(path.join(String(temp), "README.md"))).toBe(false);
    expect(fs.existsSync(path.join(String(temp), "CLAUDE.md"))).toBe(false);
    expect(fs.existsSync(path.join(String(temp), ".cursor"))).toBe(false);
  });
});

(isWindows ? describe : describe.concurrent)("bun init beside what is there", () => {
  async function init(cwd: string, args: string[], options: { env?: NodeJS.Dict<string>; uid?: number } = {}) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "init", ...args],
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      env: initEnv,
      ...options,
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr: normalizeBunSnapshot(stderr, cwd), exitCode };
  }

  test.each([
    ["a missing comma", `{ "name": "mine" "scripts": {} }`, `error: Expected "," but found ""scripts""`, "1:18"],
    ["a merge marker", `{\n<<<<<<< HEAD\n  "name": "mine"\n}\n`, `error: Expected string but found "<<<<<<<"`, "2:1"],
    ["a brace too many", `{ "name": "mine" }, "scripts": {} }`, "error: Unexpected ,", "1:19"],
    ["an array at the root", `["mine"]`, "error: package.json root must be an object", "1:1"],
  ])("keeps a package.json with %s, and writes nothing", async (_, contents, message, position) => {
    using temp = tempDir("bun-init-unparsable", { "package.json": contents });
    const { stdout, stderr, exitCode } = await init(String(temp), ["-y"]);

    expect(stderr.split("\n").slice(-2)).toEqual([message, `    at <dir>/package.json:${position}`]);
    expect(stdout).toBe("");
    expect(fs.readFileSync(path.join(String(temp), "package.json"), "utf8")).toBe(contents);
    expect(readdirSync(String(temp))).toEqual(["package.json"]);
    expect(exitCode).toBe(1);
  });

  test.skipIf(isWindows).each(["200", "444"])("keeps a package.json of mode %s", async mode => {
    using temp = tempDir("bun-init-package-json-mode", { "package.json": `{ "name": "mine" }` });
    using unprivileged = unprivilegedSpawnOptions(String(temp));
    fs.chmodSync(path.join(String(temp), "package.json"), parseInt(mode, 8));

    expect(await init(String(temp), ["-y"], unprivileged)).toEqual({
      stdout: "",
      stderr: "error: could not open package.json: EACCES",
      exitCode: 1,
    });
    fs.chmodSync(path.join(String(temp), "package.json"), 0o644);
    expect(fs.readFileSync(path.join(String(temp), "package.json"), "utf8")).toBe(`{ "name": "mine" }`);
  });

  test.each([
    ["is empty", "", {}],
    ["has only white space", " \n", {}],
    ["has only a byte order mark", "\uFEFF", {}],
    ["has only the byte order mark of UTF-16", Buffer.from("\uFEFF", "utf16le"), {}],
    ["ends with a comment", `{ "mine": 1, } // mine`, { mine: 1 }],
    ["is UTF-16", Buffer.from(`\uFEFF{ "mine": 1 }\r\n`, "utf16le"), { mine: 1 }],
  ])("fills in a package.json that %s", async (_, contents, kept) => {
    using temp = tempDir("bun-init-fills-in", { "package.json": contents });
    const { exitCode } = await init(String(temp), ["-y", "--minimal"]);

    expect(JSON.parse(fs.readFileSync(path.join(String(temp), "package.json"), "utf8"))).toEqual({
      ...kept,
      devDependencies: { "@types/bun": "latest" },
    });
    expect(exitCode).toBe(0);
  });

  test.skipIf(isWindows).each([
    ["package.json", [], []],
    [".gitignore", ["package.json"], []],
    ["index.ts", ["package.json", ".gitignore"], []],
    ["tsconfig.json", ["package.json"], ["--minimal"]],
    ["README.md", ["package.json", ".gitignore", "index.ts", "tsconfig.json"], []],
    ["src/index.ts", ["package.json", ".gitignore", "tsconfig.json", "README.md"], [], `{ "main": "src/index.ts" }`],
  ])("fails if it cannot create %s", async (file, existing, flags, contents = "{}") => {
    using temp = tempDir("bun-init-read-only", { app: Object.fromEntries(existing.map(name => [name, contents])) });
    using unprivileged = unprivilegedSpawnOptions(String(temp));
    const app = path.join(String(temp), "app");
    fs.chmodSync(app, 0o555);
    try {
      expect(await init(app, ["-y", ...flags], unprivileged)).toEqual({
        stdout: "",
        stderr: `error: could not write ${file}: EACCES`,
        exitCode: 1,
      });
    } finally {
      fs.chmodSync(app, 0o755);
    }
  });

  // No file can grow under `ulimit -f 0`.
  test.skipIf(isWindows)("fails if it cannot write into package.json", async () => {
    using temp = tempDir("bun-init-write-fails", { "package.json": "{}" });
    await using proc = Bun.spawn({
      cmd: ["sh", "-c", `trap '' XFSZ; ulimit -f 0 && exec "$0" init -y`, bunExe()],
      cwd: String(temp),
      stdio: ["ignore", "ignore", "pipe"],
      env: initEnv,
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("error: could not write package.json: EFBIG\n");
    expect(readdirSync(String(temp))).toEqual(["package.json"]);
    expect(exitCode).toBe(1);
  });

  test.skipIf(isWindows).each([
    ["is a folder", "lib/"],
    ["is a link that leads nowhere", "link"],
    ["is behind a link that leads nowhere", "link/index.js"],
    ["is behind a link that leads to itself", "loop/index.js"],
    ["is behind a file", "file/index.js"],
    ["is too long", Buffer.alloc(300, "a") + ".js"],
  ])('passes over a "main" that %s', async (_, main) => {
    using temp = tempDir("bun-init-main", { "package.json": JSON.stringify({ main }), "file": "mine" });
    fs.symlinkSync("built/later", path.join(String(temp), "link"));
    fs.symlinkSync("loop", path.join(String(temp), "loop"));
    const { stderr, exitCode } = await init(String(temp), ["-y"]);

    expect(stderr).not.toContain("error");
    expect(fs.existsSync(path.join(String(temp), "README.md"))).toBe(true);
    expect(exitCode).toBe(0);
  });

  test.skipIf(isWindows).each([
    ["package.json", 1],
    [".gitignore", 0],
    ["tsconfig.json", 0],
    ["README.md", 0],
  ])("does not write through a %s that is a link to nowhere", async (file, expected) => {
    using temp = tempDir("bun-init-dangling-link", { app: {} });
    fs.symlinkSync("../outside", path.join(String(temp), "app", file));
    const { exitCode } = await init(path.join(String(temp), "app"), ["-y"]);

    expect(readdirSync(String(temp))).toEqual(["app"]);
    expect(exitCode).toBe(expected);
  });

  test.each(["-y", "--react"])("bun init %s fails if `bun install` does", async flag => {
    using temp = tempDir("bun-init-install-fails", {
      "package.json": JSON.stringify({ dependencies: { missing: "file:./missing" } }),
    });
    const { stdout, stderr, exitCode } = await init(String(temp), [flag]);

    expect(stderr.split("\n").slice(-2)).toEqual([
      "error: bun install failed",
      "note: the project's files were written. run bun install once the error is fixed",
    ]);
    expect(stdout).not.toContain("New project configured");
    expect(fs.existsSync(path.join(String(temp), "tsconfig.json"))).toBe(true);
    expect(exitCode).toBe(1);
  });

  test.each(["", " \n"])("bun init --react fills in a package.json of %j", async contents => {
    using temp = tempDir("bun-init-react-blank", { "package.json": contents });
    const { stdout, exitCode } = await init(String(temp), ["--react"]);

    expect(stdout).toContain(" + package.json");
    expect(await Bun.file(path.join(String(temp), "package.json")).json()).toHaveProperty("scripts.dev");
    expect(exitCode).toBe(0);
  });

  test.skipIf(isWindows)("bun init --react does not wait for a package.json that is a FIFO", async () => {
    using temp = tempDir("bun-init-react-fifo", {});
    mkfifo(path.join(String(temp), "package.json"));
    const { stderr, exitCode } = await init(String(temp), ["--react"]);

    expect(stderr).toBe("error: package.json is not a file");
    expect(fs.readdirSync(String(temp))).toEqual(["package.json"]);
    expect(exitCode).toBe(1);
  });

  test("bun init --react keeps a README.md, and a package.json that it cannot write to", async () => {
    using temp = tempDir("bun-init-react-existing", { "README.md": "mine", "package.json": "{}" });
    using unprivileged = isWindows ? undefined : unprivilegedSpawnOptions(String(temp));
    fs.chmodSync(path.join(String(temp), "package.json"), 0o444);
    const env = { ...initEnv, BUN_INSTALL_CACHE_DIR: path.join(String(temp), ".cache") };
    const { stdout, exitCode } = await init(String(temp), ["--react"], { ...unprivileged, env });

    expect(stdout).toContain(" ○ README.md (already exists, skipping)");
    expect(stdout).toContain(" ○ package.json (already exists, skipping)");
    expect(fs.readFileSync(path.join(String(temp), "README.md"), "utf8")).toBe("mine");
    expect(exitCode).toBe(0);
  });
});
