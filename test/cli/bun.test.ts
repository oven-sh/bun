import { spawnSync } from "bun";
import { dlopen, FFIType } from "bun:ffi";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  compileFixture,
  isDebug,
  isLinux,
  isMusl,
  isWindows,
  tempDir,
  tempDirWithFiles,
} from "harness";
import { mkfifo } from "mkfifo";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installEnv, TestRegistry, toml } from "registry";

describe("bun", () => {
  describe("NO_COLOR", () => {
    for (const value of ["1", "0", "foo", " "]) {
      test(`respects NO_COLOR=${JSON.stringify(value)} to disable color`, () => {
        const { stdout } = spawnSync({
          cmd: [bunExe()],
          env: {
            NO_COLOR: value,
          },
        });
        expect(stdout.toString()).not.toMatch(/\u001b\[\d+m/);
      });
    }
    for (const value of ["", undefined]) {
      // TODO: need a way to fake a tty in order to test this,
      // and cannot use FORCE_COLOR since that will always override NO_COLOR.
      test.todo(`respects NO_COLOR=${JSON.stringify(value)} to enable color`, () => {
        const { stdout } = spawnSync({
          cmd: [bunExe()],
          env:
            value === undefined
              ? {}
              : {
                  NO_COLOR: value,
                },
        });
        expect(stdout.toString()).toMatch(/\u001b\[\d+m/);
      });
    }
  });

  // #39762: a piped stream must not get ANSI codes because the other stream
  // is a TTY. `bun test | pbcopy` copied raw escape codes to the clipboard
  // since stderr (a TTY) forced colors onto the piped stdout.
  //
  // openpty via bun:ffi so one stdio fd can be a real TTY while the other is
  // a pipe. glibc keeps openpty in libutil; musl and macOS keep everything in
  // libc. Same pattern as test/js/bun/terminal/terminal-spawn.test.ts.
  describe.skipIf(isWindows)("per-stream color detection", () => {
    const colorEnv = {
      ...bunEnv,
      NO_COLOR: undefined,
      FORCE_COLOR: undefined,
      TERM: "xterm-256color",
    };

    const openptyDecl = {
      openpty: {
        args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr],
        returns: FFIType.i32,
      },
    } as const;
    const closeDecl = {
      close: { args: [FFIType.i32], returns: FFIType.i32 },
    } as const;

    function openPty(): { slave: number; close(): void } {
      const lib =
        process.platform === "darwin"
          ? dlopen("libc.dylib", { ...openptyDecl, ...closeDecl })
          : isMusl
            ? dlopen(process.arch === "arm64" ? "libc.musl-aarch64.so.1" : "libc.musl-x86_64.so.1", {
                ...openptyDecl,
                ...closeDecl,
              })
            : dlopen("libutil.so.1", openptyDecl);
      const libc = process.platform === "darwin" || isMusl ? lib : dlopen("libc.so.6", closeDecl);

      const masterBuf = new Int32Array(1);
      const slaveBuf = new Int32Array(1);
      expect((lib.symbols as any).openpty(masterBuf, slaveBuf, null, null, null)).toBe(0);
      return {
        slave: slaveBuf[0],
        close() {
          (libc.symbols as any).close(masterBuf[0]);
          (libc.symbols as any).close(slaveBuf[0]);
        },
      };
    }

    test.concurrent("piped stdout stays plain when stderr is a tty", async () => {
      const pty = openPty();
      try {
        await using proc = Bun.spawn({
          cmd: [bunExe(), "-e", "console.log({ a: 1 })"],
          env: colorEnv,
          stdin: "ignore",
          stdout: "pipe",
          stderr: pty.slave,
        });
        const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
        expect(stdout).not.toMatch(/\u001b\[/);
        expect(stdout).toContain("a: 1");
        expect(exitCode).toBe(0);
      } finally {
        pty.close();
      }
    });

    test.concurrent("piped stderr stays plain when stdout is a tty", async () => {
      const pty = openPty();
      try {
        await using proc = Bun.spawn({
          cmd: [bunExe(), "-e", "console.error({ a: 1 })"],
          env: colorEnv,
          stdin: "ignore",
          stdout: pty.slave,
          stderr: "pipe",
        });
        const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
        expect(stderr).not.toMatch(/\u001b\[/);
        expect(stderr).toContain("a: 1");
        expect(exitCode).toBe(0);
      } finally {
        pty.close();
      }
    });

    // Guard against overcorrection: a stream that is itself a TTY keeps
    // colors.
    test.concurrent("a tty stdout still gets colors", async () => {
      let output = "";
      const decoder = new TextDecoder();
      await using terminal = new Bun.Terminal({
        data(_t, chunk: Uint8Array) {
          output += decoder.decode(chunk, { stream: true });
        },
      });
      const proc = Bun.spawn({
        cmd: [bunExe(), "-e", "console.log({ a: 1 })"],
        env: colorEnv,
        terminal,
      });
      await proc.exited;
      // PTY data can still be in flight after waitpid. Poll with a deadline
      // (below the 5s test timeout) so a regression fails here with the
      // captured output, not by timeout.
      const deadline = Date.now() + 2_000;
      while (!/\u001b\[\d+m/.test(output) && Date.now() < deadline) {
        await Bun.sleep(10);
      }
      expect(output).toMatch(/\u001b\[\d+m/);
    });
  });

  describe("revision", () => {
    test("revision generates version numbers correctly", () => {
      var { stdout, exitCode } = Bun.spawnSync({
        cmd: [bunExe(), "--version"],
        env: bunEnv,
        stderr: "inherit",
      });
      var version = stdout.toString().trim();

      var { stdout, exitCode } = Bun.spawnSync({
        cmd: [bunExe(), "--revision"],
        env: bunEnv,
        stderr: "inherit",
      });
      var revision = stdout.toString().trim();

      expect(exitCode).toBe(0);
      expect(revision).toStartWith(version);
      // https://semver.org/#is-there-a-suggested-regular-expression-regex-to-check-a-semver-string
      expect(revision).toMatch(
        /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/,
      );
    });
  });
  // Needs sh and a FIFO. The tests of `bun fmt` and `bun lint` close a pipe early on Windows too.
  describe.skipIf(isWindows).concurrent("standard output that cannot be written", () => {
    const registry = new TestRegistry();
    let installed: string;

    beforeAll(async () => {
      registry.start();
      registry.advisories.add("no-deps", { vulnerable_versions: "<1.0.1" });
      installed = tempDirWithFiles("lost-stdout-installed", {
        "bunfig.toml": await registry.authBunfig("someone"),
        "package.json": JSON.stringify({
          name: "root",
          version: "1.0.0",
          workspaces: ["app"],
          dependencies: { "app": "workspace:*", "lifecycle-postinstall": "1.0.0", "no-deps": "1.0.0" },
          scripts: { go: "true" },
        }),
        "app/package.json": JSON.stringify({ name: "app", version: "1.0.0", scripts: { go: "echo go" } }),
        "index.js": `console.log("hello");`,
        "a.test.js": `test("logs", () => console.log("hello"));`,
        "b.test.js": `test("logs", () => console.log("hello"));`,
        "README.md": "# hello",
        "scanner.js": `export const scanner = { version: "1", scan: () => [] };`,
        "scans.toml": toml({ install: { security: { scanner: "./scanner.js" } } }),
        "dry.toml": toml({ install: { dryRun: true } }),
      });
      fs.copyFileSync(
        join(import.meta.dir, "install/fixtures/workspace-name-dist-tag.lockb"),
        join(installed, "a.lockb"),
      );
      // `bun completions` installs bunx unless it finds one.
      fs.symlinkSync(bunExe(), join(installed, isDebug ? "bunx-debug" : "bunx"));
      await using install = Bun.spawn({
        cmd: [bunExe(), "install"],
        env: installEnv(installed),
        cwd: installed,
        stdout: "ignore",
        stderr: "pipe",
      });
      expect({ stderr: await install.stderr.text(), exitCode: await install.exited }).toMatchObject({ exitCode: 0 });
    });
    afterAll(() => registry.stop());
    afterAll(() => fs.rmSync(installed, { recursive: true, force: true }));

    /** `"$0" "$@"` in `script` is the command. */
    function inShell(script: string, args: string[]) {
      const dir = tempDir("lost-stdout", {});
      const cwd = String(dir);
      fs.cpSync(installed, cwd, { recursive: true, verbatimSymlinks: true });
      mkfifo(join(cwd, "fifo"));
      const proc = Bun.spawn({
        cmd: ["sh", "-c", script, bunExe(), ...args],
        env: { ...installEnv(cwd), HOME: cwd, BUN_INSTALL: cwd, SHELL: "zsh", PATH: `${cwd}:${bunEnv.PATH}` },
        cwd,
        stdout: "ignore",
        stderr: "pipe",
      });
      return {
        proc,
        async [Symbol.asyncDispose]() {
          await proc[Symbol.asyncDispose]();
          dir[Symbol.dispose]();
        },
      };
    }

    async function outcome(script: string, args: string[]) {
      await using shell = inShell(script, args);
      const [stderr, exitCode] = await Promise.all([shell.proc.stderr.text(), shell.proc.exited]);
      return { errors: stderr.match(/^error: .*/gm) ?? [], exitCode };
    }

    // With the exit code of each when the output gets through.
    const results: [string[], number][] = [
      [["--version"], 0],
      [["--revision"], 0],
      [["README.md"], 0],
      [["a.lockb"], 0],
      [["a.lockb", "--hash"], 0],
      [["add", "no-deps@2.0.0", "--dry-run"], 0],
      [["audit"], 1],
      [["audit", "--json"], 1],
      [["audit", "fix", "--json"], 0],
      [["build", "index.js"], 0],
      [["completions"], 0],
      [["dedupe", "--check"], 0],
      [["getcompletes"], 0],
      [["info", "no-deps"], 0],
      [["install", "--dry-run"], 0],
      [["outdated"], 0],
      [["prune", "--check"], 0],
      [["publish", "--dry-run"], 0],
      [["why", "no-deps"], 0],
      [["pm", "bin"], 0],
      [["pm", "cache"], 0],
      [["pm", "default-trusted"], 0],
      [["pm", "diff", "no-deps"], 0],
      [["pm", "hash"], 0],
      [["pm", "hash-print"], 0],
      [["pm", "hash-string"], 0],
      [["pm", "licenses", "--json"], 0],
      [["pm", "ls"], 0],
      [["pm", "pack", "--dry-run"], 0],
      [["pm", "pack", "--quiet"], 0],
      [["pm", "pkg", "get"], 0],
      [["pm", "pkg", "set", "a=b", "--dry-run"], 0],
      [["pm", "pkg", "set", "a=b", "--config=dry.toml"], 0],
      [["pm", "scan", "--config=scans.toml"], 0],
      [["pm", "untrusted"], 0],
      [["pm", "version"], 0],
      [["pm", "version", "patch", "--dry-run"], 0],
      [["pm", "whoami"], 0],
    ];

    // Every write to /dev/full fails with ENOSPC, as on a full disk.
    const toFullDisk = `exec "$0" "$@" > /dev/full`;

    test.skipIf(!isLinux).each(results)("fails a command that is run for its output: %j", async args => {
      expect(await outcome(toFullDisk, args)).toEqual({
        errors: ["error: Cannot write standard output: ENOSPC: No space left on device"],
        exitCode: 2,
      });
    });

    test.each(results)("is no error if the reader is gone: %j", async (args, exitCode) => {
      expect(await outcome(`exec 3<> fifo > fifo 3<&-; exec "$0" "$@"`, args)).toEqual({ errors: [], exitCode });
    });

    test
      .skipIf(!isLinux)
      .each([
        [["--help"]],
        [["install"]],
        [["build", "index.js", "--outdir=out"]],
        [["pm", "pack"]],
        [["pm", "version", "patch", "--no-git-tag-version"]],
        [["--filter=app", "go"]],
        [["run", "--parallel", "go", "go"]],
        [["index.js"]],
        [["--config=dry.toml", "--install=force", "-e", "try { require('missing') } catch {} console.log(1)"]],
        [["-p", "1"]],
        [["test"]],
        [["test", "--parallel=2"]],
      ])("does not fail a command that is run for something else: %j", async args => {
      expect(await outcome(toFullDisk, args)).toEqual({ errors: [], exitCode: 0 });
    });

    test.skipIf(!isLinux)("is reported under --watch", async () => {
      await using shell = inShell(toFullDisk, ["build", "index.js", "--watch"]);
      let stderr = "";
      for await (const chunk of shell.proc.stderr) {
        if ((stderr += Buffer.from(chunk)).endsWith("\n")) break;
      }
      expect(stderr).toBe("error: Cannot write standard output: ENOSPC: No space left on device\n");
    });

    test("is an error if it is open for reading", async () => {
      expect(await outcome(`exec "$0" "$@" 1< index.js`, ["build", "index.js"])).toEqual({
        errors: ["error: Cannot write standard output: EBADF: Bad file descriptor"],
        exitCode: 2,
      });
    });

    // As on NFS. bun-musl is statically linked: LD_PRELOAD cannot load the shim.
    test.skipIf(!isLinux || isMusl || !Bun.which("cc"))(
      "is an error if that only shows when it is closed",
      async () => {
        using dir = tempDir("lost-stdout-close", {
          "shim.c": /* c */ `
          #define _GNU_SOURCE
          #include <errno.h>
          #include <sys/stat.h>
          #include <sys/syscall.h>
          #include <unistd.h>

          int close(int fd) {
            struct stat it, out;
            int is_stdout = !fstat(fd, &it) && !fstat(1, &out) && it.st_dev == out.st_dev && it.st_ino == out.st_ino;
            int result = syscall(SYS_close, fd);
            if (is_stdout) errno = EDQUOT;
            return is_stdout ? -1 : result;
          }`,
        });
        const preload = [compileFixture(join(String(dir), "shim.c")), bunEnv.LD_PRELOAD].filter(Boolean).join(":");
        expect(await outcome(`LD_PRELOAD='${preload}' exec "$0" "$@" > out`, ["--version"])).toEqual({
          errors: ["error: Cannot write standard output: EDQUOT: Disk quota exceeded"],
          exitCode: 2,
        });
      },
    );

    test("is no error if it is closed", async () => {
      expect(await outcome(`exec "$0" "$@" >&-`, ["build", "index.js"])).toEqual({ errors: [], exitCode: 0 });
    });
  });

  describe("getcompletes", () => {
    test("getcompletes should not panic and should not be empty", () => {
      const { stdout, exitCode } = spawnSync({
        cmd: [bunExe(), "getcompletes"],
        env: bunEnv,
      });
      expect(exitCode).toBe(0);
      expect(stdout.toString()).not.toBeEmpty();
    });

    // https://github.com/oven-sh/bun/issues/30086
    test("getcompletes keeps scripts whose names start with 'pre'/'post' when no sibling script exists", () => {
      using dir = tempDir("getcompletes-pre-post", {
        "package.json": JSON.stringify({
          name: "test",
          scripts: {
            // standalone scripts — nothing named `ttier`, `pare-release`, `gres`, `css`, `view`
            "prettier": "echo prettier",
            "prettier:fix": "echo prettier:fix",
            "prepare-release": "echo prepare-release",
            "postgres": "echo postgres",
            "postcss": "echo postcss",
            "preview": "echo preview",
            // plain scripts
            "build": "echo build",
            "dev": "echo dev",
            "lint": "echo lint",
            "lint:fix": "echo lint:fix",
            "fix": "echo fix",
            "test": "echo test",
            // real lifecycle hooks — these SHOULD be hidden (sibling exists)
            "prebuild": "echo prebuild",
            "postbuild": "echo postbuild",
            "pretest": "echo pretest",
          },
        }),
      });

      for (const filter of ["s", "i", "r", "g", "z"]) {
        const { stdout, exitCode } = spawnSync({
          cmd: [bunExe(), "getcompletes", filter],
          env: bunEnv,
          cwd: String(dir),
        });
        const lines = stdout
          .toString()
          .split("\n")
          .map(l => l.split("\t")[0]) // "z" filter emits "name\tdescription"
          .filter(Boolean);

        // standalone pre/post-prefixed scripts must be present
        expect(lines).toContain("prettier");
        expect(lines).toContain("prettier:fix");
        expect(lines).toContain("prepare-release");
        expect(lines).toContain("postgres");
        expect(lines).toContain("postcss");
        expect(lines).toContain("preview");

        // real npm lifecycle hooks (sibling `build`/`test` exists) must still be hidden
        expect(lines).not.toContain("prebuild");
        expect(lines).not.toContain("postbuild");
        expect(lines).not.toContain("pretest");

        expect(exitCode).toBe(0);
      }
    });
  });
  // On Windows `bun completions` installs bunx as a hardlink (or a .cmd shim) instead of a symlink.
  describe.skipIf(isWindows)("completions", () => {
    const bunxName = isDebug ? "bunx-debug" : "bunx";

    test("installs a bunx symlink to the executable, falling back through the install directories", async () => {
      using dir = tempDir("completions-bunx", {
        "bin": {},
        "empty-path": {},
        "install": { bin: {} },
        "home-empty": {},
        "home-bun": { ".bun": { bin: {} } },
        "home-local": { ".local": { bin: {} } },
      });
      // Run a private copy of the executable so that the first candidate location, the executable's
      // own directory, is inside the temporary directory. A hardlink avoids copying the binary; fall
      // back to a copy when the temporary directory is on another filesystem.
      const exe = join(String(dir), "bin", "bun");
      try {
        fs.linkSync(fs.realpathSync(bunExe()), exe);
      } catch {
        fs.copyFileSync(bunExe(), exe);
      }
      // The link is created against the resolved executable path.
      const exeRealpath = fs.realpathSync(exe);

      async function installBunx(env: Record<string, string | undefined>) {
        await using proc = Bun.spawn({
          cmd: [exe, "completions"],
          // No bunx on PATH, so the symlink gets installed. No SHELL, so the command stops right
          // after that step instead of writing shell completions.
          env: { ...bunEnv, PATH: join(String(dir), "empty-path"), SHELL: undefined, BUN_INSTALL: undefined, ...env },
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect(stdout).toBe("");
        expect(stderr).toContain("Unknown or unsupported shell");
        expect(exitCode).toBe(1);
      }

      // 1. Next to the executable.
      await installBunx({ HOME: join(String(dir), "home-empty") });
      expect(fs.readlinkSync(join(String(dir), "bin", bunxName))).toBe(exeRealpath);

      // That link now exists, so every following run falls through to the next location.
      // 2. $BUN_INSTALL/bin
      await installBunx({ HOME: join(String(dir), "home-empty"), BUN_INSTALL: join(String(dir), "install") });
      expect(fs.readlinkSync(join(String(dir), "install", "bin", bunxName))).toBe(exeRealpath);

      // 3. $HOME/.bun/bin
      await installBunx({ HOME: join(String(dir), "home-bun") });
      expect(fs.readlinkSync(join(String(dir), "home-bun", ".bun", "bin", bunxName))).toBe(exeRealpath);

      // 4. $HOME/.local/bin, once $HOME/.bun/bin does not exist.
      await installBunx({ HOME: join(String(dir), "home-local") });
      expect(fs.readlinkSync(join(String(dir), "home-local", ".local", "bin", bunxName))).toBe(exeRealpath);

      // 5. A directory that is too long to exist is passed over.
      fs.unlinkSync(join(String(dir), "home-bun", ".bun", "bin", bunxName));
      await installBunx({ HOME: join(String(dir), "home-bun"), BUN_INSTALL: "/" + Buffer.alloc(5000, "a").toString() });
      expect(fs.readlinkSync(join(String(dir), "home-bun", ".bun", "bin", bunxName))).toBe(exeRealpath);
    });

    test("reports that PowerShell completions do not exist when $SHELL is pwsh", async () => {
      // An empty home keeps the bunx symlink fallbacks ($HOME/.bun/bin, $HOME/.local/bin) out of the
      // real home directory. The first candidate, the executable's own directory, is unaffected.
      using home = tempDir("completions-pwsh-home", {});

      async function run(env: Record<string, string>) {
        await using proc = Bun.spawn({
          cmd: [bunExe(), "completions"],
          env: { ...bunEnv, HOME: String(home), BUN_INSTALL: undefined, ...env },
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect(stdout).toBe("");
        expect(stderr).toContain("PowerShell completions are not yet written for Bun.");
        expect(stderr).toContain("https://github.com/oven-sh/bun/issues/8939");
        return exitCode;
      }

      expect(await run({ SHELL: "/usr/local/bin/pwsh" })).toBe(1);
      expect(await run({ SHELL: "/usr/bin/powershell" })).toBe(1);

      // `bun upgrade` runs `bun completions` with IS_BUN_AUTO_UPDATE=true. That skips the "stdout is a
      // pipe" shortcut and makes a failure exit 0. Without the Pwsh arm this path went on to the
      // directory search and its `unreachable!()`.
      expect(await run({ SHELL: "/usr/local/bin/pwsh", IS_BUN_AUTO_UPDATE: "true" })).toBe(0);

      // When getcwd fails, the "stdout is a pipe" shortcut runs before the shell check. For a shell
      // without a script it must report the failure instead of writing nothing and exiting 0. The cwd
      // has to go away after the process starts, so a shell wrapper removes it and then execs bun.
      using cwdDir = tempDir("completions-pwsh-gone-cwd", {});
      const gone = String(cwdDir);
      await using proc = Bun.spawn({
        cmd: ["/bin/sh", "-c", `cd "${gone}" && rmdir "${gone}" && exec "${bunExe()}" completions`],
        env: { ...bunEnv, HOME: String(home), BUN_INSTALL: undefined, SHELL: "/usr/local/bin/pwsh" },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stdout).toBe("");
      expect(stderr).toContain("Could not get current working directory");
      expect(exitCode).toBe(1);
    });

    // IS_BUN_AUTO_UPDATE is what `bun upgrade` sets: the file is installed although stdout is a pipe.
    async function installCompletions(args: string[], env: Record<string, string | undefined>, cwd?: string) {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "completions", ...args],
        cwd,
        env: {
          ...bunEnv,
          BUN_INSTALL: undefined,
          XDG_CONFIG_HOME: undefined,
          XDG_DATA_HOME: undefined,
          fpath: undefined,
          IS_BUN_AUTO_UPDATE: "true",
          ...env,
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stdout).toBe("");
      return { stderr, exitCode };
    }

    // A fresh fish setup has `fish/` and no `fish/completions/`. The search then ended at /etc/fish/completions.
    test.concurrent.each([
      ["$HOME/.config", { ".config": { fish: {} } }, [".config", "fish", "completions"], "HOME"],
      ["$XDG_CONFIG_HOME", { fish: {} }, ["fish", "completions"], "XDG_CONFIG_HOME"],
    ])("fish: makes the completions directory of the fish config in %s", async (_, files, path, variable) => {
      using dir = tempDir("completions-fish", files);
      using empty = tempDir("completions-fish-home", {});
      const completions = join(String(dir), ...path);

      const { stderr, exitCode } = await installCompletions([], {
        SHELL: "/usr/bin/fish",
        HOME: String(empty),
        [variable]: String(dir),
      });
      expect(stderr).toContain(`Installed completions to ${completions}/bun.fish`);
      expect(fs.readFileSync(join(completions, "bun.fish"), "utf8")).toContain("bun");
      expect(exitCode).toBe(0);
    });

    describe("zsh", () => {
      const zsh = (home: string) =>
        installCompletions([join(home, ".bun")], { HOME: home, ZDOTDIR: home, SHELL: "/bin/zsh" });

      test.concurrent.each([
        '[ -s "$HOME/.bun/_bun" ] && source "$HOME/.bun/_bun"',
        '[ -s "${HOME}/.bun/_bun" ] && source "${HOME}/.bun/_bun"',
        '[ -s "~/.bun/_bun" ] && source "~/.bun/_bun"',
        '# bun completions\r\n[ -s "$BUN_INSTALL/_bun" ] && source "$BUN_INSTALL/_bun"\r',
      ])("leaves a .zshrc alone that already has %j", async snippet => {
        const zshrc = `export PATH="/usr/local/bin:$PATH"\n\n${snippet}\n`;
        using dir = tempDir("completions-zshrc", { ".bun/.keep": "", ".zshrc": zshrc });

        const { exitCode } = await zsh(String(dir));
        expect(fs.readFileSync(join(String(dir), ".zshrc"), "utf8")).toBe(zshrc);
        expect(exitCode).toBe(0);
      });

      test.concurrent("adds its line to a .zshrc once", async () => {
        const zshrc = 'export PATH="/usr/local/bin:$PATH"\n';
        using dir = tempDir("completions-zshrc-fresh", { ".bun/.keep": "", ".zshrc": zshrc });
        const path = join(fs.realpathSync(String(dir)), ".bun", "_bun");
        const added = `${zshrc}\n# bun completions\n[ -s "${path}" ] && source "${path}"\n`;

        expect((await zsh(String(dir))).exitCode).toBe(0);
        expect(fs.readFileSync(join(String(dir), ".zshrc"), "utf8")).toBe(added);
        expect((await zsh(String(dir))).exitCode).toBe(0);
        expect(fs.readFileSync(join(String(dir), ".zshrc"), "utf8")).toBe(added);
      });

      test.concurrent.each([
        ["empty", ""],
        ["too long", "/" + Buffer.alloc(5000, "a").toString()],
      ])("leaves the .zshrc of the cwd alone when $ZDOTDIR is %s", async (_, ZDOTDIR) => {
        using dir = tempDir("completions-zdotdir", { "home/.bun/.keep": "", "home/.zshrc": "", "cwd/.zshrc": "" });
        const HOME = join(String(dir), "home");

        const env = { HOME, ZDOTDIR, SHELL: "/bin/zsh" };
        const { exitCode } = await installCompletions([join(HOME, ".bun")], env, join(String(dir), "cwd"));
        expect(fs.readFileSync(join(HOME, ".zshrc"), "utf8")).toContain("# bun completions");
        expect(fs.readFileSync(join(String(dir), "cwd", ".zshrc"), "utf8")).toBe("");
        expect(exitCode).toBe(0);
      });
    });
  });
  describe("--help preserves <placeholder> text", () => {
    const env = { ...bunEnv, NO_COLOR: "1" };
    const usage: [string, string][] = [
      ["install", "bun install [flags] <name>@<version>"],
      ["add", "bun add [flags] <package><@version>"],
      ["remove", "bun remove [flags] [<packages>]"],
      ["update", "bun update [flags] <name>@<version>"],
      ["link", "bun link [flags] [<packages>]"],
      ["patch", "bun patch [flags or options] <package>@<version>"],
      ["patch-commit", "bun patch-commit [flags or options] <directory>"],
      ["info", "bun info [flags] <package>[@<version>] [<property>...]"],
    ];
    test.concurrent.each(usage)("bun %s --help usage line", async (cmd, expected) => {
      await using proc = Bun.spawn({ cmd: [bunExe(), cmd, "--help"], env, stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      const line = (stdout + stderr).split(/\r?\n/).find(l => l.startsWith("Usage:")) ?? "";
      expect(line).toBe(`Usage: ${expected}`);
      expect(exitCode).toBe(0);
    });

    const flags: [string, string, string][] = [
      ["audit", "--audit-level", "greater than or equal to <level> (low,"],
      ["test", "--rerun-each", "Re-run each test file <NUMBER> times"],
      ["test", "--bail", "Exit the test suite after <NUMBER> failures"],
      ["build", "--allow-unresolved", "Use '<empty>' for opaque specifiers"],
      ["build", "--no-module-preload", "don't emit <link rel=modulepreload> for the chunks"],
      ["add", "-F, --filter", "Add the package(s) to the matching workspaces instead of the current package"],
      ["add", "--catalog", 'depend on it as "catalog:" (use --catalog=NAME for a named catalog)'],
      ["remove", "-F, --filter", "Remove the package(s) from the matching workspaces instead of the current package"],
      ["install", "-F, --filter", "Install packages for the matching workspaces"],
      ["install", "--catalog", 'depend on it as "catalog:" (use --catalog=NAME for a named catalog)'],
      ["audit", "--ignore", "Ignore advisories by GHSA or numeric advisory ID (repeatable)"],
      ["audit", "-L, --latest", "Also apply fixes your declared ranges exclude, rewriting package.json"],
      ["update", "-p, --production", "Only update dependencies and optionalDependencies (alias: --prod)"],
      ["install", "-p, --production", "Don't install devDependencies"],
    ];
    test.concurrent.each(flags)("bun %s --help keeps placeholder in %s description", async (cmd, flag, expected) => {
      await using proc = Bun.spawn({ cmd: [bunExe(), cmd, "--help"], env, stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      const line = (stdout + stderr).split(/\r?\n/).find(l => l.includes(flag)) ?? "";
      expect(line).toContain(expected);
      expect(exitCode).toBe(0);
    });

    test("bun add --help usage line is intact with FORCE_COLOR=1", async () => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "add", "--help"],
        env: { ...bunEnv, NO_COLOR: undefined, FORCE_COLOR: "1" },
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      const out = stdout + stderr;
      // <blue>\<package\><r> renders to \x1b[34m<package>\x1b[0m, not \x1b[34m\x1b[0m
      expect(out).toContain("\x1b[34m<package>\x1b[0m");
      // raw tag markup must not leak through
      expect(out).not.toContain("<blue>");
      expect(exitCode).toBe(0);
    });
  });

  describe("--help lists package manager commands and examples", () => {
    const env = { ...bunEnv, NO_COLOR: "1" };
    const lines: [string, string[], RegExp[]][] = [
      [
        "bun --help",
        [],
        [
          /^ {2}dedupe +Remove duplicate versions from the lockfile$/m,
          /^ {2}prune +Remove packages that are not in the lockfile from node_modules$/m,
        ],
      ],
      [
        "bun pm --help",
        ["pm"],
        [
          /^ {2}bun pm ls +list the tree of installed dependencies$/m,
          /^ {2}bun pm licenses +list installed packages grouped by license$/m,
        ],
      ],
      [
        "bun add --help",
        ["add"],
        [
          /^ {2}Add a dependency to a specific workspace in a monorepo\n {2}bun add zod --filter api$/m,
          /^ {2}Add to the workspace catalog instead of pinning a version\n {2}bun add --catalog react\n {2}bun add --catalog=testing vitest$/m,
        ],
      ],
      // The bare form only installs the symlink; package.json is written with --save (see the --save
      // flag row), so the examples must say which form does what.
      [
        "bun link --help",
        ["link"],
        [
          /^ {2}Link a previously-registered linkable package into the current project's node_modules\.\n {2}bun link <package>$/m,
          /^ {2}Also add it to the current project's package\.json as a link: dependency\.\n {2}bun link --save <package>$/m,
        ],
      ],
      [
        "bun audit --help",
        ["audit"],
        [
          /^ {2}bun audit fix upgrades vulnerable packages to the lowest safe version that still satisfies every dependent's range\.$/m,
          /^ {2}Upgrade vulnerable packages in bun\.lock and node_modules; package\.json is only changed when an exact pin has to be bumped\.\n {2}bun audit fix$/m,
          /^ {2}Show what bun audit fix would change without changing anything\.\n {2}bun audit fix --dry-run$/m,
          /^ {2}Also apply fixes that your package\.json ranges exclude, rewriting those ranges\.\n {2}bun audit fix --latest$/m,
        ],
      ],
    ];
    test.concurrent.each(lines)("%s", async (_, args, expected) => {
      await using proc = Bun.spawn({ cmd: [bunExe(), ...args, "--help"], env, stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      const out = (stdout + stderr).replaceAll("\r\n", "\n");
      for (const re of expected) expect(out).toMatch(re);
      expect(out).not.toContain("bun list ");
      expect(exitCode).toBe(0);
    });
  });

  describe("test command line arguments", () => {
    test
      .skipIf(isWindows)
      .each([
        [{ "cfg\\x.toml": `preload = ["./real.ts"]` }],
        [{ "cfg/x.toml": `preload = ["./real.ts"]`, "cfg\\x.toml": `preload = ["./decoy.ts"]` }],
      ])("a backslash in --config separates unless that leads nowhere: %j", async files => {
      using dir = tempDir("config-backslash", {
        ...files,
        "real.ts": `console.log("real");`,
        "decoy.ts": `console.log("decoy");`,
        "main.ts": `console.log("main");`,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "--config=cfg\\x.toml", "main.ts"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(stdout).toBe("real\nmain\n");
      expect(exitCode).toBe(0);
    });

    test("test --config, issue #4128", () => {
      const path = `${tmpdir()}/bunfig-${Date.now()}.toml`;
      fs.writeFileSync(path, "[debug]");

      const p = Bun.spawnSync({
        cmd: [bunExe(), "--config=" + path],
        env: {},
        stderr: "inherit",
      });
      try {
        expect(p.exitCode).toBe(0);
      } finally {
        fs.unlinkSync(path);
      }
    });

    const files = {
      "other.toml": `preload = ["./preload.js"]`,
      "preload.js": `console.log("preload");`,
      "index.js": `console.log("index");`,
    };

    test.concurrent.each(["--config=", "-c="])("%sother.toml is read", async flag => {
      using dir = tempDir("config-flag", files);
      await using proc = Bun.spawn({
        cmd: [bunExe(), flag + "other.toml", "index.js"],
        env: bunEnv,
        cwd: String(dir),
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr }).toEqual({ stdout: "preload\nindex\n", stderr: "" });
      expect(exitCode).toBe(0);
    });
  });

  describe.concurrent("the value of a flag is not the command", () => {
    // prettier-ignore
    const packageManager = [
      "add", "audit", "dedupe", "info", "install", "link", "outdated", "patch", "patch-commit", "pm", "prune", "publish",
      "remove", "unlink", "update", "why",
    ];
    // prettier-ignore
    const packages = [
      ...packageManager, "app", "auth", "build", "bun", "check", "ci", "compile", "completions", "create", "discord", "exec",
      "fmt", "getcompletes", "help", "init", "lint", "repl", "run", "test", "upgrade", "x",
    ];
    const program = (name: string) => `console.log(["${name}", ...process.argv.slice(2)].join(" "));`;
    const manifest = (name: string) => ({
      name,
      scripts: Object.fromEntries(["dev", "build", "test", "deploy", "run"].map(it => [it, `echo ${it} of ${name}`])),
    });
    const withBun = (json: object) => JSON.stringify(json).replaceAll("BUN", `'${bunExe().replaceAll("\\", "/")}'`);

    async function run(
      args: readonly string[],
      env: Record<string, string> = {},
      scripts: Record<string, string> = {},
      files: Record<string, string | null> = {},
    ) {
      const words = [...args, ...Object.values(scripts).flatMap(script => script.split(" "))];
      const named = packages.filter(name => words.includes(name));
      const tree = {
        "package.json": withBun({
          name: "root",
          workspaces: named,
          scripts: { ...manifest("root").scripts, ...scripts },
        }),
        "file.ts": program("root"),
        "fork.ts": `require("child_process").fork("file.ts");`,
        // Folders that aren't packages.
        "cloud/a.spec.ts": `import { test } from "bun:test"; test.todo("later");`,
        "use/file.ts": program("use"),
        "node_modules/config/index.js": `console.log("config");`,
        "test/a.test.ts": `import { test } from "bun:test"; test("passes", () => {});`,
        "test/dev.toml": "",
        "test/list.txt": "a.test.ts",
        "test/helpers/index.ts": "",
        ...Object.fromEntries(named.map(name => [`${name}/package.json`, JSON.stringify(manifest(name))])),
        ...Object.fromEntries(named.map(name => [`${name}/file.ts`, program(name)])),
        ...files,
      };
      using dir = tempDir("flag-value", Object.fromEntries(Object.entries(tree).filter(([, text]) => text !== null)));
      await using proc = Bun.spawn({
        cmd: [bunExe(), ...args],
        cwd: String(dir),
        // A command that starts by mistake finds no registry and no file of the user.
        env: {
          ...bunEnv,
          HOME: String(dir),
          BUN_INSTALL: String(dir),
          BUN_CONFIG_REGISTRY: "http://127.0.0.1:1/",
          NO_COLOR: "1",
          ...env,
        },
        stdin: Buffer.from(program("stdin")),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout: stdout.replaceAll("\r\n", "\n"), stderr, exitCode };
    }

    test.each(packages)("bun --cwd %s file.ts runs the file", async name => {
      expect(await run(["--cwd", name, "file.ts", "a", "--b"])).toEqual({
        stdout: `${name} a --b\n`,
        stderr: "",
        exitCode: 0,
      });
    });

    test.each([
      [["--cwd", "test", "dev"], "dev of test\n"],
      [["--cwd", "test", "build"], "build of test\n"],
      [["--cwd", "test", "run", "test"], "test of test\n"],
      [["--cwd", "test", "--", "file.ts", "test"], "test test\n"],
      [["--cwd", "test", "--title=a", "file.ts", "test"], "test test\n"],
      [["--enable-source-maps", "--cwd", "test", "file.ts"], "test\n"],
      [["--cwd", "test", "--enable-source-maps", "file.ts", "test"], "test test\n"],
      [["--cwd", "test", "--enable-source-maps", "run", "test"], "test of test\n"],
      [["--cwd", "test", "--print", "process.argv.at(-1)", "test"], "test\n"],
      [["--cwd", "build", "-e", "console.log(1)"], "1\n"],
      [["--cwd", "build", "-e", "react", "file.ts"], `// file.ts\n${program("build")}\n`],
      [["--shell", "bun", "--target", "node", "build", "file.ts"], `// file.ts\n${program("root")}\n`],
      [["--cwd", "use", "file.ts"], "use\n"],
      [["--cwd", "use", "file"], "use\n"],
      [["--cwd", "test", "file.ts", "--timeout", "1"], "test --timeout 1\n"],
      [["--cwd", "build", "file.ts", "--production"], "build --production\n"],
      [["--cwd", "build", "dev", "--outdir", "out"], "dev of build --outdir out\n"],
      [["--cwd", "ci", "-p", "1 + 1"], "2\n"],
      [["--cwd", "publish", "--verbose", "file.ts"], "publish\n"],
      [["--filter", "ci", "--stream", "dev"], "ci dev: dev of ci\nci dev: Exited with code 0\n"],
      [["--cwd", "test", "-dA=Object", "file.ts"], "test\n"],
      [["--cwd", "build", "--target", "node", "file.ts"], `// file.ts\n${program("build")}\n`],
      [["--cwd", "test", "-"], "stdin\n"],
      [["--cwd", "auth", "deploy"], "deploy of auth\n"],
      [["--filter", "auth", "dev"], "auth dev: dev of auth\nauth dev: Exited with code 0\n"],
      [["--filter", "test", "test"], "test test: test of test\ntest test: Exited with code 0\n"],
      [["-F", "build", "build"], "build build: build of build\nbuild build: Exited with code 0\n"],
      [
        ["-F", "build", "run", "dev", "--library"],
        "build dev: dev of build --library\nbuild dev: Exited with code 0\n",
      ],
      [["--shell", "bun", "dev"], "dev of root\n"],
      [["--shell", "bun", "--if-present", "missing"], ""],
      [["--conditions", "bun", "file.ts"], "root\n"],
      [["--conditions", "bun", "-p", "1 + 1"], "2\n"],
      [["-r", "config", "file.ts"], "config\nroot\n"],
      [["-", "test"], "stdin test\n"],
      // https://github.com/oven-sh/bun/issues/10333
      [["--cwd", "app", "run", "dev"], "dev of app\n"],
      [["--console-depth", "5", "run", "file.ts"], "root\n"],
      [["--cwd", "app", "build"], "build of app\n"],
      [["--cwd", "app", "test"], "test of app\n"],
      [["--title", "check", "test"], "test of root\n"],
      [["--filter", "app", "run", "dev"], "app run: run of app dev\napp run: Exited with code 0\n"],
      [["--cwd", "run", "run", "dev"], "dev of run\n"],
      [["--filter", "run", "run", "dev"], "run dev: dev of run\nrun dev: Exited with code 0\n"],
      [["--title", "run", "build"], "build of root\n"],
      [["--title", "run", "test"], "test of root\n"],
      [["--title", "run", "--cwd=.", "build"], "build of root\n"],
      [["--cwd", "exec", "exec", "echo executed"], "executed\n"],
    ])("bun %j prints %j", async (args, printed) => {
      const { stdout, exitCode } = await run(args);
      expect(stdout).toBe(printed);
      expect(exitCode).toBe(0);
    });

    test.each([
      ["test", "test"],
      ["test", "dev"],
      ["auth", "build"],
    ])("bun --filter %s --parallel %s runs the script", async (name, script) => {
      const { stdout, exitCode } = await run(["--filter", name, "--parallel", script]);
      expect(stdout).toContain(`${script} of ${name}\n`);
      expect(exitCode).toBe(0);
    });

    test.each([
      ["--conditions bun", ["file.ts"], "root\n"],
      ["--conditions test", ["run", "dev"], "dev of root\n"],
      ["--smol", ["--cwd", "app", "run", "dev"], "dev of app\n"],
      ["--timeout=9000", ["--cwd", "test", "file.ts"], "test\n"],
      ["--target=node", ["--cwd", "build", "--target=node", "file.ts"], `// file.ts\n${program("build")}\n`],
      ["--conditions ci", ["--print", "1"], "1\n"],
      [
        "--workspaces",
        ["--workspaces", "build", "--library"],
        "build build: build of build --library\nbuild build: Exited with code 0\n",
      ],
      ["--conditions ci --enable-source-maps", ["file.ts", "--enable-source-maps"], "root --enable-source-maps\n"],
      ["--conditions ci --enable-source-maps", ["fork.ts"], "root\n"],
      ["--conditions bun --sourcemap", ["fork.ts"], "root\n"],
      ["--conditions test --timeout=9000", ["fork.ts"], "root\n"],
    ])("BUN_OPTIONS=%j bun %j prints %j", async (BUN_OPTIONS, args, printed) => {
      const { stdout, exitCode } = await run(args, { BUN_OPTIONS });
      expect(stdout).toBe(printed);
      expect(exitCode).toBe(0);
    });

    // It fails the second time.
    const once = (rest: string) => `mkdir started && BUN ${rest}`;

    test.each([
      ["test", "", { test: once("--conditions bun test") }, " 1 pass"],
      ["test", "", { test: once("run unit"), unit: "BUN --conditions bun test" }, " 1 pass"],
      ["test", "--conditions bun", { test: once("test") }, " 1 pass"],
      ["test", "--conditions bun", { test: once("--parallel test") }, " 1 pass"],
      ["test", "--title run", { test: once("test") }, " 1 pass"],
      ["unit", "", { unit: once("--conditions test unit") }, " 1 pass"],
      ["unit", "", { preunit: once("--conditions test unit"), unit: "echo" }, " 1 pass"],
      ["unit", "", { postunit: once("--conditions test unit"), unit: "echo" }, " 1 pass"],
      ["unit", "", { unit: once("run unit:ci"), "unit:ci": "BUN --conditions test unit" }, " 1 pass"],
      ["all", "", { all: "BUN --parallel unit", unit: once("--conditions test unit") }, " 1 pass"],
      ["dev", "", { dev: "cd app && BUN --shell bun dev" }, "dev of app"],
      ["dev", "", { dev: once("--shell bun run --filter app dev") }, "dev of app"],
      ["dev", "", { dev: once("--shell bun run --cwd app dev") }, "dev of app"],
      ["unit", "", { unit: once("--conditions test --cwd cloud unit") }, " 1 todo"],
      ["unit", "", { unit: once("--conditions test --cwd=cloud unit") }, " 1 todo"],
      ["test", "", { test: once("--cwd cloud test") }, " 1 todo"],
      ["build", "", { build: once("--cwd use build file.ts") }, "// file.ts"],
      ["build", "", { build: once("--shell bun build file.ts") }, "// file.ts"],
      ["build", "--title test", { build: once("build file.ts") }, "// file.ts"],
      ["build", "", { build: once("--cwd auth build") }, "build of auth"],
      ["test", "", { test: once("--filter test test") }, "test of test"],
    ])("bun run %s works (BUN_OPTIONS=%j, %j)", async (name, BUN_OPTIONS, scripts, printed) => {
      const { stdout, stderr, exitCode } = await run(["run", name], { BUN_OPTIONS }, scripts);
      expect(stdout + stderr).toContain(printed);
      expect(exitCode).toBe(0);
    });

    test("--filter starts a script once", async () => {
      const files = {
        "test/package.json": withBun({ name: "test", scripts: { unit: once("--conditions test unit") } }),
      };
      const { stdout, stderr, exitCode } = await run(["--filter", "test", "unit"], {}, {}, files);
      expect(stdout + stderr).toContain(" 1 pass");
      expect(exitCode).toBe(0);
    });

    test("a script that another package manager has started is running", async () => {
      using dir = tempDir("flag-value", {
        "package.json": withBun({ scripts: { unit: "exit 1", ci: "BUN --conditions test unit" } }),
        "a.test.ts": `import { test } from "bun:test"; test("passes", () => {});`,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "run", "ci"],
        cwd: String(dir),
        env: { ...bunEnv, npm_lifecycle_event: "unit", npm_package_json: join(String(dir), "package.json") },
        stdout: "ignore",
        stderr: "pipe",
      });
      const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
      expect(stderr).toContain(" 1 pass");
      expect(exitCode).toBe(0);
    });

    test.each([
      ["unit", "--cwd test unit"],
      ["test", "--cwd test run test"],
    ])("the script %s runs the tests in a folder that is no package: bun %s", async (name, rest) => {
      const { stderr, exitCode } = await run(["run", name], {}, { [name]: once(rest) }, { "test/package.json": null });
      expect(stderr).toContain(" 1 pass");
      expect(exitCode).toBe(0);
    });

    test.each(["{ nope", "[]", "null", "{}"])("a package.json with %j has no script to run", async text => {
      const files = { "cloud/package.json": text };
      const { stderr, exitCode } = await run(["run", "test"], {}, { test: once("--cwd cloud test") }, files);
      expect(stderr).toContain(" 1 todo");
      expect(exitCode).toBe(0);
    });

    test.each([
      ["test", "--conditions app", "test", 0, "Usage: bun run "],
      ["audit", "--conditions bun", "audit", 1, "write --conditions=bun in BUN_OPTIONS"],
      ["deploy", "--conditions bun", "deploy", 1, "write --conditions=bun in BUN_OPTIONS"],
      ["ci", "--conditions ci", "ci", 1, "write --conditions=ci in BUN_OPTIONS"],
      ["test", "--conditions bun", "--cwd test", 1, "write --conditions=bun in BUN_OPTIONS"],
      ["dev", "", "--cwd use dev", 1, "write --cwd=use"],
      ["dev", "", "--shell bun dev", 1, 'Could not find the entry point "dev"'],
      ["deploy", "", "--conditions bun deploy", 1, "write --conditions=bun"],
      ["deploy", "", "--cwd use deploy", 1, "write --cwd=use"],
      ["test", "", "--shell bun --if-present test", 1, "write --shell=bun"],
      ["test", "", "--conditions bun --cwd . test", 1, "write --conditions=bun"],
      ["test", "", "--cwd auth --cwd=. test", 1, "write --cwd=auth"],
    ])("the script %s does not start itself (BUN_OPTIONS=%j, %j)", async (name, BUN_OPTIONS, rest, starts, printed) => {
      const { stdout, stderr } = await run(["run", name], { BUN_OPTIONS }, { [name]: once(rest) });
      expect(stdout + stderr).toContain(printed);
      expect(stderr.split("$ mkdir started").length - 1).toBe(starts);
    });

    test.each([
      [["--shell", "bun", "test", "nothing"], "nothing"],
      [["--cwd", "test", "", "nothing"], "nothing"],
      [["--cwd", "cloud", "--shell", "bun", "test", "nothing", "test"], "nothing test"],
    ])("bun %j has the filters %j for the tests", async (args, filters) => {
      const { stderr, exitCode } = await run(args);
      expect(/did not match any test files.*:\r?\n (.*)/.exec(stderr)?.[1].trim()).toBe(filters);
      expect(exitCode).toBe(1);
    });

    test.each(["-p", "-pe", "--print", "--eval"])("bun %s test evaluates it", async flag => {
      const { stderr, exitCode } = await run([flag, "test"]);
      expect(stderr).toContain("ReferenceError: test is not defined");
      expect(exitCode).toBe(1);
    });

    test.each([
      [["--cwd", "test", "--version"], ["--version"]],
      [["--cwd", "app", "--version", "run", "dev"], ["--version"]],
      [["--cwd", "app", "-bv", "run", "dev"], ["--version"]],
      [["--cwd", "app", "--revision", "run", "dev"], ["--revision"]],
    ])("bun %j is bun %j", async (args, same) => {
      const [actual, expected] = await Promise.all([run(args), run(same)]);
      expect(actual).toEqual(expected);
    });

    test.each([
      [["--cwd", "app"], "Usage: bun <command>", 0],
      [["--cwd", "ci", "--frozen-lockfile"], "bun install v", 0],
      [["--cwd", "ci", "--omit", "dev"], "bun install v", 0],
      [["--cwd", "update"], "Usage: bun update ", 1],
      [["--cwd", "link"], "Usage: bun link ", 1],
      [["--cache-dir", "update"], "Usage: bun update ", 1],
      [["--cwd", "update", "--interactive"], "bun update --interactive v", 1],
      [["-d", "--cwd", "ci"], "bun install v", 0],
      [["--cwd", "ci", "-c", "dev.toml"], "bun install v", 0],
      [["--cwd", "ci", "--", "--frozen-lockfile"], "bun install v", 0],
      [["--cwd", "build", "file.ts", "--outdir", "out"], "Bundled 1 module", 0],
      [["--cwd", "test", "missing.ts"], "missing.ts", 1],
      [["--shell", "bun", "--sequential", "de*"], "deploy of root", 0],
      [["--cwd", "audit", "--audit-level=high"], "nothing to audit", 1],
      [["--cwd", "build"], "Missing entrypoints", 1],
      [["--conditions", "bun", "--cwd", "test"], "Missing entrypoints", 1],
      [["--conditions", "bun", "-u", "test"], "Invalid Argument '-u'", 1],
      [["--cwd", "ci", ""], "bun install v", 0],
      [["--cwd", "ci", "-p"], "bun install v", 0],
      [["--cwd", "ci", "-p", ""], "bun install v", 0],
      [["--cwd", "ci", "--omit", "dev", ""], "bun install v", 0],
      [["--cwd", "ci", "--omit", "dev", "missing"], "bun install v", 0],
      [["--cwd", "ci", "-pf"], "bun install v", 0],
      [["--cwd", "ci", "-p", "--frozen-lockfile"], "bun install v", 0],
      [["--cwd", "test", "--grep", "--version"], 'regex "--version" matched 0 tests', 1],
      [["--cwd", "test", "-tserver"], 'regex "server" matched 0 tests', 1],
    ])("bun %j says %j", async (args, printed, code) => {
      const { stdout, stderr, exitCode } = await run(args);
      expect(stdout + stderr).toContain(printed);
      expect(exitCode).toBe(code);
    });

    test.each([
      [["--cwd", "publish", "install"], "--cwd", "publish"],
      [["--cwd", "publish", "run"], "--cwd", "publish"],
      [["--cwd", "publish", "missing"], "--cwd", "publish"],
      [["--env-file", "rm", "add", "app"], "--env-file", "rm"],
      [["--conditions", "bun", "install"], "--conditions", "bun"],
      [["-r", "config", "install"], "-r", "config"],
      [["--shell", "bun", "--sequential", "test", "dev"], "--shell", "bun"],
      [["--title", "test", "--cwd", "app", "build"], "--title", "test"],
      [["--title", "test", "--cwd=app", "build"], "--title", "test"],
      [["--title", "upgrade", "-u", "http://localhost/", "test"], "--title", "upgrade"],
    ])("bun %j runs neither command", async (args, flag, value) => {
      const { stdout, stderr, exitCode } = await run(args);
      expect({ stdout, stderr: stderr.replaceAll("\r\n", "\n") }).toEqual({
        stdout: "",
        stderr:
          `error: Can't tell what to run: "${value}" is both the value of ${flag} and the name of a command\n` +
          `note: To use it as the value, write ${flag}=${value}\n`,
      });
      expect(exitCode).toBe(1);
    });

    test.each([
      [["--cwd", "test"]],
      [["--cwd", "test", ""]],
      [["--cwd", "test", "-cdev.toml"]],
      [["--cwd", "test", "--shell", "system"]],
      [["--cwd", "test", "--elide-lines", "0"]],
      [["--cwd", "test", "--parallel", "a.test.ts"]],
      [["--cwd", "test", "unit"]],
      [["--cwd", "test", "helpers"]],
      [["--cwd", "test", "--if-present", "unit"]],
      [["--cwd", "test", "run", "--timeout", "9000"]],
      [["--cwd", "test", "run", "a"]],
      [["--cwd", "test", "-c", "./dev.toml", "./a.test.ts"]],
      [["--cwd", "test", "--config", "file.ts"]],
      [["--cwd", "test", "run"]],
      [["--cwd", "test", "run", "--coverage"]],
      [["--cwd", "test", "run", ""]],
      [["--cwd", "test", "--bail", "1"]],
      [["--cwd", "test", "--maxWorkers", "2"]],
      [["--cwd", "test", "--", "--coverage"]],
      [["--cwd", "test", "--config", "dev.toml"]],
      [["--cwd", "test", "--config", "dev.toml", "test"]],
      [["--bun", "--cwd", "test", "--files-from", "list.txt"]],
      [["--cwd", "test", "--timeout", "9000"]],
      [["--cwd", "test", "-t", "passes"]],
      [["--cwd", "test", "--bail", "a.test.ts"]],
      [["--cwd", "test", "--parallel=2", "a.test.ts"]],
      [["--cwd", "test", "-u", "-t", "passes"]],
      [["--cwd", "test", "-u", "--timeout", "9000"]],
      [["--cwd", "test", "test"]],
      [["--cwd", "test", "--timeout", "9000", "test"]],
      [["--conditions", "bun", "test"]],
      [["-u", "test"]],
    ])("bun %j runs the tests", async args => {
      const { stderr, exitCode } = await run(args);
      expect(stderr).toContain(" 1 pass");
      expect(exitCode).toBe(0);
    });

    test.each([
      ...packageManager.map(name => [["-p", name], `bun ${name}`] as [string[], string]),
      [["-d", "add"], "bun add"],
      [["-r", "update"], "bun update"],
      [["-p", "--frozen-lockfile", "install"], "bun install"],
      [["--cwd", "ci", "--loglevel", "error", "install"], "bun install"],
      [["--cwd", "ci", "add"], "bun add"],
      [["--cwd", "add", "install"], "bun install"],
      [["--filter", "ci", "install"], "bun install"],
      [["-d", "x"], "bunx"],
      [["-y", "-p=app", "x"], "bunx"],
      [["--cwd", "x", "-p", "app", "x"], "bunx"],
      [["--title", "upgrade", "upgrade"], "bun upgrade"],
      [["--cwd", "test", "--no-script", "check", "test"], "bun check"],
      [["--cwd", "repl", "repl"], "bun run"],
    ])("bun %j --help is the help of %s", async (args, command) => {
      const { stdout, stderr, exitCode } = await run([...args, "--help"]);
      expect((stdout + stderr).split("\n").find(line => line.startsWith("Usage: "))).toStartWith(`Usage: ${command} `);
      expect(exitCode).toBe(0);
    });
  });

  test("--help lists check, lint and fmt", async () => {
    await using proc = Bun.spawn({ cmd: [bunExe(), "--help"], env: bunEnv, stderr: "pipe" });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    const listed = stdout.split(/\r?\n/).flatMap(line => /^ {2}(check|lint|fmt) /.exec(line)?.[1] ?? []);
    expect(listed).toEqual(["check", "lint", "fmt"]);
    expect(exitCode).toBe(0);
  });
});
